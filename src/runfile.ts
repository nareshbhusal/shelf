import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// A running instance leaves one small marker in its own data folder (never anywhere else): who it is,
// where it listens, and a random token. Whoever can read the data folder can therefore stop it
// (`./shelf.sh stop`), and nobody else can. It is removed again when Shelf exits.
export const RUN_NAME = 'shelf.run';
export interface RunInfo {
  pid: number;
  port: number;
  host: string;
  token: string;
  started: number;
  name: string;
}

export const runPath = (dataDir: string) => path.join(dataDir, RUN_NAME);

export function readRun(dataDir: string): RunInfo | null {
  try {
    const j = JSON.parse(fs.readFileSync(runPath(dataDir), 'utf8')) as Partial<RunInfo>;
    if (typeof j.pid === 'number' && typeof j.port === 'number' && typeof j.token === 'string') return j as RunInfo;
  } catch {
    /* none, or unreadable */
  }
  return null;
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Writes the marker for this process. Returns its token, and the pid of another live instance on the same data folder, if the old marker names one. */
export function writeRun(dataDir: string, info: Omit<RunInfo, 'token' | 'started' | 'pid'>): { token: string; other: number | null } {
  const old = readRun(dataDir);
  const other = old && old.pid !== process.pid && alive(old.pid) ? old.pid : null;
  const token = crypto.randomBytes(24).toString('hex');
  const body: RunInfo = { ...info, pid: process.pid, token, started: Date.now() };
  fs.writeFileSync(runPath(dataDir), JSON.stringify(body) + '\n', { mode: 0o600 });
  return { token, other };
}

export function clearRun(dataDir: string): void {
  const cur = readRun(dataDir);
  if (cur && cur.pid === process.pid) fs.rmSync(runPath(dataDir), { force: true });
}

export function tokenOk(dataDir: string, given: string): boolean {
  const cur = readRun(dataDir);
  if (!cur || !given) return false;
  const a = crypto.createHash('sha256').update(cur.token).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}
