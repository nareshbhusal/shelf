import { api, coverUrl, fileUrl, refreshCover } from './api.js';
import { canFlip, openFlip } from './flip.js';
import { chip, openBookInfo, openListPicker, openTagPicker } from './dialogs.js';
import { openWithMenu, readerMenuItems } from './openwith.js';
import { openRename } from './rename.js';
import { renameFolder, trashBooks, trashFolder } from './trash.js';
import { addToList, carryBooks, dragHasBooks, listAdder, readDrop } from './listadd.js';
import { copyList, linkBar, openListInViewer, openSessionPicker, viewerItems, viewerName } from './sessions.js';
import { bookName, effectOn, onSettings, setSetting, settings, SORTS } from './settings.js';

const newSeed = () => Math.floor(Math.random() * 2 ** 31) + 1;
/** The order for Random lives in the settings, so it stays put through filters, opening a book and coming back, and reloads. */
const shuffleSeed = () => {
  if (!settings.shuffleSeed) setSetting('shuffleSeed', newSeed());
  return settings.shuffleSeed;
};
import { carryFolder, dropToFolder, newFolder, openMove } from './move.js';
import { booksChanged, canWrite, events, refreshMeta, store, subscribe, tagById } from './store.js';
import { askText, confirmDialog, popMenu, toast } from './ui.js';
import { ago, dirSegments, fmtBytes, h, hashFor, hueOf, icon, initials, plural, progressFraction } from './util.js';

const openHref = (b) => hashFor('read', [String(b.id)]);
/** From a folder listing, a lone comic in its own folder opens that folder (the series page); everywhere else it opens the reader. */
const cardHref = (b, inDir) => (b.group && inDir !== null && inDir !== b.dir ? hashFor('files', dirSegments(b.dir)) : openHref(b));

/** How bulky a book is, 0 (a booklet of 20 pages) to 1 (2,000 pages or more), on a log scale so each doubling counts the same: 100 pages
 *  0.35, 320 pages 0.60, 600 pages 0.74, 1,500 pages 0.94. Books with no page count are taken as medium. */
const bulk = (b) => (b.pages ? Math.min(1, Math.max(0, Math.log(b.pages / 20) / Math.log(100))) : 0.4);
/** The look that goes with it, as CSS variables for the stage: thickness, how wide the bound region is, how deep the hinge groove. */
const bulkStyle = (b) => {
  const k = bulk(b);
  return `--thick: calc(var(--card-w) * ${(0.018 + 0.095 * k).toFixed(4)}); --bind: ${(5 + 10.5 * k).toFixed(2)}%; --hinge: ${Math.max(0, (k - 0.4) * 0.5).toFixed(3)}`;
};
/** The book as a solid: the cover in front, and behind it the fore-edge, top, bottom and spine, so tilting shows real depth.
 *  `body` is the cover. The spine takes the cover's average colour once the picture has loaded. */
// Only the books on (or near) the screen are drawn as solids: a library of thousands of 3D layers would make scrolling heavy.
const farBooks = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.target.isConnected) farBooks.unobserve(e.target);
    else e.target.classList.toggle('far', !e.isIntersecting);
  }
}, { rootMargin: '200px 0px' });
const sampled = new Map(); // spine colours worked out in this page for books the server has no colour for yet: once each, not on every redraw
const bookBody = (book, body) => {
  const known = book.spine ? `rgb(${book.spine})` : sampled.get(book.fingerprint); // the server works the colour out once, when it makes the cover
  const style = bulkStyle(book) + (known ? `; --spine: ${known}` : '');
  const stage = h('div', { class: 'book-stage', style }, h('div', { class: 'book3d' }, body, ...['right', 'top', 'bottom', 'left'].map((side) => h('i', { class: `face ${side}`, 'aria-hidden': 'true' }))));
  const img = body.querySelector('img');
  if (!known && img && effectOn('pageEdge') && effectOn('spineColour')) img.addEventListener('load', () => spineColour(img, stage, book.fingerprint), { once: true });
  farBooks.observe(stage);
  return stage;
};
/** Average colour of the cover: the spine. Only for a cover the server hasn't measured yet (it is in the book list from the next load on). */
function spineColour(img, stage, key) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 4, 4);
    const d = g.getImageData(0, 0, 4, 4).data;
    let r = 0, gr = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    const rgb = `rgb(${Math.round(r / n)} ${Math.round(gr / n)} ${Math.round(b / n)})`;
    sampled.set(key, rgb);
    stage.style.setProperty('--spine', rgb);
  } catch { /* keeps the default spine */ }
}
/** The reading mark on a cover: a bar along the bottom and a bookmark ribbon hanging from the top (Settings chooses which shows). */
const progressMarks = (pct) => {
  if (!pct) return [];
  const done = pct >= 98 ? ' done' : '';
  return [
    h('div', { class: 'progress' + done }, h('i', { style: { width: `${pct}%` } })),
    h('div', { class: 'ribbon' + done, style: `--p:${pct / 100}`, 'aria-hidden': 'true' }, h('i')),
  ];
};
const finishedPct = (b) => Math.round(progressFraction(b) * 100);

