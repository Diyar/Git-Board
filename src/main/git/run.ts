import { spawn, type ChildProcess } from 'node:child_process';
import { explainRemote } from './problems';
import type { ActivityEntry } from '../../shared/types';

interface GitProblem { code?: string; exitCode?: number | null; stdout?: string; stderr?: string }
export interface GitOutput { stdout: string; stderr: string; exitCode: number | null }
export interface GitOptions { input?: string; okCodes?: (number | null)[]; quiet?: boolean; env?: Record<string, string>; timeout?: number; /** Keeps every byte of the output, one per character. */ binary?: boolean; /** Called with what git says about its progress. */ onProgress?: (text: string) => void; /** What `stop` finds it by, when that isn't the folder. */ stopKey?: string }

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

/** Commands that wait for a remote. Only these can be stopped halfway, because that leaves the repo as it was. */
const NETWORK = new Set(['clone', 'fetch', 'push', 'submodule']);
interface Running { key: string; child: ChildProcess; stopped: boolean }
const running = new Set<Running>();
/** Ends what is waiting for a remote in this folder. Says whether there was anything. */
const stop = (key: string) => {
  const found = [...running].filter((r) => r.key === key);
  for (const r of found) {
    r.stopped = true;
    // On Windows, git is a small program that starts the real one, so the whole family has to end.
    if (process.platform === 'win32' && r.child.pid) spawn('taskkill', ['/pid', String(r.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => r.child.kill());
    else r.child.kill();
  }
  return found.length > 0;
};

/** Runs git without a shell. `quiet` marks background reads, which stay out of the activity log. */
const git = (cwd: string, args: string[], { input, okCodes = [0], quiet = false, env, timeout = 5 * 60_000, binary = false, onProgress, stopKey = cwd }: GitOptions = {}) =>
  new Promise<GitOutput>((resolve, reject) => {
    const started = Date.now();
    const child = spawn('git', quiet ? ['--no-optional-locks', ...args] : args,
      { cwd, env: { ...childEnv(), ...env }, windowsHide: true, timeout });
    const entry: Running = { key: stopKey, child, stopped: false };
    if (NETWORK.has(args[0]) && !quiet) running.add(entry);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d: Buffer) => { err.push(d); onProgress?.(d.toString('utf8')); });
    child.stdin.on('error', () => {}); // git may exit before reading all of its input
    child.stdin.end(input ?? '');
    const finish = (exitCode: number | null, spawnError?: NodeJS.ErrnoException) => {
      running.delete(entry);
      const stdout = Buffer.concat(out).toString(binary ? 'latin1' : 'utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      const ok = !spawnError && !entry.stopped && okCodes.includes(exitCode);
      const message = entry.stopped ? 'You stopped this.' : hideSecrets((spawnError?.message ?? (stderr.trim() || stdout.trim())) || `git ${args[0]} did not finish`);
      if (!quiet) {
        const done = { cwd, command: hideSecrets(['git', ...args].map(quote).join(' ')), ok, ms: Date.now() - started, at: started, message: ok ? '' : message };
        for (const fn of listeners) fn(done);
      }
      if (ok) return resolve({ stdout, stderr, exitCode });
      const known = NETWORK.has(args[0]) && !entry.stopped && !spawnError ? explainRemote(stderr) : null;
      const code = known ? known.code : entry.stopped ? 'STOPPED' : spawnError?.code === 'ENOENT' ? 'NO_GIT' : /Unable to create '.*\.lock'/.test(stderr) ? 'LOCKED' : 'GIT';
      const text = code === 'LOCKED'
        ? 'Another program is using this repo right now (a lock file is present). Wait for it to finish, then try again.' : known?.message ?? message;
      reject(new GitError(text, { code, exitCode, stdout, stderr }));
    };
    let done = false;
    child.on('error', (e) => { if (!done) { done = true; finish(null, e); } });
    child.on('close', (c) => { if (!done) { done = true; finish(c); } });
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

export { git, stop, enqueue, onActivity, GitError, fail, outputOf, messageOf };
