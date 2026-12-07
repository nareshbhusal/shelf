import fs from 'node:fs';
import type { Request } from 'express';
import { IN_DOCKER, REMOTE_WRITE } from './config.js';

// Who may change files. Reading, tags, lists, progress, bookmarks, highlights/notes/drawings and the display
// settings are open to every device that can sign in. What touches the files themselves (rename, move, trash,
// restore) or acts on the computer Shelf runs on (opening programs, docsessions, stopping Shelf) is for that
// computer only, unless "remoteWrite" is switched on (shelf file) or SHELF_REMOTE_WRITE=1 / --remote-write.

/** This computer: the connection comes from the loopback address, with no proxy in between saying otherwise. */
const loopback = (a: string) => /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(a);

// Inside Docker, the computer running the container reaches the published port through the bridge's
// gateway address; read it once from the container's routing table.
const gateway = (() => {
  if (!IN_DOCKER) return '';
  try {
    for (const line of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f[1] === '00000000' && f[2]) return f[2].match(/../g)!.reverse().map((h) => parseInt(h, 16)).join('.');
    }
  } catch {
    /* no routing table: no gateway */
  }
  return '';
})();

export function isLocal(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const a = req.socket.remoteAddress ?? '';
  return loopback(a) || (gateway !== '' && (a === gateway || a === `::ffff:${gateway}`));
}

/** May this request change files / act on the host computer? */
export const mayWrite = (req: Request): boolean => REMOTE_WRITE || isLocal(req);

// The calls that need it. Matched on method + path (what's after /api).
const GATED: Array<[RegExp, string]> = [
  [/^\/rename(-folder)?$/, 'POST'],
  [/^\/trash(\/restore)?$/, 'POST'],
  [/^\/(move|new-folder|reveal)$/, 'POST'], // moving files, making a folder, showing a file in the file manager
  [/^\/readers(\/.*)?$/, 'POST|PATCH|DELETE'], // programs, and opening a book in one
  [/^\/sessions(\/.*)?$/, 'POST'],
  [/^\/lists\/\d+\/session$/, 'POST'],
];
export const needsWrite = (method: string, apiPath: string): boolean => GATED.some(([re, m]) => re.test(apiPath) && m.split('|').includes(method));