/** Builds the books query for a route, plus a heading. */
function describe(route) {
  const q = route.query;
  const params = new URLSearchParams();
  let crumbs = null;
  let title = 'All books';
  const ctx = { kind: route.name, listId: null, dir: null };

  if (route.name === 'files') {
    const dir = route.rest.join('/');
    ctx.dir = dir;
    params.set('dir', dir);
    if (q.get('r') === '1' || q.get('q')) params.set('recursive', '1'); // a search covers the folder and everything below it
    crumbs = [{ label: 'Library', href: hashFor('files', [], q.get('r') === '1' ? { r: 1 } : {}) }];
    route.rest.forEach((seg, i) =>
      crumbs.push({ label: seg, href: hashFor('files', route.rest.slice(0, i + 1), q.get('r') === '1' ? { r: 1 } : {}) }),
    );
    title = route.rest.at(-1) ?? 'Library';
  } else if (route.name === 'list') {
    ctx.listId = Number(route.rest[0]);
    params.set('list', String(ctx.listId));
    title = store.lists.find((l) => l.id === ctx.listId)?.name ?? 'Reading list';
  } else if (route.name === 'recent') {
    params.set('recent', '1');
    title = 'Recently read';
  } else if (route.name === 'added') {
    title = 'Recently added'; // the time window is added in load(), since it's a setting you can change here
  } else {
    for (const k of ['q', 'tags', 'format']) if (q.get(k)) params.set(k, q.get(k));
    if (q.get('untagged') === '1') params.set('untagged', '1');
    if (q.get('q')) title = `Search: ${q.get('q')}`;
    else if (q.get('untagged') === '1') title = 'Untagged';
    else if (q.get('tags')) title = 'Tagged';
  }
  if (route.name !== 'all' && q.get('q')) params.set('q', q.get('q')); // searching inside a folder, list or "recent" stays inside it
  return { params, crumbs, title, ctx };
}

