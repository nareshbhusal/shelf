import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, LIBRARY_DIR } from './config.js';
import { db, type BookRow } from './db.js';
import { nameProblem } from './rename.js';
import { ignored } from './scanner.js';

// Moving things to another folder of the library: the second thing Shelf does to your library besides renaming.
//   - books, comics made of loose images (a folder that is one book) and whole folders, into a folder that
//     already exists in the library (or one you made there with "New folder");
//   - the name stays as it is, so a manga series keeps its layout: its folder goes in one piece;
//   - never overwrites, never copies, never erases: a name that is taken is skipped and said so; a folder on
//     another drive is refused (a move there would be a copy followed by an erase);
//   - a book keeps its id, so tags, lists, reading progress and covers carry over.

export class MoveError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const key = (p: string) => p.normalize('NFC').toLowerCase();
const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

/** A folder path as sent by the page, made safe: library-relative, forward slashes, no `..`, nothing hidden. */
export function cleanDir(v: unknown): string {
  const s = String(v ?? '').normalize('NFC').replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (!s) return '';
  const parts = s.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) throw new MoveError(400, 'That folder is not usable.');
  return parts.join('/');
}

const absOf = (rel: string) => path.resolve(LIBRARY_DIR, rel);
const inside = (abs: string) => abs === LIBRARY_DIR || abs.startsWith(LIBRARY_DIR + path.sep);
const parentOf = (rel: string) => (path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel));

async function mustBeDir(rel: string): Promise<string> {
  const abs = absOf(rel);
  if (!inside(abs) || abs === DATA_DIR || abs.startsWith(DATA_DIR + path.sep)) throw new MoveError(400, 'That folder is not part of the library.');
  const st = await fs.stat(abs).catch(() => null);
  if (!st?.isDirectory()) throw new MoveError(404, 'That folder does not exist.');
  return abs;
}

