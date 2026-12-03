import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkShelf, ignoreRules, printReport, readShelfFile, ShelfFileError, splitCommand, type ShelfSpec } from './shelffile.js';

export type Format = 'pdf' | 'epub' | 'cbz';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..');

// A shelf file (SHELF_FILE=...) is authoritative for library, data, port and read-only. It is checked
// before anything is created, so a missing/locked drive or the wrong data folder stops Shelf cold.
let spec: ShelfSpec | undefined;
if (process.env.SHELF_FILE) {
  try {
    spec = readShelfFile(process.env.SHELF_FILE);
  } catch (e) {
    console.error(`Shelf: ${(e as Error).message}`);
    process.exit(1);
  }
  const report = checkShelf(spec);
  printReport(report, console.error);
  if (report.errors.length) {
    console.error('Shelf: not starting. Nothing was created or changed.');
    process.exit(1);
  }
}
export const SHELF_NAME = spec?.name ?? process.env.SHELF_NAME ?? '';
export const LIBRARY_DIR = spec?.library ?? path.resolve(process.env.LIBRARY_DIR ?? path.join(ROOT, 'library'));
export const DATA_DIR = spec?.data ?? path.resolve(process.env.DATA_DIR ?? path.join(ROOT, 'data'));
/** Folders the scan skips (shelf file "ignore", or SHELF_IGNORE with entries separated by ":"). */
export const IGNORE: string[] = (() => {
  if (spec) return spec.ignore;
  try {
    return ignoreRules(LIBRARY_DIR, (process.env.SHELF_IGNORE ?? '').split(':'));
  } catch (e) {
    console.error(`Shelf: ${e instanceof ShelfFileError ? e.message : e}`);
    process.exit(1);
  }
})();
/** The docsessions command; empty = the Sessions feature is off (shelf file "sessions", or SHELF_SESSIONS). */
export const SESSIONS_CMD: string[] = spec ? spec.sessions : splitCommand(process.env.SHELF_SESSIONS ?? '');
export const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
/** Where each page of an EPUB starts, as laid out for the flip-through viewer (see epubpages.ts). Small JSON files; they can be deleted at any time. */
export const EPUB_PAGES_DIR = path.join(DATA_DIR, 'epubpages');
/** Scratch space. Everything Shelf writes outside the library goes under DATA_DIR, never the system /tmp. */
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const PDFJS_DIR = path.join(ROOT, 'node_modules', 'pdfjs-dist');

// Inside a container we can't launch programs on the user's desktop ("Open with ...").
export const IN_DOCKER =
  process.env.SHELF_DOCKER === '1' ? true : process.env.SHELF_DOCKER === '0' ? false : fs.existsSync('/.dockerenv');

// Docker only: the host-side helper (tools/shelf-opener.py) that starts programs on your desktop, and
// where your library really lives on the host (the server only sees it as /library).
export const OPENER_SOCKET = process.env.SHELF_OPENER_SOCKET ?? '';
export const HOST_LIBRARY = process.env.SHELF_HOST_LIBRARY ?? '';

// The only thing Shelf ever writes into your library is highlights/notes inside PDFs you annotate.
// SHELF_READONLY=1 turns even that off: books are then strictly read-only (annotations still display).
export const READONLY = spec ? spec.readonly : process.env.SHELF_READONLY === '1';

/**
 * Other devices (a phone on your network) may change files (rename, move, trash) and act on this computer (open programs,
 * stop Shelf) only when this is on. Everything else (tags, lists, progress, annotations, settings) is open to them.
 * Shelf file "remoteWrite"; SHELF_REMOTE_WRITE=1 or 0 overrides it for one run.
 */
export const REMOTE_WRITE = process.env.SHELF_REMOTE_WRITE === '1' ? true : process.env.SHELF_REMOTE_WRITE === '0' ? false : !!spec?.remoteWrite;

// Localhost only unless told otherwise. If you open it to your network (HOST=0.0.0.0), set a pass key.
export const PORT = spec?.port ?? Number(process.env.PORT ?? 4321);
export const HOST = process.env.SHELF_HOST_OVERRIDE?.trim() || (spec?.host ?? process.env.HOST ?? '127.0.0.1');
/** Optional pass key. Empty = no login. From the shelf file ("passkey") or SHELF_PASSKEY. Never logged or exported. */
export const PASSKEY = spec?.passkey ?? process.env.SHELF_PASSKEY ?? '';

export const EXT_FORMAT: Record<string, Format> = {
  '.pdf': 'pdf',
  '.epub': 'epub',
  '.cbz': 'cbz',
  '.zip': 'cbz', // only indexed if it actually contains images
};

export const IMAGE_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

fs.mkdirSync(THUMB_DIR, { recursive: true });
fs.mkdirSync(EPUB_PAGES_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });
for (const f of fs.readdirSync(TMP_DIR)) fs.rmSync(path.join(TMP_DIR, f), { recursive: true, force: true }); // leftovers of a killed run
