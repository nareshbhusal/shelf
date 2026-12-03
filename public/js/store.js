import { api } from './api.js';

// Shared, mostly-read-only app data. Views subscribe and re-render when it changes.
export const store = {
  tags: [],
  lists: [],
  readers: [],
  tree: { root: { direct: 0, total: 0 }, dirs: [] },
  info: null,
  scan: null,
  sessions: null, // docsessions: {sessions, monitor, viewers}, once loaded (only when the shelf file sets "sessions")
  sessionsError: '',
};
export const tagById = new Map();
/** "Shelf", or "Shelf (name)" when the shelf file gives this instance a name. */
export const appName = () => (store.info?.name ? `Shelf (${store.info.name})` : 'Shelf');

const subs = new Set();
export const subscribe = (fn) => {
  subs.add(fn);
  return () => subs.delete(fn);
};
const emit = () => subs.forEach((f) => f());

// 'books-changed' tells the library view to refetch its book list.
export const events = new EventTarget();
export const booksChanged = () => events.dispatchEvent(new Event('books-changed'));

export async function refreshMeta() {
  const [tags, lists, tree, readers] = await Promise.all([api.get('/tags'), api.get('/lists'), api.get('/tree'), api.get('/readers')]);
  Object.assign(store, { tags, lists, tree, readers });
  tagById.clear();
  for (const t of tags) tagById.set(t.id, t);
  emit();
}

/** Sessions are read through an external program, so they are fetched when needed, not with every refresh. */
export async function refreshSessions() {
  if (!store.info?.sessions) return;
  try {
    store.sessions = await api.get('/sessions');
    store.sessionsError = '';
  } catch (e) {
    store.sessionsError = e.message;
  }
  emit();
}

/**
 * Keeps the sessions' state (open or not) current without a reload. docsessions is a separate program that
 * runs a command each time, so the pace is modest: every 4 s while a page that shows a session is open
 * (2 s while one is starting), every 15 s otherwise, and not at all while the tab is hidden. Only a real
 * change redraws anything.
 */
export function startSessionPolling(wantFast) {
  let last = Date.now();
  let running = false;
  // A one-second heartbeat decides whether it is time, so moving to a session page speeds the pace up at once.
  const tick = async () => {
    const starting = store.sessions?.sessions?.some((x) => x.state === 'starting');
    const every = starting ? 2000 : wantFast() ? 4000 : 15000;
    if (!running && Date.now() - last >= every && store.info?.sessions && !document.hidden) {
      running = true;
      try {
        const d = await api.get('/sessions');
        const changed = JSON.stringify(d) !== JSON.stringify(store.sessions) || store.sessionsError;
        store.sessions = d;
        store.sessionsError = '';
        if (changed) emit();
      } catch (e) {
        if (e.message !== store.sessionsError) {
          store.sessionsError = e.message;
          emit();
        }
      }
      last = Date.now();
      running = false;
    }
  };
  setInterval(tick, 1000);
}

export async function refreshInfo() {
  store.info = await api.get('/info');
  emit();
}

// ---- scanning: the server scans on boot; we poll its progress and refresh when it finishes.
let timer = null;
let quietScan = false; // an automatic rescan: only disturb the page if something actually changed

export function watchScan() {
  if (timer) return;
  const tick = async () => {
    try {
      store.scan = await api.get('/scan');
    } catch {
      timer = null;
      return;
    }
    emit();
    if (store.scan.running) {
      timer = setTimeout(tick, 500);
    } else {
      timer = null;
      await Promise.all([refreshMeta(), refreshInfo()]);
      const s = store.scan;
      events.dispatchEvent(new CustomEvent('scan-finished', { detail: s }));
      if (!quietScan || s.added || s.moved || s.missing || s.updated) booksChanged();
      quietScan = false;
    }
  };
  tick();
}

export async function runScan({ full = false, quiet = false } = {}) {
  quietScan = quiet;
  store.quiet = quiet; // background rescans don't flash the "Scanning…" pill
  store.scan = await api.post('/scan' + (full ? '?full=1' : ''));
  emit();
  watchScan();
}

/** May this device change files and act on the computer Shelf runs on (rename, move, trash, open programs, stop)? Decided by the server, per device. */
export const canWrite = () => store.info?.canWrite !== false;
