import { api } from './api.js';
import { BOOKS_TYPE } from './listadd.js';
import { booksChanged, refreshMeta } from './store.js';
import { askText, modal, toast } from './ui.js';
import { h, icon, plural } from './util.js';

// Moving books and folders to another folder of the library. Pick the folder in a tree (or make a new one); the
// server moves them with their names unchanged (so a series keeps its layout) and never overwrites, copies or
// erases: a name that is taken is skipped and said so. Books keep their tags, lists and reading progress.

const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

export const FOLDERS_TYPE = 'application/x-shelf-folders';

/** Mark a drag as carrying this folder (cards and sidebar rows; drop it on another folder to move it there). */
export function carryFolder(e, dirPath) {
  e.dataTransfer.setData(FOLDERS_TYPE, JSON.stringify([dirPath]));
  e.dataTransfer.effectAllowed = 'copyMove';
}

/**
 * Moves books (ids) and folders (library paths) into `to`, then says so, with Undo. Nothing is overwritten, so what
 * can't go (a name taken, a folder into itself) stays where it is and is listed. Resolves to the server's answer or null.
 */
export async function performMove({ ids = [], dirs = [] }, to, { onDone } = {}) {
  let r;
  try {
    r = await api.post('/move', { books: ids, dirs, to });
  } catch (e) {
    toast(e.message, 'error');
    return null;
  }
  const moved = r.results.filter((x) => x.status === 'moved');
  const problems = r.results.filter((x) => x.status === 'skipped' || x.status === 'failed');
  const inside = moved.filter((x) => x.kind === 'folder').reduce((n, x) => n + (x.books ?? 0), 0);
  if (moved.length) {
    const text = `Moved ${plural(moved.length, 'item')}` + (inside ? ` (${plural(inside, 'book')} inside folders)` : '') + (problems.length ? `; ${problems.length} could not be moved` : '');
    toast(text, '', { action: { label: 'Undo', onClick: () => undoMove(moved, onDone) } });
  }
  if (problems.length) showProblems(problems, moved.length);
  if (moved.length) {
    dropDone(onDone, r);
  }
  return r;
}

const dropDone = (onDone, r) => {
  if (onDone) onDone(r);
  else Promise.all([refreshMeta()]).then(booksChanged).catch(() => {});
};

/** Puts what a move moved back where it came from (one request per original folder). Names are unchanged, so it can. */
async function undoMove(moved, onDone) {
  const groups = new Map();
  for (const x of moved) {
    const back = parentOf(x.from);
    const g = groups.get(back) ?? groups.set(back, { ids: [], dirs: [] }).get(back);
    if (x.kind === 'folder') g.dirs.push(x.to);
    else g.ids.push(x.id);
  }
  let undone = 0;
  const left = [];
  try {
    for (const [back, g] of groups) {
      const r = await api.post('/move', { books: g.ids, dirs: g.dirs, to: back });
      undone += r.moved;
      left.push(...r.results.filter((x) => x.status === 'skipped' || x.status === 'failed'));
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  if (undone) toast(`Moved ${plural(undone, 'item')} back`, 'quiet');
  if (left.length) showProblems(left, undone);
  dropDone(onDone, { moved: undone });
}

/** "New folder" inside `parent` ('' = the top of the library). Resolves to the new folder's path, or null. */
export async function newFolder(parent, { onDone } = {}) {
  const name = await askText({ title: 'New folder', label: parent ? `Name of the new folder inside “${baseOf(parent)}”` : 'Name of the new folder in the library', okLabel: 'Create' });
  if (!name) return null;
  try {
    const r = await api.post('/new-folder', { parent, name: name.trim() });
    toast(`Created “${baseOf(r.dir)}”`);
    dropDone(onDone, r);
    return r.dir;
  } catch (e) {
    toast(e.message, 'error');
    return null;
  }
}

/**
 * Lets `el` take dropped books and folders (carried by our own cards and rows), moving them into the folder
 * `dirOf()` names ('' is the top of the library). Does nothing for files from the desktop, links and the like.
 */
export function dropToFolder(el, dirOf, { onDone } = {}) {
  const ours = (e) => {
    const t = [...(e.dataTransfer?.types ?? [])];
    return t.includes(BOOKS_TYPE) || t.includes(FOLDERS_TYPE);
  };
  let depth = 0;
  el.addEventListener('dragenter', (e) => {
    if (!ours(e)) return;
    depth++;
    el.classList.add('drop-on');
  });
  el.addEventListener('dragover', (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });
  el.addEventListener('dragleave', (e) => {
    if (!ours(e)) return;
    if (--depth <= 0) { depth = 0; el.classList.remove('drop-on'); }
  });
  el.addEventListener('drop', (e) => {
    if (!ours(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    el.classList.remove('drop-on');
    let ids = [];
    let dirs = [];
    try { ids = JSON.parse(e.dataTransfer.getData(BOOKS_TYPE) || '[]').filter(Number.isInteger); } catch { /* not ours */ }
    try { dirs = JSON.parse(e.dataTransfer.getData(FOLDERS_TYPE) || '[]').filter((d) => typeof d === 'string'); } catch { /* not ours */ }
    const to = dirOf();
    dirs = dirs.filter((d) => d !== to && !to.startsWith(d + '/'));
    if (!ids.length && !dirs.length) return;
    performMove({ ids, dirs }, to, { onDone });
  });
}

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
    m.close();
    await performMove({ ids: books.map((b) => b.id), dirs: folders.map((f) => f.path) }, chosen, { onDone });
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