/** Folders of the library (including empty ones) that can receive things. A comic made of loose images is a book, not a place. */
export async function listDirs(): Promise<string[]> {
  const comics = new Set((db.prepare('SELECT path FROM books WHERE is_folder = 1').all() as Array<{ path: string }>).map((r) => r.path));
  const out: string[] = [];
  const walk = async (rel: string, depth: number) => {
    if (depth > 14 || out.length > 20000) return;
    let ents;
    try {
      ents = await fs.readdir(absOf(rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (ignored(e.name, absOf(r)) || comics.has(r)) continue;
      out.push(r);
      await walk(r, depth + 1);
    }
  };
  await walk('', 0);
  return out;
}

// The folder list is read from the disk, so it is kept for a few seconds (the sidebar asks for it often) and forgotten
// whenever Shelf itself changes folders.
let dirsMemo: { at: number; dirs: string[] } | null = null;
export const dirsChanged = () => { dirsMemo = null; };
export async function cachedDirs(): Promise<string[]> {
  if (dirsMemo && Date.now() - dirsMemo.at < 4000) return dirsMemo.dirs;
  const dirs = await listDirs();
  dirsMemo = { at: Date.now(), dirs };
  return dirs;
}

/** A new, empty folder inside an existing one. */
export async function makeDir(parent: string, name: string): Promise<string> {
  const par = cleanDir(parent);
  await mustBeDir(par);
  const problem = nameProblem(name, '') ?? (name.startsWith('.') ? 'A name starting with a dot would hide the folder from the library.' : null);
  if (problem) throw new MoveError(400, problem);
  const rel = par ? `${par}/${name}` : name;
  if (await exists(absOf(rel))) throw new MoveError(409, 'There is already something with that name.');
  try {
    await fs.mkdir(absOf(rel));
    dirsChanged();
  } catch (e) {
    throw new MoveError(500, `Could not create the folder: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  }
  return rel;
}

export interface MoveResult {
  kind: 'book' | 'folder';
  id?: number;
  from: string;
  to: string;
  status: 'moved' | 'unchanged' | 'skipped' | 'failed';
  reason?: string;
  books?: number; // for a folder: how many books were in it
}

/**
 * Moves books (by id) and folders (by library path) into `destRel`. One result per item, in the order given
 * (folders first, so a book inside a folder that is also being moved is not an error).
 */
export async function moveItems(ids: number[], dirs: string[], destRel: string, dry = false): Promise<MoveResult[]> {
  const dest = cleanDir(destRel);
  const destAbs = await mustBeDir(dest);
  if (!dry) {
    try {
      await fs.access(destAbs, fs.constants.W_OK);
    } catch {
      throw new MoveError(403, "The destination folder isn't writable.");
    }
  }
  const indexed = new Set((db.prepare('SELECT path FROM books WHERE missing = 0').all() as Array<{ path: string }>).map((r) => key(r.path)));
  const claimed = new Set<string>(); // names taken by earlier items of this batch
  const results: MoveResult[] = [];
  const getBook = db.prepare('SELECT * FROM books WHERE id = ?');
  const rowsUnder = db.prepare(`SELECT id, path FROM books WHERE path = ? OR substr(path, 1, ?) = ?`);
  const upd = db.prepare('UPDATE books SET path = ?, dir = ? WHERE id = ?');
  const dropGhosts = db.prepare(`DELETE FROM books WHERE missing = 1 AND (path = ? OR substr(path, 1, ?) = ?)`);
  const countUnder = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE missing = 0 AND (path = ? OR substr(path, 1, ?) = ?)`);

  /** The common part: one file or folder `from` goes into the destination under its own name. */
  const move = async (res: MoveResult, from: string, name: string): Promise<void> => {
    res.from = from;
    res.to = dest ? `${dest}/${name}` : name;
    if (parentOf(from) === dest) { res.status = 'unchanged'; return; }
    if (res.kind === 'folder' && (dest === from || dest.startsWith(from + '/'))) { res.reason = "A folder can't be moved into itself."; return; }
    if (indexed.has(key(res.to)) || claimed.has(key(res.to)) || (await exists(absOf(res.to)))) { res.reason = `Something called “${name}” is already there.`; return; }
    if (dry) { res.status = 'moved'; claimed.add(key(res.to)); return; }
    try {
      await fs.access(path.dirname(absOf(from)), fs.constants.W_OK);
      await fs.rename(absOf(from), absOf(res.to));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      res.status = 'failed';
      res.reason = code === 'EXDEV' ? "That folder is on another drive. Shelf doesn't copy files, so it can't move this there." : code === 'ENOENT' ? 'It is no longer on disk; try rescanning.' : code === 'EACCES' || code === 'EPERM' ? 'Not allowed to move this.' : `${code ?? ''} ${(e as Error).message}`.trim();
      return;
    }
    claimed.add(key(res.to));
    res.status = 'moved';
    dirsChanged();
    // On disk it is done; now the index. If this fails the next scan matches the file by its fingerprint.
    try {
      db.transaction(() => {
        const rows = rowsUnder.all(from, from.length + 1, from + '/') as Array<{ id: number; path: string }>;
        dropGhosts.run(res.to, res.to.length + 1, res.to + '/'); // rows of files that were already gone and sit at the new names
        for (const r of rows) {
          const np = res.to + r.path.slice(from.length);
          upd.run(np, parentOf(np), r.id);
        }
      })();
    } catch {
      /* see above */
    }
  };

  // Books that travel inside a folder of this same batch, worked out before anything moves (afterwards their paths have changed)
  const travelling = new Set<number>();
  for (const raw of dirs) {
    let d: string;
    try { d = cleanDir(raw); } catch { continue; }
    if (!d) continue;
    for (const r of rowsUnder.all(d, d.length + 1, d + '/') as Array<{ id: number }>) travelling.add(r.id);
  }
  const seenDirs = new Set<string>();
  for (const raw of dirs) {
    const res: MoveResult = { kind: 'folder', from: '', to: '', status: 'skipped' };
    results.push(res);
    let from: string;
    try {
      from = cleanDir(raw);
      if (!from) throw new MoveError(400, 'The library itself can not be moved.');
      const abs = absOf(from);
      if (!inside(abs) || abs === DATA_DIR || abs.startsWith(DATA_DIR + path.sep)) throw new MoveError(400, 'That folder is not part of the library.');
      const st = await fs.lstat(abs).catch(() => null);
      if (!st?.isDirectory()) throw new MoveError(404, 'That folder is no longer there.');
    } catch (e) {
      res.from = String(raw ?? '');
      res.status = 'failed';
      res.reason = (e as Error).message;
      continue;
    }
    res.from = from;
    if (seenDirs.has(from)) { res.reason = 'Listed twice.'; continue; }
    seenDirs.add(from);
    res.books = (countUnder.get(from, from.length + 1, from + '/') as { n: number }).n;
    await move(res, from, path.posix.basename(from));
  }

  const seen = new Set<number>();
  for (const id of ids) {
    const row = getBook.get(id) as BookRow | undefined;
    const res: MoveResult = { kind: 'book', id, from: row?.path ?? '', to: '', status: 'skipped' };
    results.push(res);
    if (!row) { res.status = 'failed'; res.reason = 'This book is no longer in the library.'; continue; }
    if (seen.has(id)) { res.reason = 'Listed twice.'; continue; }
    seen.add(id);
    if (row.missing) { res.status = 'failed'; res.reason = 'The file is missing from the library right now.'; continue; }
    // A book whose folder is also being moved goes with it
    if (travelling.has(id)) { res.status = 'unchanged'; res.reason = 'Moves along with its folder.'; res.to = res.from; continue; }
    await move(res, row.path, row.filename);
  }
  return results;
}
