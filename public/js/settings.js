import { api } from './api.js';
import { booksChanged, canWrite, refreshInfo, refreshMeta, refreshSessions, runScan, store } from './store.js';
import { confirmDialog, modal, toast } from './ui.js';
import { fmtBytes, h, icon } from './util.js';
import { openReadersManager } from './readers.js';
import { identityHelp, openMissing } from './missing.js';
import { openTrash } from './trashview.js';

export const SORTS = [
  ['title', 'Name'],
  ['author', 'Author'],
  ['added', 'Date added'],
  ['path', 'Folder / path'],
  ['size', 'File size'],
  ['pages', 'Pages'],
  ['read', 'Last read'],
  ['random', 'Random'],
];

export const SIDEBAR_SECTIONS = [['browse', 'Browse'], ['folders', 'Folders'], ['lists', 'Reading lists (and sessions)'], ['tags', 'Tags']];
/** The sidebar sections in the order chosen; unknown names are dropped and any that are missing go last. */
export const sidebarOrder = () => {
  const want = String(settings.sidebarOrder ?? '').split(',').filter((k) => SIDEBAR_SECTIONS.some(([x]) => x === k));
  const seen = [...new Set(want)];
  for (const [k] of SIDEBAR_SECTIONS) if (!seen.includes(k)) seen.push(k);
  return seen;
};

// What a card shows: always, only while the pointer is over it, or never (progress also: until the book is finished).
const SHOW = [['always', 'Always'], ['hover', 'On hover'], ['never', 'Never']];
/** These used to be on/off switches; an old saved true/false becomes always/never. */
const CARD_PARTS = ['showAuthor', 'showFormat', 'showPages', 'showTags', 'showProgress'];
function cardPart(key, v) {
  const item = SCHEMA.flatMap((g) => g.items).find((i) => i.key === key);
  if (v === true) return 'always';
  if (v === false) return 'never';
  return item.options.some(([o]) => o === v) ? v : item.default;
}

