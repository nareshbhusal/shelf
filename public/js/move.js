import { api } from './api.js';
import { modal, toast } from './ui.js';
import { h, icon, plural } from './util.js';

// Moving books and folders to another folder of the library. Pick the folder in a tree (or make a new one); the
// server moves them with their names unchanged (so a series keeps its layout) and never overwrites, copies or
// erases: a name that is taken is skipped and said so. Books keep their tags, lists and reading progress.

const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

/**
 * books: book objects ({id, dir, title, filename}); folders: [{path, name}].
 * onDone(result) runs after something moved.
 */
export async function openMove({ books = [], folders = [] }, { onDone } = {}) {
  const count = books.length + folders.length;
  if (!count) return;
  let dirs = [];
  try {
    dirs = (await api.get('/move-targets')).dirs;
  } catch (e) {
    return toast(e.message, 'error');
  }
  const here = new Set([...books.map((b) => b.dir ?? ''), ...folders.map((f) => parentOf(f.path))]);
  // a folder can't go into itself, so it and what is inside it are not offered
  const blocked = (p) => folders.some((f) => p === f.path || p.startsWith(f.path + '/'));
  let chosen = null;
  const open = new Set(['']);
  for (const d of here) for (let p = d; p; p = parentOf(p)) open.add(parentOf(p)); // show where they are now
  const tree = h('div', { class: 'mv-tree', role: 'tree' });
  const msg = h('p', { class: 'muted mv-msg' }, 'Choose the folder to move to.');
  const go = h('button', { class: 'btn primary', disabled: true }, 'Move here');
  const what = count === 1 ? 'it' : `${count} items`;

  const kids = (p) => dirs.filter((d) => parentOf(d) === p && !blocked(d));
  const draw = () => {
    const rows = [];
    const add = (path, depth) => {
      const name = path === '' ? 'Library' : baseOf(path);
      const sub = kids(path).length > 0;
      const isOpen = open.has(path);
      const current = here.size === 1 && here.has(path);
      rows.push(
        h(
          'div',
          {
            class: 'mv-row' + (chosen === path ? ' on' : '') + (current ? ' current' : ''),
            style: { paddingLeft: `${8 + depth * 18}px` },
            role: 'treeitem',
            onClick: () => pick(path),
            onDblclick: () => sub && toggle(path),
          },
          h('button', { class: 'mv-tw' + (isOpen ? ' open' : ''), type: 'button', tabindex: '-1', 'aria-label': isOpen ? 'Collapse' : 'Expand', style: { visibility: sub ? 'visible' : 'hidden' }, onClick: (e) => { e.stopPropagation(); toggle(path); } }, icon('chevron', 12)),
          icon('folder', 16),
          h('span', { class: 'mv-name' }, name),
          current ? h('span', { class: 'muted mv-cur' }, 'now here') : null,
        ),
      );
      if (isOpen) for (const d of kids(path)) add(d, depth + 1);
    };
    add('', 0);
    tree.replaceChildren(...rows.filter(Boolean));
  };
  const toggle = (p) => {
    if (open.has(p)) open.delete(p);
    else open.add(p);
    draw();
  };
  const pick = (p) => {
    chosen = p;
    const same = here.size === 1 && here.has(p);
    go.disabled = same;
    msg.textContent = same ? (count === 1 ? 'It is already in that folder.' : 'They are already in that folder.') : `Move ${what} into ${p === '' ? 'the top of the library' : `“${p}”`}.`;
    draw();
  };

  const newName = h('input', { class: 'txt', type: 'text', placeholder: 'New folder name', spellcheck: false });
  const makeBtn = h('button', { class: 'btn', type: 'button' }, icon('plus', 14), 'New folder');
  const makeRow = h('div', { class: 'mv-new hidden' }, newName, h('button', { class: 'btn small primary', type: 'button', onClick: () => make() }, 'Create'));
  makeBtn.addEventListener('click', () => {
    if (chosen === null) return toast('Choose where the new folder goes first.');
    makeRow.classList.toggle('hidden');
    if (!makeRow.classList.contains('hidden')) newName.focus();
  });
  newName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); make(); }
  });
  async function make() {
    const name = newName.value.trim();
    if (!name) return;
    try {
      const r = await api.post('/new-folder', { parent: chosen ?? '', name });
      dirs = (await api.get('/move-targets')).dirs;
      open.add(chosen ?? '');
      newName.value = '';
      makeRow.classList.add('hidden');
      pick(r.dir);
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  go.addEventListener('click', async () => {
    if (chosen === null) return;
    go.disabled = true;
    try {
      const r = await api.post('/move', { books: books.map((b) => b.id), dirs: folders.map((f) => f.path), to: chosen });
      m.close();
      const problems = r.results.filter((x) => x.status === 'skipped' || x.status === 'failed');
      const nBooks = r.results.filter((x) => x.status === 'moved' && x.kind === 'folder').reduce((n, x) => n + (x.books ?? 0), 0);
      if (r.moved) toast(`Moved ${plural(r.moved, 'item')}` + (nBooks ? ` (${plural(nBooks, 'book')} inside folders)` : '') + (problems.length ? `; ${problems.length} could not be moved` : ''));
      if (problems.length) showProblems(problems, r.moved);
      if (r.moved) onDone?.(r);
    } catch (e) {
      go.disabled = false;
      toast(e.message, 'error');
    }
  });

  draw();
  const only = books.length === 1 && !folders.length ? books[0] : folders.length === 1 && !books.length ? folders[0] : null;
  const m = modal({
    title: only ? `Move “${only.title ?? only.name ?? only.filename}”` : `Move ${count} items`,
    body: [h('div', { class: 'mv' }, tree, makeRow, msg)],
    footer: [makeBtn, h('span', { class: 'grow' }), h('button', { class: 'btn', onClick: () => m.close() }, 'Cancel'), go],
  });
}

function showProblems(problems, moved) {
  const m = modal({
    title: moved ? 'Some items were not moved' : 'Nothing was moved',
    body: [
      h('p', { class: 'muted' }, 'These stayed where they were:'),
      h('ul', { class: 'mv-problems' }, problems.map((p) => h('li', null, h('strong', null, baseOf(p.from) || p.from), h('div', { class: 'muted' }, p.reason ?? 'Not moved.')))),
    ],
    footer: [h('button', { class: 'btn primary', onClick: () => m.close() }, 'OK')],
  });
}
