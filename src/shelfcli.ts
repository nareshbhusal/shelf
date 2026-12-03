// Small command line for shelf files, used by shelf.sh:
//   tsx src/shelfcli.ts check FILE
//   tsx src/shelfcli.ts stop|status (FILE | --data DIR)
//   tsx src/shelfcli.ts init FILE --library DIR [--data DIR] [--port N] [--name TEXT] [--host ADDR] [--passkey KEY] [--readonly] [--remote-write] [--require-mount DIR]...
import fs from 'node:fs';
import path from 'node:path';
import { alive, clearRun, readRun, runPath } from './runfile.js';
import { checkShelf, portBusy, printReport, readShelfFile, resolveIn, ShelfFileError } from './shelffile.js';

const [, , cmd, ...args] = process.argv;

async function check(file: string): Promise<number> {
  const spec = readShelfFile(file);
  console.log(`Shelf file ${spec.file}${spec.name ? ` (${spec.name})` : ''}`);
  const r = checkShelf(spec);
  if (spec.port && (await portBusy(spec.port))) r.errors.push(`port ${spec.port} is already in use (another instance running?).`);
  printReport(r);
  console.log(r.errors.length ? 'Not OK: fix the lines marked ERR.' : r.warnings.length ? 'OK, with warnings.' : 'All good.');
  return r.errors.length ? 1 : 0;
}

/**
 * What gets written for a path the user typed. A full path (or ~/...) is written exactly as given: they
 * said where it is, so Shelf doesn't second-guess it. A relative path is resolved from where the command
 * ran and, when it lands inside the shelf file's folder, is written relative to that folder, so the
 * folder stays movable.
 */
function tidy(dir: string, given: string): string {
  if (path.isAbsolute(given) || given === '~' || given.startsWith('~/')) return given;
  const p = path.resolve(process.cwd(), given);
  const rel = path.relative(dir, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p;
}

async function init(file: string, rest: string[]): Promise<number> {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  if (fs.existsSync(abs)) throw new ShelfFileError(`${abs} already exists; not overwriting it.`);
  if (!fs.existsSync(dir)) throw new ShelfFileError(`${dir} doesn't exist (is the drive mounted?). Shelf won't create it.`);
  const o: Record<string, unknown> = {};
  const mounts: string[] = [];
  const ignore: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i];
    const v = () => {
      if (i + 1 >= rest.length) throw new ShelfFileError(`${k} needs a value`);
      return rest[++i];
    };
    if (k === '--library') o.library = tidy(dir, v());
    else if (k === '--data') o.data = tidy(dir, v());
    else if (k === '--port') o.port = Number(v());
    else if (k === '--name') o.name = v();
    else if (k === '--host') o.host = v();
    else if (k === '--passkey') o.passkey = v();
    else if (k === '--readonly') o.readonly = true;
    else if (k === '--remote-write') o.remoteWrite = true;
    else if (k === '--ignore') ignore.push(v());
    else if (k === '--sessions') o.sessions = v();
    else if (k === '--require-mount') mounts.push(resolveIn(process.cwd(), v()));
    else throw new ShelfFileError(`unknown option ${k}`);
  }
  if (!o.library) throw new ShelfFileError('--library DIR is required');
  o.data ??= 'shelf-data';
  if (mounts.length) o.requireMount = mounts;
  if (ignore.length) o.ignore = ignore;
  const ordered = Object.fromEntries(['name', 'library', 'data', 'port', 'host', 'passkey', 'readonly', 'remoteWrite', 'requireMount', 'ignore', 'sessions'].filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  fs.writeFileSync(abs, JSON.stringify(ordered, null, 2) + '\n', { flag: 'wx' });
  console.log(`Wrote ${abs}:\n${fs.readFileSync(abs, 'utf8')}`);
  return check(abs);
}

/** Where the data folder is: a shelf file, or --data DIR. */
function dataOf(rest: string[]): string {
  if (rest[0] === '--data' && rest[1]) return path.resolve(rest[1]);
  if (rest[0] && fs.existsSync(rest[0]) && fs.statSync(rest[0]).isFile()) return readShelfFile(path.resolve(rest[0])).data;
  throw new ShelfFileError('which one? Give the shelf file, or --data DIR');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Where to knock: the address it listens on, or this computer when that is "everywhere" (0.0.0.0, ::) or unknown. */
const reach = (host?: string) => (!host || host === '0.0.0.0' || host === '::' || host === '[::]' ? '127.0.0.1' : host.includes(':') && !host.startsWith('[') ? `[${host}]` : host);

/** 0 = stopped (or wasn't running), 1 = couldn't. Only ever talks to 127.0.0.1 with the token from the data folder. */
async function stop(dataDir: string): Promise<number> {
  const run = readRun(dataDir);
  if (!run) {
    console.log('Not running (no marker in the data folder).');
    return 0;
  }
  if (!alive(run.pid)) {
    clearRun(dataDir);
    fs.rmSync(runPath(dataDir), { force: true });
    console.log('Not running (it had been killed; removed its leftover marker).');
    return 0;
  }
  try {
    const r = await fetch(`http://${reach(run.host)}:${run.port}/api/stop`, { method: 'POST', headers: { 'x-shelf-token': run.token }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) {
      console.error(`Shelf answered ${r.status}: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'refused'}`);
      return 1;
    }
  } catch (e) {
    console.error(`Couldn't reach Shelf on port ${run.port} (${(e as Error).message}). Process ${run.pid} is alive; if it is stuck: kill ${run.pid}`);
    return 1;
  }
  for (let i = 0; i < 100; i++) {
    if (!alive(run.pid)) {
      console.log(`Stopped${run.name ? ` '${run.name}'` : ''} (port ${run.port}).`);
      return 0;
    }
    await sleep(100);
  }
  console.error(`Asked Shelf to stop, but process ${run.pid} is still there after 10 seconds.`);
  return 1;
}

async function status(dataDir: string): Promise<number> {
  const run = readRun(dataDir);
  if (!run || !alive(run.pid)) {
    console.log('Not running.');
    return 1;
  }
  const up = Math.round((Date.now() - run.started) / 60000);
  console.log(`Running${run.name ? ` '${run.name}'` : ''}: http://localhost:${run.port}  (process ${run.pid}, up ${up} min)`);
  return 0;
}

try {
  if (cmd === 'check' && args[0]) process.exit(await check(args[0]));
  if (cmd === 'stop') process.exit(await stop(dataOf(args)));
  if (cmd === 'status') process.exit(await status(dataOf(args)));
  if (cmd === 'init' && args[0]) process.exit(await init(args[0], args.slice(1)));
  console.error('usage: shelfcli check FILE | stop (FILE|--data DIR) | status (FILE|--data DIR) | init FILE --library DIR [--data DIR] [--port N] [--name TEXT] [--host ADDR] [--passkey KEY] [--readonly] [--remote-write] [--require-mount DIR]');
  process.exit(2);
} catch (e) {
  console.error(`Error: ${(e as Error).message}`);
  process.exit(1);
}