// Adding a display option = adding one entry here, a CSS rule (or a line in applySettings), and you're done.
// The settings dialog is generated from this table.
const SCHEMA = [
  {
    group: 'Library',
    items: [
      { key: 'nameSource', label: 'Show names from', type: 'select', options: [['filename', 'File name'], ['metadata', 'Book metadata (title)']], default: 'filename' },
      { key: 'view', label: 'Layout', type: 'select', options: [['grid', 'Grid'], ['list', 'List']], default: 'grid' },
      { key: 'cardWidth', label: 'Card width', type: 'range', min: 100, max: 320, step: 10, unit: 'px', default: 170 },
      { key: 'cardGap', label: 'Card gap', type: 'range', min: 4, max: 40, step: 2, unit: 'px', default: 16 },
      { key: 'coverFit', label: 'Cover fit', type: 'select', options: [['cover', 'Fill (crop)'], ['contain', 'Fit (letterbox)']], default: 'cover' },
      { key: 'coverRatio', label: 'Cover shape', type: 'select', options: [['2 / 3', 'Portrait 2:3'], ['3 / 4', 'Portrait 3:4'], ['1 / 1', 'Square']], default: '2 / 3' },
      { key: 'titleLines', label: 'Title lines', type: 'select', options: [['1', '1'], ['2', '2'], ['3', '3']], default: '2' },
      { key: 'groupComics', label: 'Multi-part series as one card (folders with several comics)', type: 'checkbox', default: true },
      { key: 'searchFolders', label: 'Include matching folders in search results', type: 'checkbox', default: true },
      {
        key: 'fileManager',
        label: 'Show in file manager: command',
        hint: "Leave empty for your desktop's own. Placeholders: {file} {dir} {name} {uri}. For example: nautilus --select {file}, dolphin --select {file}, thunar {dir}, open -R {file}. Only the computer Shelf runs on can change it.",
        type: 'text',
        placeholder: 'default',
        default: '',
      },
      { key: 'showAuthor', label: 'Author / folder line', type: 'select', options: SHOW, default: 'always' },
      { key: 'showFormat', label: 'Format badge', type: 'select', options: SHOW, default: 'always' },
      { key: 'showPages', label: 'Page count', type: 'select', options: SHOW, default: 'always' },
      { key: 'showTags', label: 'Tags on cards', type: 'select', options: SHOW, default: 'never' },
      { key: 'progressStyle', label: 'Reading progress shown as', type: 'select', options: [['ribbon', 'Bookmark ribbon'], ['bar', 'Bar along the bottom']], default: 'ribbon' },
      { key: 'showProgress', label: 'Reading progress', type: 'select', options: [['always', 'Always'], ['unfinished', 'Until finished'], ['hover', 'On hover'], ['never', 'Never']], default: 'always' },
    ],
  },
  {
    // Each of these draws something extra on every card. On a big library or an old computer, turn off what you can live without
    // (page edges and shadows cost the most while scrolling; tilt and shading only work while the pointer is on a book).
    group: 'Card effects',
    items: [
      { key: 'lightCards', label: 'Simple cards (no 3D edges, tilt, blur or motion): easier on a phone or tablet. Only on this device', type: 'select', options: [['auto', 'Automatic: on for touch screens'], ['on', 'Always'], ['off', 'Never']], default: 'auto', local: true },
      { key: 'pageEdge', label: 'Books as solids: page edges, spine, thickness (heaviest)', type: 'checkbox', default: true },
      { key: 'spineColour', label: 'Spine takes the cover\'s colour', type: 'checkbox', default: true },
      { key: 'cardTilt', label: 'Tilt covers toward the pointer', type: 'checkbox', default: true },
      { key: 'cardShade', label: 'Shading that follows the tilt', type: 'checkbox', default: true },
      { key: 'coverShadow', label: 'Shadows under covers', type: 'checkbox', default: true },
      { key: 'badgeBlur', label: 'Frosted format and page badges', type: 'checkbox', default: true },
      { key: 'ribbonShadow', label: 'Shadow under bookmark ribbons', type: 'checkbox', default: true },
      { key: 'cardMotion', label: 'Animated card motion (lift, ease, ribbon growth)', type: 'checkbox', default: true },
      { key: 'flipPeek', label: 'Flip-through viewer: leaf through a PDF or comic as an open book, right on the shelf', type: 'checkbox', default: true },
      { key: 'flipButton', label: 'Show its button on covers (also in the card menu)', type: 'checkbox', default: true },
      { key: 'flipSpace', label: 'Space opens it for the book under the pointer', type: 'checkbox', default: true },
      { key: 'flipDim', label: 'Dimming of the shelf behind the flip-through book (contrast with the book)', type: 'range', min: 0, max: 95, step: 5, unit: '%', default: 66 },
      { key: 'flipSpeed', label: 'Page-turn speed (flip-through viewer and the reader\'s flip)', type: 'range', min: 50, max: 200, step: 10, unit: '%', default: 100 },
    ],
  },
  {
    group: 'Sorting',
    items: [
      { key: 'sort', label: 'Sort by', type: 'select', options: SORTS, default: 'title' },
      { key: 'order', label: 'Order', type: 'select', options: [['asc', 'Ascending'], ['desc', 'Descending']], default: 'asc' },
      { key: 'treeSort', label: 'Folder list in the sidebar', type: 'select', options: [['name', 'A–Z'], ['recent', 'Recently read first']], default: 'name' },
      { key: 'addedDays', label: '"Recently added" covers the last', type: 'select', options: [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', 'year']], default: '30' },
    ],
  },
  {
    group: 'Appearance',
    items: [
      { key: 'theme', label: 'Theme', type: 'select', options: [['dark', 'Dark'], ['black', 'Black'], ['light', 'Light'], ['sepia', 'Sepia']], default: 'dark' },
      { key: 'accent', label: 'Accent color', type: 'color', default: '#d2a65b' },
      { key: 'uiScale', label: 'Interface size', type: 'range', min: 85, max: 130, step: 5, unit: '%', default: 100 },
      { key: 'sidebarWidth', label: 'Sidebar width', type: 'range', min: 200, max: 400, step: 10, unit: 'px', default: 270 },
      { key: 'sidebarOrder', label: 'Sidebar sections (top to bottom)', type: 'order', options: SIDEBAR_SECTIONS, default: SIDEBAR_SECTIONS.map(([k]) => k).join(','), stacked: true },
      { key: 'flipScale', label: 'Size of the flip-through book', type: 'range', min: 40, max: 115, step: 1, unit: '%', default: 100, hidden: true },
      { key: 'sessionsEnabled', label: 'Use docsessions', type: 'checkbox', default: true, hidden: true },
      { key: 'sessionsOpen', label: 'Sessions folded open under Reading lists', type: 'checkbox', default: true, hidden: true },
    ],
  },
  {
    group: 'Reader',
    items: [
      { key: 'readerBg', label: 'Background', type: 'select', options: [['theme', 'Match theme'], ['black', 'Black'], ['dark', 'Dark'], ['gray', 'Gray'], ['paper', 'Paper']], default: 'theme' },
      { key: 'modePdf', label: 'PDF reading mode', type: 'select', options: [['scroll', 'Continuous scroll'], ['paged', 'One page at a time (horizontal)']], default: 'scroll' },
      { key: 'modeEpub', label: 'Book (EPUB) reading mode', type: 'select', options: [['scroll', 'Continuous scroll'], ['paged', 'Pages, turned like a book']], default: 'scroll' },
      { key: 'modeComic', label: 'Comic reading mode', type: 'select', options: [['scroll', 'Continuous scroll'], ['paged', 'One page at a time (horizontal)']], default: 'scroll' },
      { key: 'rtlComic', label: 'Comic page order (one page at a time)', type: 'select', options: [['ltr', 'Left to right'], ['rtl', 'Right to left (manga)']], default: 'ltr' },
      { key: 'spreadPdf', label: 'PDF pages', type: 'select', options: [['single', 'One at a time'], ['double', 'Two side by side']], default: 'single' },
      { key: 'spreadComic', label: 'Comic pages', type: 'select', options: [['single', 'One at a time'], ['double', 'Two side by side']], default: 'single' },
      { key: 'spreadCover', label: 'Two side by side: first page on its own (cover)', type: 'checkbox', default: true },
      { key: 'readerProgress', label: 'Reading progress bar along the bottom', type: 'checkbox', default: true },
      { key: 'showFolios', label: 'Scrolling: page numbers between pages', type: 'checkbox', default: true },
      { key: 'pagedAnimation', label: 'Animate page turns (one page at a time)', type: 'select', options: [['slide', 'Slide'], ['flip', 'Flip, like a book (two pages side by side; others slide)'], ['off', 'Off']], default: 'slide' },
      { key: 'pdfWidth', label: 'PDF page width', type: 'range', min: 400, max: 2000, step: 50, unit: 'px', default: 900 },
      { key: 'comicWidth', label: 'Comic page width', type: 'range', min: 300, max: 1800, step: 50, unit: 'px', default: 900 },
      { key: 'epubWidth', label: 'EPUB text width', type: 'range', min: 400, max: 1200, step: 20, unit: 'px', default: 720 },
      { key: 'epubFontSize', label: 'EPUB text size', type: 'range', min: 12, max: 36, step: 1, unit: 'px', default: 18 },
      { key: 'epubLine', label: 'EPUB line spacing', type: 'range', min: 1.2, max: 2.2, step: 0.05, unit: '', default: 1.6 },
      { key: 'epubFont', label: 'EPUB font', type: 'select', options: [['serif', 'Serif'], ['sans', 'Sans'], ['book', "The book's own"]], default: 'serif' },
      { key: 'pageGap', label: 'Comic page gap', type: 'range', min: 0, max: 40, step: 2, unit: 'px', default: 0 },
    ],
  },
];

const KEY = 'shelf.settings.v1';
/** Options that belong to one device (this phone's choice of simple cards, say): kept in this browser, never sent to the shelf. */
const LOCAL = new Set(SCHEMA.flatMap((g) => g.items).filter((it) => it.local).map((it) => it.key));
export const settings = {};
for (const g of SCHEMA) for (const it of g.items) settings[it.key] = it.default;
settings.shuffleSeed = 0; // the order "Random" uses; kept (and synced) so browsing around doesn't reshuffle, replaced only by Shuffle
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch {
  /* corrupt or unavailable storage: use defaults */
}
/** Page turns used to be on or off; now they are off, slide or flip. An older saved on/off becomes slide/off. */
const animMode = (v) => (v === false || v === 'off' ? 'off' : v === 'flip' ? 'flip' : 'slide');
settings.pagedAnimation = animMode(settings.pagedAnimation);
export const pageAnim = () => animMode(settings.pagedAnimation);

/** What to call a book on screen: its file name (default) or the title found in its metadata. */
export const stripExt = (filename) => filename.replace(/\.[^.]+$/, '');
// A lone comic in its own folder is called by the folder (that is the series); a folder of images has no extension to strip.
export const bookName = (b) => b.group ?? (settings.nameSource === 'metadata' ? b.title : b.isFolder ? b.filename : stripExt(b.filename));

const listeners = new Set();
export const onSettings = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

// Settings live in the shelf's own data (so every browser and device sees the same ones); the browser
// keeps a copy only so the page paints correctly before the server answers.
const cache = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
};
let pending = {};
let saveTimer = null;
const flushSettings = () => {
  clearTimeout(saveTimer);
  const body = pending;
  pending = {};
  if (!Object.keys(body).length) return;
  api.patch('/settings', body).catch(() => {
    // Couldn't reach the server: keep them for the next change so nothing is silently lost.
    pending = { ...body, ...pending };
  });
};
window.addEventListener('pagehide', () => {
  if (!Object.keys(pending).length) return;
  try {
    fetch('/api/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending), keepalive: true });
  } catch { /* ignore */ }
});

/** Called once at startup: the server's copy wins; a first run on a new shelf uploads what this browser already had. */
export async function syncSettings() {
  let remote;
  try {
    remote = await api.get('/settings');
  } catch {
    return; // offline or locked: carry on with the browser's copy
  }
  const known = new Set(Object.keys(settings));
  const have = Object.keys(remote).filter((k) => known.has(k));
  if (have.length) {
    for (const k of have) settings[k] = remote[k];
    settings.pagedAnimation = animMode(settings.pagedAnimation);
    cache();
    applySettings();
    listeners.forEach((f) => f('*'));
  } else {
    const changed = {};
    for (const g of SCHEMA) for (const it of g.items) if (!LOCAL.has(it.key) && settings[it.key] !== it.default) changed[it.key] = settings[it.key];
    if (Object.keys(changed).length) api.patch('/settings', changed).catch(() => {});
  }
}

export function setSetting(key, value) {
  settings[key] = value;
  cache();
  if (!LOCAL.has(key)) {
    pending[key] = value;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSettings, 400);
  }
  applySettings();
  listeners.forEach((f) => f(key));
}

/** Is a card effect actually drawn right now (chosen, and not switched off by simple cards)? */
export const effectOn = (key) => document.documentElement.dataset[key] === '1';

export function applySettings() {
  const root = document.documentElement;
  const s = settings;
  root.dataset.theme = s.theme;
  root.dataset.coverFit = s.coverFit;
  root.dataset.readerBg = s.readerBg;
  for (const k of CARD_PARTS) root.dataset[k] = s[k] = cardPart(k, s[k]);
  // Simple cards: the heavy card effects are switched off for drawing, without touching what was chosen for them
  // (so a phone can be light while the same shelf on a computer keeps all of them).
  const lite = s.lightCards === 'on' || (s.lightCards !== 'off' && !!window.matchMedia?.('(pointer: coarse)').matches);
  root.dataset.lite = lite ? '1' : '0';
  for (const k of ['pageEdge', 'cardTilt', 'spineColour', 'cardShade', 'badgeBlur', 'ribbonShadow', 'cardMotion']) root.dataset[k] = !lite && s[k] ? '1' : '0';
  for (const k of ['coverShadow', 'flipPeek', 'flipButton']) root.dataset[k] = s[k] ? '1' : '0';
  root.dataset.progressStyle = s.progressStyle;
  root.dataset.showFolios = s.showFolios ? '1' : '0';
  root.dataset.readerProgress = s.readerProgress ? '1' : '0';
  const set = (k, v) => root.style.setProperty(k, v);
  set('--card-w', `${s.cardWidth}px`);
  set('--gap', `${s.cardGap}px`);
  set('--cover-ratio', s.coverRatio);
  set('--cover-fit', s.coverFit);
  set('--title-lines', s.titleLines);
  set('--accent', s.accent);
  set('--sidebar-w', `${s.sidebarWidth}px`);
  set('--page-gap', `${s.pageGap}px`);
  root.style.fontSize = `${(16 * s.uiScale) / 100}px`;
}

function orderControl(item) {
  const box = h('div', { class: 'order-list' });
  const draw = () => {
    const cur = sidebarOrder();
    box.replaceChildren(
      ...cur.map((k, i) =>
        h(
          'div',
          { class: 'order-row' },
          h('span', { class: 'grow' }, item.options.find(([x]) => x === k)?.[1] ?? k),
          h('button', { class: 'icon-btn', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onClick: () => move(i, -1) }, icon('up', 14)),
          h('button', { class: 'icon-btn', title: 'Move down', 'aria-label': 'Move down', disabled: i === cur.length - 1, onClick: () => move(i, 1) }, icon('down', 14)),
        ),
      ),
    );
  };
  const move = (i, d) => {
    const cur = sidebarOrder();
    [cur[i], cur[i + d]] = [cur[i + d], cur[i]];
    setSetting(item.key, cur.join(','));
    draw();
  };
  draw();
  return box;
}

function control(item) {
  const cur = settings[item.key];
  if (item.type === 'order') return orderControl(item);
  if (item.type === 'select') {
    return h(
      'select',
      { class: 'sel', value: String(cur), onChange: (e) => setSetting(item.key, e.target.value) },
      item.options.map(([v, label]) => h('option', { value: v }, label)),
    );
  }
  if (item.type === 'checkbox') {
    return h('input', { type: 'checkbox', checked: !!cur, onChange: (e) => setSetting(item.key, e.target.checked) });
  }
  if (item.type === 'text') {
    const ok = canWrite(); // it runs a program, so it can only be set from the computer Shelf runs on
    return h('input', {
      type: 'text',
      class: 'txt',
      value: String(cur ?? ''),
      placeholder: item.placeholder ?? '',
      disabled: !ok,
      title: ok ? '' : 'Only the computer Shelf runs on can change this.',
      spellcheck: false,
      onChange: (e) => setSetting(item.key, e.target.value.trim()),
    });
  }
  if (item.type === 'color') {
    return h('input', { type: 'color', class: 'color-input', value: cur, onInput: (e) => setSetting(item.key, e.target.value) });
  }
  const out = h('span', { class: 'muted range-val' }, `${cur}${item.unit ?? ''}`);
  const input = h('input', {
    type: 'range',
    min: item.min,
    max: item.max,
    step: item.step,
    value: Math.min(item.max, cur),
    onInput: (e) => {
      out.textContent = `${e.target.value}${item.unit ?? ''}`;
      setSetting(item.key, Number(e.target.value));
    },
  });
  return h('div', { class: 'range-wrap' }, input, out);
}

async function exportData() {
  try {
    const data = await api.get('/export');
    const browserSettings = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k?.startsWith('shelf.')) continue;
        const raw = localStorage.getItem(k);
        try { browserSettings[k] = JSON.parse(raw); } catch { browserSettings[k] = raw; }
      }
    } catch { /* storage unavailable */ }
    data.browserSettings = browserSettings; // small per-browser conveniences (pen colour, reader bar...)
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `shelf-export-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`Exported ${data.tags.length} tags, ${data.lists.length} reading lists, ${data.books.length} books`);
  } catch (e) {
    toast(`Export failed: ${e.message}`, 'error');
  }
}

// Where each option is shown in the settings dialog: a page of the dialog, and under it a sub-heading with its options (by key, in the order shown). An option that is
// in none of these still shows (last, on Appearance), so a new entry in SCHEMA is never lost.
const TABS = [
  { id: 'library', name: 'Library', words: 'names titles sort order recently added folders series', parts: [
    ['', ['nameSource', 'groupComics', 'searchFolders']],
    ['Files', ['fileManager']],
    ['Sorting', ['sort', 'order', 'treeSort', 'addedDays']],
  ] },
  { id: 'cards', name: 'Cards', words: 'covers grid list size gap badge progress ribbon shadow tilt', parts: [
    ['Layout', ['view', 'cardWidth', 'cardGap', 'coverFit', 'coverRatio', 'titleLines']],
    ['What a card shows', ['showAuthor', 'showFormat', 'showPages', 'showTags', 'progressStyle', 'showProgress']],
    ['Effects', ['lightCards', 'pageEdge', 'spineColour', 'cardTilt', 'cardShade', 'coverShadow', 'badgeBlur', 'ribbonShadow', 'cardMotion'], 'Each one draws something extra on every card. If a big library scrolls slowly, turn off what you can live without: page edges and shadows cost the most.'],
  ] },
  { id: 'flip', name: 'Flip-through', words: 'viewer leaf book page turn speed dim space', parts: [
    ['', ['flipPeek', 'flipButton', 'flipSpace', 'flipDim', 'flipSpeed']],
  ] },
  { id: 'look', name: 'Appearance', words: 'theme dark light sepia accent colour color size sidebar', parts: [
    ['', ['theme', 'accent', 'uiScale', 'sidebarWidth', 'sidebarOrder']],
  ] },
  { id: 'reader', name: 'Reader', words: 'reading mode scroll paged spread two pages width font text line spacing comic manga rtl animate flip slide', parts: [
    ['All books', ['readerBg', 'readerProgress', 'pagedAnimation', 'spreadCover']],
    ['PDF', ['modePdf', 'spreadPdf', 'pdfWidth', 'showFolios']],
    ['EPUB', ['modeEpub', 'epubWidth', 'epubFontSize', 'epubLine', 'epubFont']],
    ['Comics', ['modeComic', 'rtlComic', 'spreadComic', 'comicWidth', 'pageGap']],
  ] },
  { id: 'programs', name: 'Programs and apps', words: 'open with okular zathura docsessions sessions viewer external', blocks: ['programs', 'apps'] },
  { id: 'data', name: 'Data and maintenance', words: 'trash restore backup export rescan rebuild covers missing storage reset log out', blocks: ['trash', 'backup', 'maintenance'] },
];
// Options that only matter while another one is on: shown dimmed (and locked) while it is off.
const DEPENDS = { flipButton: 'flipPeek', flipSpace: 'flipPeek', flipDim: 'flipPeek' };
let lastTab = 'library';

// opts.only: show just those pages (the reader opens it with its own three); opts.title: the dialog's title.
export function openSettings(opts) {
  const only = Array.isArray(opts?.only) ? opts.only : null;
  const info = store.info;
  const busy = (btn, fn) => async () => {
    btn.disabled = true;
    try {
      await fn();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  };

  const rescanBtn = h('button', { class: 'btn' }, 'Rescan library');
  rescanBtn.onclick = busy(rescanBtn, async () => {
    await runScan();
    toast('Scanning…');
  });
  const rebuildBtn = h('button', { class: 'btn' }, 'Rebuild metadata');
  rebuildBtn.onclick = busy(rebuildBtn, async () => {
    await runScan({ full: true });
    toast('Re-reading metadata for every book…');
  });
  const coversBtn = h('button', { class: 'btn', title: 'Draw every cover again from its file. Nothing in your library changes.' }, 'Rebuild all covers');
  coversBtn.onclick = busy(coversBtn, async () => {
    const r = await api.post('/covers/rebuild-all');
    toast(`${r.removed} covers cleared. They are drawn again as you browse the library.`);
  });
  const missing = info?.missing ?? 0;
  // Opens the list of missing books, where each can be looked at and forgotten (or all at once).
  const purgeBtn = h('button', { class: 'btn', title: 'See which books are missing and what Shelf remembers about them' });
  const missingLabel = () => (purgeBtn.textContent = store.info?.missing ? `Missing books (${store.info.missing})…` : 'Missing books…');
  missingLabel();
  refreshInfo().then(missingLabel).catch(() => {}); // the count may have changed since the page loaded
  purgeBtn.onclick = () => openMissing({ onChange: missingLabel });
  // The trash: what was moved there, and putting it back.
  const trashBtn = h('button', { class: 'btn', title: 'See what you moved to the trash, and put it back' }, 'Open the trash…');
  const trashLabel = (n) => (trashBtn.textContent = n ? `Open the trash (${n})…` : 'Open the trash…');
  api.get('/trash').then((t) => trashLabel(t.items.length)).catch(() => {});
  trashBtn.onclick = () => openTrash({ onChange: trashLabel });
  const resetBtn = h('button', { class: 'btn' }, 'Reset display settings');
  resetBtn.onclick = () => {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    pending = {};
    api.put('/settings', {}).catch((e) => toast(`Couldn't reset on the server: ${e.message}`, 'error'));
    for (const g of SCHEMA) for (const it of g.items) settings[it.key] = it.default;
    applySettings();
    listeners.forEach((f) => f('*'));
    m.close();
    openSettings();
  };

  const tools = info?.tools;
  const warn =
    tools && (!tools.pdfinfo || !tools.pdftoppm)
      ? h(
          'div',
          { class: 'callout warn' },
          'poppler-utils is not installed, so PDF covers, titles and page counts are unavailable. Run ',
          h('code', null, 'sudo apt install poppler-utils'),
          ', then press “Rebuild metadata”.',
        )
      : null;

  const storageEl = h('div', { class: 'muted small' }, 'Measuring…');
  api.get('/storage').then(
    (s) =>
      storageEl.replaceChildren(
        `${s.books} books · database ${fmtBytes(s.dbBytes)} · ${s.thumbCount} cached covers (${fmtBytes(s.thumbBytes)})`,
        h('br'),
        'Stored in ',
        h('code', null, s.dataDir),
        '. Books are never copied anywhere. Your library is only read, except that highlights, notes and drawings you add to a PDF are saved inside that PDF itself (those for an EPUB are kept in the Shelf database)' + (store.info?.readOnly ? ' (disabled: read-only mode)' : '') + '.',
      ),
    () => storageEl.replaceChildren('Could not read storage info.'),
  );

  const programs = h(
    'section',
    { class: 'set-group' },
    h('h3', null, 'Open with your own programs'),
    h('div', { class: 'muted small' },
      store.readers.length
        ? ['books', 'lists'].map((sc) => `${sc === 'books' ? 'Books' : 'Reading lists'}: ${store.readers.filter((r) => r.scope === sc).map((r) => r.name).join(', ') || 'none'}`).join('  ·  ')
        : 'None yet. Add Okular, Zathura, or your own script (separately for books and for reading lists).'),
    info?.docker && !info?.opener
      ? h('div', { class: 'callout warn' }, "Shelf is in Docker and the desktop helper isn't running. Run ", h('code', null, './shelf.sh start'), ' on your computer to start it.')
      : null,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onClick: () => openReadersManager() }, 'Manage programs…')),
  );

  // docsessions: an external app, on or off like any other.
  const apps = (() => {
    const box = h('section', { class: 'set-group' }, h('h3', null, 'docsessions (PDF viewer sessions)'));
    const status = h('div', { class: 'muted small' });
    const draw = async () => {
      const inf = store.info;
      if (!inf?.sessionsConfigured) {
        box.replaceChildren(
          h('h3', null, 'docsessions (PDF viewer sessions)'),
          h('div', { class: 'muted small' }, 'Not set up. Tell Shelf how to run it with the "sessions" key of the shelf file, the --sessions option or SHELF_SESSIONS, then restart Shelf.'),
        );
        return;
      }
      const on = !!inf.sessions;
      const cb = h('input', { type: 'checkbox', checked: on, id: 'sessions-on' });
      cb.addEventListener('change', async () => {
        cb.disabled = true;
        try {
          await api.patch('/settings', { sessionsEnabled: cb.checked });
          settings.sessionsEnabled = cb.checked;
          await refreshInfo();
          if (cb.checked) await refreshSessions();
          else { store.sessions = null; store.sessionsError = ''; }
          if (!cb.checked && /^#\/session\//.test(location.hash)) location.hash = '#/files';
        } catch (e) { toast(e.message, 'error'); }
        draw();
      });
      box.replaceChildren(
        h('h3', null, 'docsessions (PDF viewer sessions)'),
        h('div', { class: 'set-row' }, h('label', { for: 'sessions-on' }, 'Use docsessions with Shelf'), cb),
        h('div', { class: 'muted small' }, 'Command: ', h('code', null, inf.sessionsCommand)),
        status,
      );
      if (!on) { status.textContent = 'Off: the Sessions sidebar section, “Add to session” and “Open in a viewer” are hidden. Linked lists keep their link and wake up when you turn it back on. Session files are never touched either way.'; return; }
      status.textContent = 'Checking…';
      try {
        const d = await api.get('/sessions');
        const vs = (d.viewers ?? []).filter((v) => v.installed).map((v) => v.display_name || v.id);
        status.textContent = `Working: ${d.sessions.length} session${d.sessions.length === 1 ? '' : 's'}; viewers installed: ${vs.join(', ') || 'none'}.`;
      } catch (e) { status.textContent = `Not working: ${e.message}`; }
    };
    draw();
    return box;
  })();

  const trash = h(
    'section',
    { class: 'set-group' },
    h('h3', null, 'Trash'),
    h('div', { class: 'muted small' }, 'Deleting in Shelf only moves books and folders into a “.shelf-trash” folder inside your library. They can be put back here, where they were; Shelf never empties it for you.'),
    h('div', { class: 'btn-row' }, trashBtn),
  );

  const backup = h(
    'section',
    { class: 'set-group' },
    h('h3', null, 'Storage & backup'),
    storageEl,
    h('div', { class: 'muted small' }, 'Tags, reading lists, programs and reading progress live in this database (highlights and notes on PDFs live inside the PDFs themselves; those on EPUBs are here). Rescanning also deletes cached covers of books that no longer exist.'),
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn', href: '/api/backup', download: '' }, 'Download backup'),
      h('button', { class: 'btn', title: 'A readable JSON file: tags, reading lists, progress, programs, display settings and the book index', onClick: exportData }, 'Export data (JSON)'),
    ),
    h('div', { class: 'muted small' }, 'The backup is the whole database, for restoring this exact setup. The export is a readable JSON file of your tags, reading lists (in order), progress, programs, display settings and the book index. Books are identified by path and content fingerprint. PDF highlights, notes and drawings are not in it: they are inside the PDFs. EPUB highlights and notes are.'),
  );

  // Shelf run without Docker: a way to end it without going back to the terminal it was started in. (Docker has ./shelf.sh stop.)
  const stopBtn = info?.canStop && info?.canWrite !== false
    ? h('button', { class: 'btn', type: 'button', title: 'Shut this Shelf down. Start it again the way you started it.', onClick: async () => {
        if (!(await confirmDialog('Stop Shelf? It stops serving every browser until you start it again from the computer it runs on.', { okLabel: 'Stop Shelf', danger: true }))) return;
        try {
          const r = await fetch('/api/stop', { method: 'POST', headers: { 'X-Shelf': 'stop' } });
          if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) || {}).error || r.statusText);
        } catch (e) {
          toast(`Couldn't stop it: ${e.message}`, 'error');
          return;
        }
        document.title = 'Shelf stopped';
        document.body.replaceChildren(h('div', { style: { padding: '15vh 24px', textAlign: 'center', font: '16px/1.6 system-ui, sans-serif' } }, h('h2', null, 'Shelf has stopped'), h('p', { class: 'muted' }, 'Nothing is being served any more. Start it again from the computer it runs on, then reload this page.')));
      } }, 'Stop Shelf')
    : null;
  const maintenance = h(
    'section',
    { class: 'set-group' },
    h('h3', null, 'Maintenance'),
    h('div', { class: 'muted small' }, 'Folder: ', h('code', null, info?.libraryDir ?? '…')),
    warn,
    h('div', { class: 'btn-row' }, rescanBtn, rebuildBtn, coversBtn, purgeBtn),
    identityHelp(),
    h('div', { class: 'muted small' }, 'Display settings are saved with this shelf, so every browser you open it from uses the same ones.'),
    h('div', { class: 'btn-row' }, resetBtn),
    info?.auth
      ? h('form', { method: 'post', action: '/logout', class: 'btn-row' }, h('button', { class: 'btn', type: 'submit', title: 'Forget the pass key in this browser' }, 'Lock Shelf (sign out)'))
      : null,
    stopBtn ? h('div', { class: 'btn-row' }, stopBtn) : null,
  );

  // ---- the dialog: pages on the left (and a search), the chosen page on the right
  const items = new Map(SCHEMA.flatMap((g) => g.items).filter((it) => !it.hidden).map((it) => [it.key, it]));
  const placed = new Set(TABS.flatMap((t) => (t.parts ?? []).flatMap((p) => p[1])));
  const look = TABS.find((t) => t.id === 'look');
  // the programs page acts on the computer Shelf runs on, so another device doesn't get it
  const tabs = TABS.filter((t) => (!only || only.includes(t.id)) && !(t.id === 'programs' && info?.canWrite === false));
  let cur = tabs.some((t) => t.id === lastTab) ? lastTab : tabs[0].id;
  for (const k of items.keys()) if (!placed.has(k)) look.parts.push(['More', [k]]);
  const same = (it) => String(settings[it.key]) === String(it.default);

  const rows = new Map(); // key -> { el, refresh, it }
  for (const [key, it] of items) {
    const mark = h('button', { class: 'set-reset', type: 'button', title: 'Back to the default', 'aria-label': `Reset “${it.label}” to its default` }, '↺');
    const slot = h('div', { class: 'set-ctl' }, control(it));
    const el = h('div', { class: 'set-row' + (it.stacked ? ' stacked' : '') }, h('div', { class: 'set-lab' }, h('label', null, it.label, it.hint ? h('small', { class: 'muted set-hint' }, it.hint) : null), mark), slot);
    const refresh = () => {
      mark.style.visibility = same(it) ? 'hidden' : 'visible';
      const off = DEPENDS[key] && !settings[DEPENDS[key]];
      el.classList.toggle('off', !!off);
      slot.inert = !!off;
    };
    mark.onclick = () => { setSetting(key, it.default); slot.replaceChildren(control(it)); refreshAll(); };
    rows.set(key, { el, refresh, it });
  }
  const blocks = { programs, apps, trash, backup, maintenance };

  const pane = h('div', { class: 'set-pane' });
  const find = h('input', { type: 'search', class: 'set-find', placeholder: 'Search settings', 'aria-label': 'Search settings' });
  const tabBtns = new Map();
  const side = h('nav', { class: 'set-side', 'aria-label': 'Settings pages' }, find);
  for (const t of tabs) {
    const b = h('button', { class: 'set-tab', type: 'button', onClick: () => showTab(t.id) }, t.name);
    tabBtns.set(t.id, b);
    side.append(b);
  }
  let resetTab = null;
  function refreshAll() {
    for (const r of rows.values()) r.refresh();
    const t = tabs.find((x) => x.id === cur);
    if (resetTab && t?.parts) resetTab.style.visibility = t.parts.some((p) => p[1].some((k) => !same(items.get(k)))) ? 'visible' : 'hidden';
  }
  function showTab(id) {
    find.value = '';
    const t = tabs.find((x) => x.id === id) ?? tabs[0];
    cur = t.id;
    if (!only) lastTab = t.id;
    for (const [k, b] of tabBtns) b.setAttribute('aria-selected', String(k === t.id));
    resetTab = null;
    const head = h('div', { class: 'set-head' }, h('h3', { class: 'set-title' }, t.name));
    if (t.parts) {
      resetTab = h('button', { class: 'btn small', type: 'button', style: { visibility: 'hidden' }, title: 'Put every option on this page back to its default', onClick: () => {
        for (const p of t.parts) for (const k of p[1]) { const r = rows.get(k); setSetting(k, r.it.default); r.el.querySelector('.set-ctl').replaceChildren(control(r.it)); }
        refreshAll();
      } }, 'Reset this page');
      head.append(resetTab);
    }
    pane.replaceChildren(
      head,
      ...(t.parts ?? []).flatMap(([sub, keys, note]) => [
        sub ? h('h4', { class: 'set-sub' }, sub) : null,
        note ? h('div', { class: 'muted small set-note' }, note) : null,
        ...keys.map((k) => rows.get(k).el),
      ]).filter(Boolean),
      ...(t.blocks ?? []).map((b) => blocks[b]),
    );
    pane.scrollTop = 0;
    refreshAll();
  }
  function showFound(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    for (const b of tabBtns.values()) b.setAttribute('aria-selected', 'false');
    resetTab = null;
    const out = [h('div', { class: 'set-head' }, h('h3', { class: 'set-title' }, 'Search results'))];
    let n = 0;
    for (const t of tabs) {
      for (const [sub, keys] of t.parts ?? []) {
        for (const k of keys) {
          const r = rows.get(k);
          const hay = `${r.it.label} ${k} ${t.name} ${sub}`.toLowerCase();
          if (!words.every((w) => hay.includes(w))) continue;
          out.push(h('div', { class: 'set-where muted small' }, [t.name, sub].filter(Boolean).join(' · ')), r.el);
          n++;
        }
      }
      if (t.blocks && words.every((w) => `${t.name} ${t.words}`.toLowerCase().includes(w))) {
        out.push(h('div', { class: 'set-where muted small' }, t.name), h('button', { class: 'btn', type: 'button', onClick: () => showTab(t.id) }, `Open “${t.name}”`));
        n++;
      }
    }
    if (!n) out.push(h('div', { class: 'muted', style: { marginTop: '14px' } }, 'Nothing matches that. Try a shorter word, such as “speed”, “font” or “trash”.'));
    pane.replaceChildren(...out);
    pane.scrollTop = 0;
    refreshAll();
  }
  find.addEventListener('input', () => (find.value.trim() ? showFound(find.value) : showTab(cur)));
  // any change to an option (a control, its reset mark, the sidebar-order arrows) updates the marks and the options that depend on it
  for (const ev of ['change', 'input', 'click']) pane.addEventListener(ev, () => setTimeout(refreshAll, 0));

  const m = modal({ title: opts?.title ?? 'Display & settings', body: [h('div', { class: 'set-wrap' }, side, pane)], wide: true });
  m.el.classList.add('settings-dlg');
  showTab(cur);
}
