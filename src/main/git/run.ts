import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { explainRemote } from './problems';
import type { ActivityEntry } from '../../shared/types';

interface GitProblem { code?: string; exitCode?: number | null; stdout?: string; stderr?: string }
export interface GitOutput { stdout: string; stderr: string; exitCode: number | null }
export interface GitOptions { input?: string; okCodes?: (number | null)[]; quiet?: boolean; env?: Record<string, string>; timeout?: number; /** Keeps every byte of the output, one per character. */ binary?: boolean; /** Called with what git says about its progress. */ onProgress?: (text: string) => void; /** What `stop` finds it by, when that isn't the folder. */ stopKey?: string; /** Lets `stop` end this one too. Gives the lock file it may leave behind then, which is removed. */ lock?: string }

class GitError extends Error {
  readonly code: string;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  constructor(message: string, { code = 'GIT', exitCode = null, stdout = '', stderr = '' }: GitProblem = {}) {
    super(message);
    this.name = 'GitError';
    this.code = code;
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}
/** A function declaration, so TypeScript knows that nothing after a call to it runs. */
function fail(code: string, message: string): never { throw new GitError(message, { code }); }
/** Errors from git carry its output. Anything else has none. */
const outputOf = (e: unknown) => (e instanceof GitError ? e : { stdout: '', stderr: '' });
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Listener = (entry: ActivityEntry) => void;
const listeners = new Set<Listener>();
const onActivity = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };
const hideSecrets = (text: string) => text.replace(/(\w+:\/\/)[^\s/@]+@/g, '$1***@');
const quote = (arg: string) => (/^[\w./:@=^{}~+,-]+$/.test(arg) ? arg : JSON.stringify(arg));

const childEnv = () => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Inherited values such as GIT_DIR would point every command at the wrong repo.
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR']) delete env[key];
  return { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' };
};

/** Commands that wait for a remote. Stopping them halfway leaves the repo as it was. Others can only be stopped when they name their `lock`. */
const NETWORK = new Set(['clone', 'fetch', 'push', 'submodule']);
/** `over` says why it was ended before it was done. */
interface Running { key: string; child: ChildProcess; over?: 'STOPPED' | 'TIMEOUT'; ended?: () => void }
const running = new Set<Running>();
/** Git starts others, such as the one that downloads, and they would go on without it. So the whole family has to end. */
const endFamily = (child: ChildProcess) => {
  if (!child.pid) return;
  if (process.platform === 'win32') { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill()); return; }
  // A minus means the group that `detached` made.
  try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
};
const end = (r: Running, why: Running['over']) => {
  r.over ??= why;
  endFamily(r.child);
  r.ended?.();
};
/** Ends what can be stopped in this folder. Says whether there was anything. */
const stop = (key: string) => {
  const found = [...running].filter((r) => r.key === key);
  for (const r of found) end(r, 'STOPPED');
  return found.length > 0;
};

const MINUTE = 60_000;
/** How long git may take. A big push, a slow connection or a hook that runs tests needs far more than reading does. */
const limitOf = (command: string, quiet: boolean) => (NETWORK.has(command) && !quiet ? 60 : 5) * MINUTE;
const asTime = (ms: number) => (ms < MINUTE ? `${ms / 1000} seconds` : `${ms / MINUTE} minutes`);

/** Runs git without a shell. `quiet` marks background reads, which stay out of the activity log. */
const git = (cwd: string, args: string[], { input, okCodes = [0], quiet = false, env, timeout = limitOf(args[0], quiet), binary = false, onProgress, stopKey = cwd, lock }: GitOptions = {}) =>
  new Promise<GitOutput>((resolve, reject) => {
    const started = Date.now();
    const stoppable = !!lock || (NETWORK.has(args[0]) && !quiet);
    const child = spawn('git', quiet ? ['--no-optional-locks', ...args] : args,
      { cwd, env: { ...childEnv(), ...env }, windowsHide: true, detached: stoppable && process.platform !== 'win32' });
    const entry: Running = { key: stopKey, child };
    const clock = setTimeout(() => end(entry, 'TIMEOUT'), timeout);
    if (stoppable) running.add(entry);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d: Buffer) => { err.push(d); onProgress?.(d.toString('utf8')); });
    child.stdin.on('error', () => {}); // git may exit before reading all of its input
    child.stdin.end(input ?? '');
    const finish = (exitCode: number | null, spawnError?: NodeJS.ErrnoException) => {
      clearTimeout(clock);
      running.delete(entry);
      const stdout = Buffer.concat(out).toString(binary ? 'latin1' : 'utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      const ok = !spawnError && !entry.over && okCodes.includes(exitCode);
      const message = entry.over === 'STOPPED' ? 'You stopped this.' : entry.over ? `This took longer than ${asTime(timeout)}, so Git Board ended it.` : hideSecrets((spawnError?.message ?? (stderr.trim() || stdout.trim())) || `git ${args[0]} did not finish`);
      if (!quiet) {
        const done = { cwd, command: hideSecrets(['git', ...args].map(quote).join(' ')), ok, ms: Date.now() - started, at: started, message: ok ? '' : message };
        for (const fn of listeners) fn(done);
      }
      if (ok) return resolve({ stdout, stderr, exitCode });
      const known = NETWORK.has(args[0]) && !entry.over && !spawnError ? explainRemote(stderr) : null;
      const code = known ? known.code : entry.over ? entry.over : spawnError?.code === 'ENOENT' ? 'NO_GIT' : /Unable to create '.*\.lock'/.test(stderr) ? 'LOCKED' : 'GIT';
      const text = code === 'LOCKED'
        ? 'Another program is using this repo right now (a lock file is present). Wait for it to finish, then try again.' : known?.message ?? message;
      reject(new GitError(text, { code, exitCode, stdout, stderr }));
    };
    let done = false;
    child.on('error', (e) => { if (!done) { done = true; finish(null, e); } });
    child.on('close', (c) => { if (!done) { done = true; finish(c); } });
    // What a hook started can outlive it and keep the output open, so a command that was ended doesn't wait for that.
    const ended = (c: number | null) => setTimeout(() => {
      if (done) return;
      done = true;
      child.stdout.destroy();
      child.stderr.destroy();
      finish(c);
    }, 300);
    child.on('exit', (c) => { if (entry.over) ended(c); });
    if (lock) entry.ended = () => child.once('exit', () => {
      // Git held this file from the start until it was ended, so one written since then is its own. (Windows gives a file the time of creation of an earlier one with that name.) Beside it goes the index of a commit of some files.
      const folder = path.dirname(lock);
      const partial = (() => { try { return fs.readdirSync(folder).filter((f) => /^next-index-\d+(\.lock)?$/.test(f)).map((f) => path.join(folder, f)); } catch { return []; } })();
      for (const file of [lock, ...partial]) try { if (fs.statSync(file).mtimeMs >= started - 1000) fs.rmSync(file); } catch { /* git cleaned up by itself */ }
    });
  });

const queues = new Map<string, Promise<unknown>>();
/** Runs actions for one repo strictly one after another. */
const enqueue = <T>(key: string, action: () => T | Promise<T>): Promise<T> => {
  const result = (queues.get(key) ?? Promise.resolve()).then(action);
  const tail = result.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return result;
};

export { git, limitOf, stop, enqueue, onActivity, GitError, fail, outputOf, messageOf };
