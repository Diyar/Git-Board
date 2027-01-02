import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createApi, type Dialogs } from '../src/main/api';
import { createProviders, type Providers } from '../src/main/ai/providers';
import { KeyStore, type Cipher } from '../src/main/ai/keys';
import { Config } from '../src/main/config';
import { readRepo } from '../src/main/git/read';
import type { Target } from '../src/main/git/actions';
import type { Api, ApiArgs, ApiName, Confirm, Emit, Prefs, RepoRead, Run, Step } from '../src/shared/types';

// Tests must not depend on, or touch, the developer's own git settings.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'git-board-test-')));
const globalConfig = path.join(root, 'gitconfig');
fs.writeFileSync(globalConfig,
  '[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
process.env.GIT_CONFIG_GLOBAL = globalConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

let counter = 0;
const tempDir = (name = 'dir') => {
  const dir = path.join(root, `${name}-${++counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (repo: string, file: string, text: string) => {
  const target = path.join(repo, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
};
const read = (repo: string, file: string) => fs.readFileSync(path.join(repo, file), 'utf8');
const commit = (repo: string, file: string, text: string, message = `Change ${file}`) => {
  write(repo, file, text);
  sh(repo, 'add', '--', file);
  sh(repo, 'commit', '-q', '-m', message);
  return sh(repo, 'rev-parse', 'HEAD');
};
let template: string | undefined;
/** A repo with one commit on `main`. Copied from a template: starting git several times per test is slow on Windows. */
const makeRepo = () => {
  if (!template) {
    template = tempDir('template');
    sh(template, 'init', '-q');
    commit(template, 'base.txt', 'base\n', 'Base');
    fs.rmSync(path.join(template, '.git', 'hooks'), { recursive: true, force: true });
    fs.mkdirSync(path.join(template, '.git', 'hooks'));
  }
  const repo = tempDir('repo');
  fs.cpSync(template, repo, { recursive: true, preserveTimestamps: true });
  return repo;
};
/** A repo with `branches`, pushed to a local bare remote, plus a colleague's clone. */
const makeRemoteSetup = (branches: string[] = [], remote = 'origin') => {
  const repo = makeRepo();
  const bare = tempDir('bare');
  sh(bare, 'init', '-q', '--bare');
  sh(repo, 'remote', 'add', remote, bare);
  for (const b of branches) sh(repo, 'branch', b);
  sh(repo, 'push', '-q', '-u', remote, '--all');
  const other = tempDir('other');
  sh(other, 'clone', '-q', bare, '.');
  return { repo, bare, other };
};
const tip = (repo: string, ref: string) => sh(repo, 'rev-parse', ref);


// Shorthands for the engine's tests

const at = (repo: string, remote: string | null = null): Target => ({ path: repo, remote });
/** Reads a repo that is expected to be readable. */
const readOk = async (repo: string): Promise<RepoRead> => {
  const state = await readRepo(repo);
  if (state.state !== 'ok') throw new Error(`Expected a readable repo, but it is ${state.state}`);
  return state;
};
const pick = async (repo: string, ...names: string[]) => (await readOk(repo)).changes.filter((c) => names.includes(c.path));
/** For assert.rejects: the error must have this code. */
const code = (expected: string) => (e: unknown) => { const problem = e as Error & { code?: string }; assert.equal(problem.code, expected, problem.message); return true; };
const step = (from: string, into: string): Step => ({ from: from.startsWith('refs/') ? from : `refs/heads/${from}`, into: `refs/heads/${into}` });
const statuses = (run: Run) => run.results.map((r) => r.status);
/** dev has new work; u2 and u3 each have their own commit. Leaves `main` checked out. */
const chainRepo = () => {
  const repo = makeRepo();
  for (const b of ['dev', 'u2', 'u3']) sh(repo, 'branch', b);
  for (const b of ['u2', 'u3', 'dev']) { sh(repo, 'switch', '-q', b); commit(repo, `${b}.txt`, `${b}\n`, `Work on ${b}`); }
  sh(repo, 'switch', '-q', 'main');
  return repo;
};

const cipher: Cipher = { available: async () => true, encrypt: async (t) => Buffer.from([...t].reverse().join('')), decrypt: async (b) => [...b.toString()].reverse().join('') };
const noDialogs: Dialogs = { pickFolder: async () => null, openFile: async () => null, pickProgram: async () => null, saveFile: async () => null, openFolder: () => undefined,
  openEditor: async () => {}, openTerminal: async () => {}, openLink: () => undefined, copyText: () => {}, notify: () => {} };
interface TestParts { config?: Config; emit?: Emit; dialogs?: Partial<Dialogs>; onPrefs?: (prefs: Prefs) => void; providers?: Providers; request?: typeof fetch; undoFile?: string; onBusy?: (names: string[]) => void }
/** The app's action list with stand-ins for Windows. `ok`, `asks` and `refused` say how an action must end. */
const testApi = ({ config = new Config(path.join(tempDir(), 's.json')), emit = () => {}, dialogs = {}, onPrefs, providers = createProviders(), request, undoFile, onBusy }: TestParts = {}) => {
  const call = createApi({ config, emit, dialogs: { ...noDialogs, ...dialogs }, onPrefs, providers, request, undoFile, onBusy, keys: new KeyStore(path.join(tempDir(), 'k.json'), cipher) });
  type Args<K extends ApiName> = ApiArgs<K> & { confirmed?: boolean };
  const answer = async (name: ApiName, args?: object) => { const r = await call(name, args); if (!r.ok) assert.fail(r.error.message); return r.value; };
  const questionIn = (value: unknown) => (value as Partial<Confirm> | null | undefined)?.confirm;
  return {
    call, config,
    ok: async <K extends ApiName>(name: K, args?: Args<K>) => { const value = await answer(name, args); assert.equal(questionIn(value), undefined); return value as Api[K]['value']; },
    asks: async <K extends ApiName>(name: K, args?: Args<K>) => questionIn(await answer(name, args)) ?? assert.fail(`${name} did not ask first`),
    /** The error code of an action that must fail. */
    refused: async (name: string, args?: object) => { const r = await call(name, args); if (r.ok) assert.fail(`${name} should have failed`); return r.error.code; },
  };
};

export { at, readOk, pick, code, step, statuses, chainRepo, cipher, testApi, tempDir, sh, write, read, commit, makeRepo, makeRemoteSetup, tip, root };