export function createLibraryView(route) {
  const { params, crumbs, title, ctx } = describe(route);
  const isRec = () => route.query.get('r') === '1' || !!route.query.get('q'); // folders: with subfolders, which a search always has
  const searchQ = route.query.get('q') || '';
  const scoped = !!searchQ && route.name !== 'all'; // a search inside a folder, list or "recent"
  const isList = ctx.kind === 'list';
  // A search also lists folders by name. A folder is not a PDF, a comic or a tagged book, so choosing a file type or a tag leaves them out,
  // and the "Folders" button (or the setting) turns them off for good.
  const folderHitsOn = () => settings.searchFolders !== false && !route.query.get('format') && !route.query.get('tags') && !route.query.get('untagged');
  const isRecent = ctx.kind === 'recent';
  const isAdded = ctx.kind === 'added';
  let listSort = 'manual'; // lists default to the order you arranged; this isn't a global setting
  let books = []; // the single books on the page (what can be selected)
  let entries = []; // what is drawn, in order: books, and series standing for several parts
  let series = null; // the folder being viewed, when it is a series: {parts, next, state, done, fraction}
  let dirInfo = new Map(); // child folder path -> {kind: plain|group|single, ...} (files view only)
  let loaded = false;
  let dead = false;
  let reqSeq = 0;
  let markReady;
  const ready = new Promise((r) => (markReady = r)); // first load finished (lets the router avoid a "Loading…" flash)
  const selected = new Set();
  let lastClicked = -1;
  const cardEls = new Map();

  const root = h('div', { class: 'library' });
  const head = h('div', { class: 'lib-head' });
  const filters = h('div', { class: 'filter-bar' });
  const selBar = h('div', { class: 'sel-bar hidden' });
  const content = h('div', { class: 'lib-content' });
  const listTop = h('div', { class: 'list-top' });
  const linkSlot = h('div', { class: 'link-slot' });
  const curList = () => store.lists.find((l) => l.id === ctx.listId) ?? { id: ctx.listId, name: title, count: books.length };
  const adder = isList ? listAdder({ getList: curList, has: (id) => books.some((b) => b.id === id), onAdded: () => load() }) : null;
  if (isList) listTop.append(linkSlot, adder.el);
  root.append(head, ...(isList ? [listTop] : []), filters, selBar, content);

  const sortKey = () => (isRecent ? 'read' : isAdded ? 'added' : isList ? listSort : settings.sort);
  // "Name" sorts by whatever name is displayed, so the order always matches what you see.
  const apiSort = () => (sortKey() === 'title' && settings.nameSource === 'filename' ? 'filename' : sortKey());
  const sortOrder = () => (isRecent || isAdded ? 'desc' : isList && listSort === 'manual' ? 'asc' : settings.order);

  // ------------------------------------------------------------ data
  async function load() {
    const seq = ++reqSeq;
    const p = new URLSearchParams(params);
    p.set('sort', apiSort());
    p.set('order', sortOrder());
    if (isAdded) p.set('added', String(settings.addedDays));
    if (apiSort() === 'random') p.set('seed', String(shuffleSeed()));
    // Parts of a multi-part series stand in as one card, except in reading lists (which order single files) and
    // on "Recently added" (which is about each new file).
    // (In a search with folders left out, the parts of a series are listed as the files they are, not as one folder card.)
    if (!isList && !isAdded && settings.groupComics && !(searchQ && !folderHitsOn())) p.set('series', '1');
    // Comic folders: a folder with 2+ comics is one card; a folder with a single comic shows that comic.
    const folders = ctx.kind === 'files' && !isRec() && settings.groupComics;
    if (folders) p.set('collapse', '1');
    try {
      const [data, dirs] = await Promise.all([api.get('/books?' + p), folders ? api.get('/dirs?parent=' + encodeURIComponent(ctx.dir)) : []]);
      if (dead || seq !== reqSeq) return;
      // A folder with 2+ comics is a series: ask where to carry on reading from.
      let ser = null;
      // (A folder whose only content is one comic is a series of one: it gets the same page.)
      const comics = data.filter((b) => b.format === 'cbz' && !b.seriesCard);
      if (ctx.kind === 'files' && !isRec() && ctx.dir !== '' && (comics.length >= 2 || (comics.length === 1 && comics[0].group && comics[0].dir === ctx.dir))) {
        ser = await api.get('/series?dir=' + encodeURIComponent(ctx.dir)).catch(() => null);
        if (dead || seq !== reqSeq) return;
      }
      series = ser;
      entries = data;
      books = data.filter((b) => !b.seriesCard);
      dirInfo = new Map(dirs.map((d) => [d.path, d]));
      loaded = true;
      for (const id of [...selected]) if (!books.some((b) => b.id === id)) selected.delete(id);
      render();
    } catch (e) {
      if (!dead) content.replaceChildren(h('div', { class: 'empty' }, `Could not load books: ${e.message}`));
    } finally {
      markReady();
    }
  }

  // ------------------------------------------------------------ header + filters
  function renderHead() {
    const left = h('div', { class: 'lib-title' });
    if (crumbs) {
      left.append(
        h(
          'nav',
          { class: 'crumbs', 'aria-label': 'Folder path' },
          crumbs.flatMap((c, i) => [
            i ? icon('chevron', 12) : null,
            i === crumbs.length - 1 ? h('span', { class: 'cur' }, c.label) : h('a', { href: c.href }, c.label),
          ]),
        ),
      );
    } else {
      left.append(h('h1', null, title));
    }
    const count = books.length + entries.reduce((n, b) => n + (b.seriesCard ? b.seriesCard.matched : 0), 0);
    left.append(h('span', { class: 'muted count' }, loaded ? plural(count, 'book') : ''));

    const controls = h('div', { class: 'lib-controls' });
    if (isList) {
      const l = curList();
      const sess = l.sessionUuid ? store.sessions?.sessions.find((x) => x.uuid === l.sessionUuid) : null;
      linkSlot.replaceChildren(...[l.sessionUuid && store.info?.sessions ? linkBar({ list: l, session: sess, onDone: () => { renderHead(); load(); } }) : null].filter(Boolean));
    }

    if (ctx.kind === 'files') {
      const rec = isRec();
      controls.append(
        h(
          'label',
          { class: 'toggle', title: 'Include books from all subfolders' },
          h('input', {
            type: 'checkbox',
            checked: rec,
            disabled: !!searchQ,
            onChange: (e) => {
              const query = {};
              if (e.target.checked) query.r = 1;
              location.hash = hashFor('files', route.rest, query);
            },
          }),
          'Subfolders',
        ),
      );
    }

    if (isAdded) {
      controls.append(
        h(
          'select',
          { class: 'sel', title: 'How far back to look', value: String(settings.addedDays), onChange: (e) => setSetting('addedDays', e.target.value) },
          [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']].map(([v, l]) => h('option', { value: v }, l)),
        ),
      );
    }
    if (!isRecent && !isAdded) {
      const options = isList ? [['manual', 'Manual order'], ...SORTS] : SORTS;
      const sel = h(
        'select',
        {
          class: 'sel',
          title: 'Sort by',
          value: sortKey(),
          onChange: (e) => {
            if (isList) {
              if (e.target.value === 'random' && listSort !== 'random') setSetting('shuffleSeed', newSeed());
              listSort = e.target.value;
              load();
            } else {
              if (e.target.value === 'random' && settings.sort !== 'random') setSetting('shuffleSeed', newSeed()); // choosing Random deals a new order
              setSetting('sort', e.target.value);
            }
          },
        },
        options.map(([v, l]) => h('option', { value: v }, l)),
      );
      controls.append(sel);
      if (sortKey() === 'random') {
        controls.append(
          h('button', { class: 'icon-btn', title: 'Shuffle again', 'aria-label': 'Shuffle again', onClick: () => { setSetting('shuffleSeed', newSeed()); load(); } }, icon('shuffle', 16)),
        );
      } else if (!(isList && listSort === 'manual')) {
        controls.append(
          h(
            'button',
            { class: 'icon-btn', title: settings.order === 'asc' ? 'Ascending' : 'Descending', onClick: () => setSetting('order', settings.order === 'asc' ? 'desc' : 'asc') },
            h('span', { class: 'arrow' }, settings.order === 'asc' ? '↑' : '↓'),
          ),
        );
      }
    }
    if (isList) {
      controls.append(
        h('button', { class: 'btn small', title: 'Open every book in this list with one of your programs', onClick: (e) => openWithMenu(e.currentTarget, { listId: ctx.listId }, books.length) }, icon('external', 14), 'Open list with…'),
      );
      if (store.info?.sessions) {
        const l = curList();
        const sess = l.sessionUuid ? store.sessions?.sessions.find((x) => x.uuid === l.sessionUuid) : null;
        const running = sess && sess.state !== 'stopped';
        const dflt = store.sessions?.viewers?.find((v) => v.default && v.installed) ?? store.sessions?.viewers?.find((v) => v.installed);
        const go = (viewer) => openListInViewer(l, viewer, { restart: running });
        controls.append(
          h(
            'div',
            { class: 'split' },
            h('button', { class: 'btn small', disabled: !books.length, title: running ? 'Open in the viewer (it is already open: Restart applies the changes)' : 'Open every book of this list together in a PDF viewer (through docsessions)', onClick: () => go(undefined) }, icon('session', 14), running ? `Restart in ${viewerName(sess.viewer)}` : `Open in ${viewerName(sess?.viewer ?? dflt?.id)}`),
            h('button', { class: 'btn small caret', disabled: !books.length, title: 'Choose the viewer', 'aria-label': 'Choose the viewer', onClick: (e) => popMenu(e.currentTarget, viewerItems({ current: sess?.viewer ?? dflt?.id, verb: running ? 'Restart in' : 'Open in', pick: go })) }, icon('chevron', 12)),
          ),
        );
      }
      controls.append(
        h('button', {
          class: 'icon-btn', title: 'This list: copy, send to a session', 'aria-label': 'List actions',
          onClick: (e) => popMenu(e.currentTarget, [
            { label: 'Copy this list', onClick: async () => { const r = await copyList(curList()); if (r) location.hash = hashFor('list', [String(r.id)]); } },
            ...(store.info?.sessions ? [{ label: 'Send to a session…', onClick: () => openSessionPicker({ listId: ctx.listId, listName: curList().name }) }] : []),
          ]),
        }, icon('more', 18)),
      );
    }
    if (ctx.kind === 'files' && canRename()) {
      controls.append(h('button', { class: 'icon-btn', title: 'New folder here', 'aria-label': 'New folder here', onClick: () => newFolder(ctx.dir ?? '') }, icon('folderplus', 18)));
    }
    if (ctx.kind === 'files' && ctx.dir && (canRename() || canWrite())) {
      const dirName = ctx.dir.split('/').at(-1);
      controls.append(
        h('button', {
          class: 'icon-btn',
          title: 'This folder: rename, move, show in file manager, trash',
          'aria-label': 'Folder actions',
          onClick: (e) =>
            popMenu(e.currentTarget, [
              canRename() ? { label: 'Rename folder…', onClick: () => doRenameFolder(ctx.dir, dirName) } : null,
              canRename() ? { label: 'Move folder to…', onClick: () => openMove({ folders: [{ path: ctx.dir, name: dirName }] }, { onDone: () => afterFolderChange(ctx.dir, null) }) } : null,
              canWrite() ? { label: 'Show in file manager', onClick: () => reveal({ dir: ctx.dir }) } : null,
              canRename() ? { label: 'Move folder to trash…', danger: true, onClick: () => doTrashFolder(ctx.dir, dirName, loaded ? books.length : 0) } : null,
            ].filter(Boolean)),
        }, icon('more', 18)),
      );
    }
    const view = settings.view;
    controls.append(
      h(
        'div',
        { class: 'seg' },
        h('button', { class: view === 'grid' ? 'on' : '', title: 'Grid', onClick: () => setSetting('view', 'grid') }, icon('grid', 16)),
        h('button', { class: view === 'list' ? 'on' : '', title: 'List', onClick: () => setSetting('view', 'list') }, icon('rows', 16)),
      ),
    );
    head.replaceChildren(left, controls);
  }

  function renderFilters() {
    const items = [];
    if (ctx.kind === 'all') {
      const ids = (route.query.get('tags') ?? '').split(',').filter(Boolean).map(Number);
      for (const id of ids) {
        const t = tagById.get(id);
        if (!t) continue;
        const rest = ids.filter((x) => x !== id);
        items.push(
          h('a', { class: 'filter-pill', href: hashFor('all', [], { q: route.query.get('q'), tags: rest.join(','), format: route.query.get('format') }) }, chip(t), icon('x', 12)),
        );
      }
      const fmt = route.query.get('format');
      const addFmt = (f) =>
        h('a', { class: 'seg-pill' + (fmt === f ? ' on' : ''), href: hashFor('all', [], { q: route.query.get('q'), tags: route.query.get('tags'), untagged: route.query.get('untagged'), format: fmt === f ? '' : f }) }, f.toUpperCase());
      items.push(h('span', { class: 'spacer' }), ...['pdf', 'cbz', 'epub'].filter((f) => (store.info?.byFormat?.[f] ?? 0) > 0).map(addFmt));
    }
    if (searchQ && (ctx.kind === 'all' || ctx.kind === 'files')) {
      const on = settings.searchFolders !== false;
      const held = on && !folderHitsOn(); // on, but a file type or tag is chosen
      if (!items.some((i) => i.className === 'spacer')) items.push(h('span', { class: 'spacer' }));
      items.push(h('button', { class: 'seg-pill' + (on && !held ? ' on' : ''), type: 'button', 'aria-pressed': String(on && !held), title: held ? 'Folders are left out while a file type or tag is chosen' : on ? 'Folders and series matching the search are listed (click to leave them out)' : 'Folders are left out (click to list matching folders)', onClick: () => setSetting('searchFolders', !on) }, 'Folders'));
    }
    if (scoped && !(ctx.kind === 'files' && !ctx.dir)) {
      // The search stays in the folder / list you are looking at; one click widens it.
      const where = ctx.kind === 'files' ? (ctx.dir ? `“${ctx.dir.split('/').at(-1)}” and its subfolders` : 'the library') : ctx.kind === 'list' ? `“${title}”` : title.toLowerCase();
      items.push(
        h('span', { class: 'scope-note' }, `Searching ${where} only.`),
        h('a', { class: 'scope-link', href: hashFor('all', [], { q: searchQ }) }, 'Search the whole library'),
      );
    }
    filters.replaceChildren(...items);
    filters.classList.toggle('hidden', !items.length);
  }

  // ------------------------------------------------------------ selection
  function renderSelBar() {
    const n = selected.size;
    selBar.classList.toggle('hidden', n === 0);
    if (!n) return;
    const picked = () => books.filter((b) => selected.has(b.id));
    selBar.replaceChildren(
      ...[
      h('strong', null, `${n} selected`),
      h('button', { class: 'btn small', onClick: () => openTagPicker(picked(), { onChange: afterEdit(picked) }) }, icon('tag', 14), 'Tag'),
      h('button', { class: 'btn small', onClick: () => openListPicker(picked(), { onChange: afterEdit(picked) }) }, icon('list', 14), 'Add to list'),
      store.info?.sessions ? h('button', { class: 'btn small', onClick: () => openSessionPicker({ bookIds: picked().map((b) => b.id) }) }, icon('session', 14), 'Add to session') : null,
      h('button', { class: 'btn small', onClick: (e) => openWithMenu(e.currentTarget, { bookIds: [...selected] }, selected.size) }, icon('external', 14), 'Open with…'),
      canRename() ? h('button', { class: 'btn small', onClick: () => openRename(picked(), { onDone: afterRename }) }, icon('edit', 14), 'Rename…') : null,
      canRename() ? h('button', { class: 'btn small', onClick: () => openMove({ books: picked() }, { onDone: afterRename }) }, icon('folder', 14), 'Move to…') : null,
      canRename() ? h('button', { class: 'btn small danger', onClick: () => doTrashBooks(picked()) }, icon('trash', 14), 'Move to trash…') : null,
      isList ? h('button', { class: 'btn small', onClick: () => removeFromList([...selected]) }, icon('x', 14), 'Remove from list') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', onClick: () => { books.forEach((b) => selected.add(b.id)); syncSelection(); } }, 'Select all'),
      h('button', { class: 'btn small', onClick: () => { selected.clear(); syncSelection(); } }, 'Clear'),
      ].filter(Boolean), // replaceChildren would print a null as the text "null"
    );
  }

  async function removeFromList(ids) {
    try {
      await api.post(`/lists/${ctx.listId}/items/remove`, { bookIds: ids });
      ids.forEach((id) => selected.delete(id));
      await refreshMeta();
      toast(`Removed ${plural(ids.length, 'book')} from the list (the files are untouched)`);
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  function syncSelection() {
    for (const [id, el] of cardEls) el.classList.toggle('selected', selected.has(id));
    root.classList.toggle('selecting', selected.size > 0);
    renderSelBar();
  }

  function toggleSelect(book, index, shift) {
    if (shift && lastClicked >= 0) {
      const [a, b] = [Math.min(lastClicked, index), Math.max(lastClicked, index)];
      for (let i = a; i <= b; i++) selected.add(books[i].id);
    } else if (selected.has(book.id)) selected.delete(book.id);
    else selected.add(book.id);
    lastClicked = index;
    syncSelection();
  }

  /** Draw the cover again from the file (a saved cover is only a cache), then show the new one. */
  const rebuildCover = async (book) => {
    try {
      await api.post(`/books/${book.id}/cover/rebuild`);
      await refreshCover(book);
      for (const img of document.querySelectorAll(`.card[data-id="${book.id}"] .cover img`)) {
        img.removeAttribute('src');
        img.src = coverUrl(book);
      }
      toast('Cover rebuilt');
    } catch (e) {
      toast(`Could not rebuild the cover: ${e.message}`);
    }
  };
  const canRename = () => !store.info?.readOnly && canWrite();
  /** Show a book or folder in the computer's file manager (only from the computer Shelf runs on). */
  const reveal = async (target) => {
    try {
      await api.post('/reveal', target);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const afterRename = () => {
    selected.clear();
    syncSelection();
    refreshMeta();
    booksChanged(); // reload: names (and so order) changed
  };
  /** After a folder was renamed or trashed: if this page was inside it, follow it (or step out to the parent). */
  const leaveIfInside = (dir, to) => {
    const here = ctx.dir ?? '';
    if (here === dir || here.startsWith(dir + '/')) {
      const target = to === null ? dir.split('/').slice(0, -1).join('/') : to + here.slice(dir.length);
      location.hash = hashFor('files', dirSegments(target));
    }
  };
  const afterFolderChange = async (dir, to) => {
    selected.clear();
    await refreshMeta();
    leaveIfInside(dir, to);
    booksChanged();
  };
  const doRenameFolder = async (dir, name) => {
    const r = await renameFolder(dir, name);
    if (r) await afterFolderChange(r.from, r.to);
  };
  const doTrashFolder = async (dir, name, total) => {
    if (await trashFolder(dir, name, total)) await afterFolderChange(dir, null);
  };
  const doTrashBooks = async (list) => {
    if (await trashBooks(list)) {
      selected.clear();
      await refreshMeta();
      booksChanged();
    }
  };
  const afterEdit = (getBooks) => () => {
    for (const b of getBooks()) replaceCard(b);
    if (ctx.kind === 'all' && (route.query.get('tags') || route.query.get('untagged'))) load();
  };

  // ------------------------------------------------------------ cards
  function coverEl(book) {
    // `loading` must be set BEFORE `src`, or the browser starts the fetch eagerly and ignores lazy.
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '', draggable: false });
    img.src = coverUrl(book);
    img.addEventListener('error', () => img.remove());
    return h(
      'div',
      { class: 'cover' },
      h('div', { class: 'ph', style: { background: `hsl(${hueOf(bookName(book))} 32% 26%)` } }, h('span', null, initials(bookName(book)))),
      img,
    );
  }

  function tagChips(book) {
    const tags = book.tagIds.map((id) => tagById.get(id)).filter(Boolean);
    return h('div', { class: 'tags' }, tags.map(chip));
  }

  function bookCard(book, index) {
    const inDir = ctx.kind === 'files' && !isRec() && settings.groupComics ? ctx.dir : null;
    const pct = finishedPct(book);
    const sub = isAdded ? `Added ${ago(book.addedAt)}` : book.author ?? (book.series ? book.series + (book.number ? ` #${book.number}` : '') : book.group ? '' : book.dir.split('/').at(-1) ?? '');
    const check = h(
      'button',
      {
        class: 'check',
        title: 'Select',
        'aria-label': 'Select',
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleSelect(book, index, e.shiftKey);
        },
      },
      icon('check', 14),
    );
    const unlist = isList
      ? h('button', { class: 'unlist', title: 'Remove from this list', 'aria-label': 'Remove from this list', onClick: (e) => { e.preventDefault(); e.stopPropagation(); removeFromList([book.id]); } }, icon('x', 14))
      : null;
    const flipHere = () => {
      const wrap = card.querySelector('.cover-wrap');
      const to = (page, total, frac) => { // an EPUB's page here is told to the reader as how far through the book it starts
        const href = openHref(book);
        location.hash = `${href}${href.includes('?') ? '&' : '?'}${book.format === 'epub' ? `frac=${(frac ?? (((page - 1) / total) || 0)).toFixed(6)}` : `page=${page}`}`;
      };
      openFlip(wrap, book, { open: to, saved: () => replaceCard(book) });
    };
    const flipBtn = canFlip(book)
      ? h('button', { class: 'flipbtn', title: 'Flip through', 'aria-label': 'Flip through this book', onClick: (e) => { e.preventDefault(); e.stopPropagation(); flipHere(); } }, icon('pages', 15))
      : null;
    const more = h(
      'button',
      {
        class: 'more',
        title: 'More',
        'aria-label': 'More actions',
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          popMenu(e.currentTarget, [
            { label: 'Open', onClick: () => (location.hash = cardHref(book, inDir)) },
            canFlip(book) && settings.flipPeek ? { label: 'Flip through', onClick: flipHere } : null,
            { label: 'Details', onClick: () => openBookInfo(book, { onChange: () => { replaceCard(book); } }) },
            { label: 'Tags…', onClick: () => openTagPicker([book], { onChange: afterEdit(() => [book]) }) },
            { label: 'Add to reading list…', onClick: () => openListPicker([book], { onChange: afterEdit(() => [book]) }) },
            isList ? { label: 'Remove from this list', onClick: () => removeFromList([book.id]) } : null,
            canRename() && !book.isFolder ? { label: 'Rename…', onClick: () => openRename([book], { onDone: afterRename }) } : null,
            canRename() && book.group ? { label: 'Rename folder…', onClick: () => doRenameFolder(book.dir, book.group) } : null,
            canRename() ? { label: 'Move to…', onClick: () => openMove({ books: [book] }, { onDone: afterRename }) } : null,
            canWrite() ? { label: 'Show in file manager', onClick: () => reveal({ id: book.id }) } : null,
            ...(store.info?.sessions && !book.isFolder ? [{ label: 'Add to session…', onClick: () => openSessionPicker({ bookIds: [book.id] }) }] : []),
            ...readerMenuItems({ bookIds: [book.id] }, 1),
            book.isFolder ? null : { label: 'Rebuild cover', onClick: () => rebuildCover(book) },
            book.isFolder ? null : { label: 'Download', onClick: () => (location.href = fileUrl(book, true)) },
            canRename() ? { label: 'Move to trash…', danger: true, onClick: () => doTrashBooks([book]) } : null,
          ].filter(Boolean));
        },
      },
      icon('more', 16),
    );

    const card = h(
      'a',
      {
        class: 'card book' + (selected.has(book.id) ? ' selected' : ''),
        href: cardHref(book, inDir),
        dataset: { id: book.id, format: book.format },
        title: `${bookName(book)}\n${book.path}`,
        draggable: isList && listSort === 'manual',
        onClick: (e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || selected.size > 0) {
            e.preventDefault();
            toggleSelect(book, index, e.shiftKey);
          }
        },
        onContextmenu: (e) => {
          e.preventDefault();
          more.click();
        },
      },
      bookBody(book, h('div', { class: 'cover-wrap' }, coverEl(book), h('span', { class: 'badge fmt' }, book.format.toUpperCase()), book.pages ? h('span', { class: 'badge pg' }, `${book.format === 'epub' ? '~' : ''}${book.pages} p`) : null, check, more, flipBtn, isList ? unlist : null, progressMarks(pct))),
      h(
        'div',
        { class: 'meta' },
        h('div', { class: 'title' }, bookName(book)),
        h('div', { class: 'sub' }, sub),
        h('div', { class: 'row-info' }, h('span', null, book.pages ? `${book.format === 'epub' ? '~' : ''}${book.pages} p` : ''), h('span', null, fmtBytes(book.size)), h('span', null, book.group ? book.dir.split('/').slice(0, -1).join('/') : book.dir)),
        tagChips(book),
      ),
    );
    if (canFlip(book)) card.addEventListener('flip-request', flipHere); // Space on a hovered book (see onKey)
    card.addEventListener('dragstart', (e) => carryBooks(e, selected.has(book.id) ? [...selected] : [book.id]));
    if (isList) wireDrag(card, book);
    return card;
  }

  function replaceCard(book) {
    const old = cardEls.get(book.id);
    if (!old) return;
    const fresh = bookCard(book, books.indexOf(book));
    cardEls.set(book.id, fresh);
    old.replaceWith(fresh);
  }

  /** Rename / trash for a folder card (not for read-only libraries). */
  function folderMore(d, total, extra = []) {
    if (!canRename() && !canWrite()) return null;
    const more = h(
      'button',
      {
        class: 'more',
        title: 'More',
        'aria-label': 'More actions',
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          popMenu(e.currentTarget, [
            { label: 'Open', onClick: () => (location.hash = hashFor('files', dirSegments(d.path))) },
            ...extra,
            canRename() ? { label: 'Rename folder…', onClick: () => doRenameFolder(d.path, d.name) } : null,
            canRename() ? { label: 'Move folder to…', onClick: () => openMove({ folders: [{ path: d.path, name: d.name }] }, { onDone: () => afterFolderChange(d.path, null) }) } : null,
            canWrite() ? { label: 'Show in file manager', onClick: () => reveal({ dir: d.path }) } : null,
            canRename() ? { label: 'Move folder to trash…', danger: true, onClick: () => doTrashFolder(d.path, d.name, total) } : null,
          ].filter(Boolean));
        },
      },
      icon('more', 16),
    );
    return more;
  }

  /** A folder card takes books and folders dropped on it, and can itself be dragged into another folder. */
  function wireFolderDrag(card, dirPath) {
    if (!canRename()) return;
    dropToFolder(card, () => dirPath);
    card.addEventListener('dragstart', (e) => carryFolder(e, dirPath));
  }

  function folderCard(d) {
    const rec = isRec();
    const more = folderMore(d, d.total);
    const card = h(
      'a',
      { class: 'card folder', href: hashFor('files', dirSegments(d.path), rec ? { r: 1 } : {}), onContextmenu: more ? (e) => { e.preventDefault(); more.click(); } : null },
      h('div', { class: 'cover-wrap' }, h('div', { class: 'folder-art' }, icon('folder', 40)), more),
      h('div', { class: 'meta' }, h('div', { class: 'title' }, d.name), h('div', { class: 'sub' }, plural(d.total, 'book'))),
    );
    wireFolderDrag(card, d.path);
    return card;
  }

  const groupCount = (info) => plural(info.units, 'comic') + (info.pages ? ` · ${info.pages.toLocaleString('en-US')} ${info.pages === 1 ? 'page' : 'pages'}` : '');

  /** A folder holding 2+ comics: one card, named after the folder, covered by its first comic. */
  function groupCard(d, info) {
    const el = groupCardEl(d, info);
    wireFolderDrag(el, d.path);
    return el;
  }
  function groupCardEl(d, info) {
    const rec = isRec();
    const pct = Math.floor((info.fraction ?? 0) * 100);
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '', draggable: false });
    img.src = coverUrl(info.cover);
    img.addEventListener('error', () => img.remove());
    const groupBooks = () => api.get('/books?dir=' + encodeURIComponent(d.path));
    const more = folderMore(d, info.units, [
      { label: `Tag all ${info.units}…`, onClick: async () => openTagPicker(await groupBooks(), { onChange: () => {} }) },
      { label: `Add all ${info.units} to reading list…`, onClick: async () => openListPicker(await groupBooks(), { onChange: () => {} }) },
    ]);
    return h(
      'a',
      { class: 'card folder group', href: hashFor('files', dirSegments(d.path), rec ? { r: 1 } : {}), title: `${d.name}\n${groupCount(info)}`, onContextmenu: more ? (e) => { e.preventDefault(); more.click(); } : null },
      h(
        'div',
        { class: 'series-stack' },
        h(
          'div',
          { class: 'cover-wrap' },
          h('div', { class: 'cover' }, h('div', { class: 'ph', style: { background: `hsl(${hueOf(d.name)} 32% 26%)` } }, h('span', null, initials(d.name))), img),
          h('span', { class: 'badge fmt' }, `×${info.units}`),
          more,
          progressMarks(pct),
        ),
      ),
      h('div', { class: 'meta' }, h('div', { class: 'title' }, d.name), h('div', { class: 'sub' }, `${groupCount(info)}${info.matched != null && info.matched < info.units ? `, ${info.matched} ${isAdded ? 'new' : 'match'}` : ''}${info.done ? `, ${info.done} read` : pct ? `, ${pct}%` : ''}`)),
    );
  }

  // ------------------------------------------------------------ drag to reorder (reading lists, manual order)
  let dragId = null;
  function wireDrag(card, book) {
    card.addEventListener('dragstart', (e) => {
      dragId = book.id;
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', `${location.origin}/#/read/${book.id}`);
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => {
      dragId = null;
      card.classList.remove('dragging');
      content.querySelectorAll('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));
    });
    card.addEventListener('dragover', (e) => {
      if (dragId == null || dragId === book.id) return;
      e.preventDefault();
      const r = card.getBoundingClientRect();
      const after = settings.view === 'list' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
      card.classList.toggle('drop-after', after);
      card.classList.toggle('drop-before', !after);
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      if (dragId == null || dragId === book.id) return;
      const after = card.classList.contains('drop-after');
      const order = books.map((b) => b.id).filter((id) => id !== dragId);
      let at = order.indexOf(book.id) + (after ? 1 : 0);
      order.splice(at, 0, dragId);
      try {
        await api.put(`/lists/${ctx.listId}/order`, { bookIds: order });
        await load();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // Books dropped on the page (from another page or tab, a link, files from the desktop) join the list, at
  // the card they were dropped on when the order is manual.
  if (isList) {
    const hot = (on) => root.classList.toggle('drop-hot', on);
    root.addEventListener('dragover', (e) => {
      if (dragId != null || !dragHasBooks(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      hot(true);
    });
    root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) hot(false); });
    root.addEventListener('drop', async (e) => {
      if (dragId != null) return;
      e.preventDefault();
      hot(false);
      let at;
      const cardEl = e.target.closest?.('.card.book');
      if (cardEl && listSort === 'manual') {
        const i = books.findIndex((b) => String(b.id) === cardEl.dataset.id);
        const r = cardEl.getBoundingClientRect();
        const after = settings.view === 'list' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
        if (i >= 0) at = i + (after ? 1 : 0);
      }
      const r = await addToList(curList(), readDrop(e.dataTransfer), { at });
      if (r) load();
    });
  }

  // ------------------------------------------------------------ render
  function render() {
    const scroller = root.closest('.main');
    const keepY = scroller ? scroller.scrollTop : 0;
    renderHead();
    renderFilters();
    cardEls.clear();
    content.className = `lib-content view-${settings.view}`;

    if (!loaded) {
      content.replaceChildren(h('div', { class: 'empty' }, 'Loading…'));
      return;
    }

    const items = [];
    if (isAdded) items.push(addedNote());
    const panel = series ? seriesPanel() : null;
    // A search also finds folders: one whose own name has a search word, and whose path has all of them ("manga" finds the folder manga; "manga one" finds manga/One Piece).
    if (searchQ && folderHitsOn() && (ctx.kind === 'all' || ctx.kind === 'files')) {
      const terms = searchQ.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
      const inside = ctx.kind === 'files' && ctx.dir ? `${ctx.dir}/` : '';
      const shownAsSeries = new Set(entries.filter((e) => e.seriesCard).map((e) => e.seriesCard.dir));
      for (const d of store.tree.dirs) {
        const path = d.path.toLowerCase();
        if (inside && !d.path.startsWith(inside)) continue;
        if (!d.total || shownAsSeries.has(d.path)) continue;
        if (terms.every((t) => path.includes(t)) && terms.some((t) => d.name.toLowerCase().includes(t))) items.push(folderCard(d));
      }
    }
    if (ctx.kind === 'files' && !isRec()) {
      const dir = route.rest.join('/');
      for (const d of store.tree.dirs.filter((x) => x.parent === dir)) {
        const info = dirInfo.get(d.path);
        if (info?.kind === 'single') continue; // its one comic is in `books`
        items.push(info?.kind === 'group' ? groupCard(d, info) : folderCard(d));
      }
    }
    let bi = 0;
    for (const b of entries) {
      if (b.seriesCard) {
        const sc = b.seriesCard;
        items.push(groupCard({ path: sc.dir, name: sc.name }, { ...sc, matched: sc.matched }));
        continue;
      }
      const el = bookCard(b, bi++);
      cardEls.set(b.id, el);
      items.push(el);
    }

    if (!entries.length && isAdded) {
      content.replaceChildren(h('div', { class: 'grid' }, items), emptyState());
    } else if (!items.length) {
      content.replaceChildren(emptyState());
    } else {
      content.replaceChildren(...(panel ? [panel] : []), h('div', { class: 'grid' }, items));
    }
    root.classList.toggle('selecting', selected.size > 0);
    renderSelBar();
    if (scroller && keepY) scroller.scrollTop = keepY;
  }

  /** A folder of 2+ comics: one button to read it from where you left off, straight through all its parts. */
  function seriesPanel() {
    const s = series;
    const next = s.parts.find((p) => p.id === s.next);
    const pct = Math.floor(s.fraction * 100);
    const label = s.state === 'new' ? 'Read' : s.state === 'done' ? 'Read again' : 'Continue';
    const where = s.state === 'reading' && next ? ` · ${bookName(next)}${next.progress.page > 1 && !(next.pages && next.progress.page >= next.pages) ? `, page ${next.progress.page}` : ''}` : '';
    return h(
      'div',
      { class: 'series-panel' },
      h('a', { class: 'btn primary', href: hashFor('read', [String(s.state === 'done' ? s.parts[0].id : s.next)]), title: 'Opens the reader; the next part follows on without a break' }, icon('play', 14), label),
      canRename() && !s.parts.every((p) => p.isFolder) ? h('button', { class: 'btn', title: 'Rename all parts of this series with find & replace, numbering and more', onClick: () => openRename(s.parts, { onDone: afterRename }) }, icon('edit', 14), 'Rename parts…') : null,
      h(
        'div',
        { class: 'series-info' },
        h('div', null, h('strong', null, plural(s.parts.length, 'part')), h('span', { class: 'muted' }, ` · ${s.done} finished · ${pct}% read${where}`)),
        h('div', { class: 'series-bar', title: `${pct}% of the whole series` }, h('i', { style: { width: `${pct}%` } })),
      ),
    );
  }

  /** The rule for this page, stated on the page itself. */
  function addedNote() {
    return h(
      'div',
      { class: 'page-note' },
      h('strong', null, 'What counts as "recently added"'),
      h(
        'ul',
        null,
        h('li', null, `Books Shelf first found in the last ${settings.addedDays} days, newest first. Change the range with the menu above.`),
        h('li', null, 'The date is when Shelf first indexed the file (at a scan), not the file\'s own modified date. A scan runs when Shelf starts and when you return to this tab.'),
        h('li', null, 'The very first scan of a library is the starting point and does not count, otherwise every book would look new.'),
        h('li', null, 'Moving or renaming a file keeps its original date; so does editing it (for example, adding PDF notes).'),
      ),
    );
  }

  function emptyState() {
    if (store.tree.root.total === 0) {
      const scanning = store.scan?.running;
      return h(
        'div',
        { class: 'empty' },
        icon('inbox', 40),
        h('h2', null, scanning ? 'Scanning your library…' : 'No books found'),
        store.scan?.error ? h('p', { class: 'err' }, store.scan.error) : null,
        h('p', { class: 'muted' }, 'Looking in ', h('code', null, store.info?.libraryDir ?? '…'), '. Supported: PDF, CBZ (and .zip with images), EPUB.'),
      );
    }
    const msg =
      isList ? 'This reading list is empty. Search for books in the field above, drag books here, or select books anywhere and use “Add to list”.'
      : isRecent ? 'Nothing read yet. Books you open show up here.'
      : isAdded ? `Nothing new in the last ${settings.addedDays} days.`
      : ctx.kind === 'all' ? 'No books match.'
      : 'This folder is empty.';
    return h('div', { class: 'empty' }, icon('inbox', 40), h('p', null, msg));
  }

  // ------------------------------------------------------------ lifecycle
  const onBooks = () => load();
  events.addEventListener('books-changed', onBooks);
  const unsub = subscribe(() => {
    if (!loaded) return;
    renderHead(); // titles/lists names may have changed
    renderFilters();
  });
  const unsubSettings = (() => {
    const fn = (key) => {
      if (key === 'sort' || key === 'order' || key === 'nameSource' || key === 'groupComics' || key === 'addedDays') load();
      else if (key === 'searchFolders') { load(); renderFilters(); }
      else if (key === 'view' || key === '*') render();
      else renderHead();
    };
    onSettings(fn);
    return fn;
  })();

  const onKey = (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (document.getElementById('modal-root').childElementCount) return;
    if (e.key === ' ' && settings.flipPeek && settings.flipSpace && tag !== 'BUTTON' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !document.querySelector('.flip-layer, .popmenu')) {
      const hovered = [...root.querySelectorAll('.card.book:hover')].pop(); // the book under the pointer, if it can be flipped through
      if (hovered) {
        e.preventDefault();
        hovered.dispatchEvent(new Event('flip-request'));
      }
      return;
    }
    if (isList && (e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
      e.preventDefault();
      removeFromList([...selected]);
    } else if (e.key === 'Escape' && selected.size) {
      selected.clear();
      syncSelection();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && books.length) {
      e.preventDefault();
      books.forEach((b) => selected.add(b.id));
      syncSelection();
    }
  };
  document.addEventListener('keydown', onKey);

  renderHead();
  renderFilters();
  render();
  load();

  return {
    el: root,
    title,
    ready,
    destroy() {
      dead = true;
      events.removeEventListener('books-changed', onBooks);
      unsub();
      document.removeEventListener('keydown', onKey);
      unsubSettings();
    },
  };
}
