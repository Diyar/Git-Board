import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './run';
import type { Target } from './actions';
import type { RepoSetup, Submodule } from '../../shared/types';

const quiet = { quiet: true };
const config = async (repo: string, ...args: string[]) => (await git(repo, ['config', ...args], { ...quiet, okCodes: [0, 1] })).stdout.trim();

/** Who commits are made as, and where the remotes are. `own` is what this repo sets for itself. */
export const readSetup = async (repo: Target): Promise<RepoSetup> => {
  const [name, email, ownName, ownEmail, remotes] = await Promise.all([config(repo.path, '--get', 'user.name'), config(repo.path, '--get', 'user.email'),
    config(repo.path, '--local', '--get', 'user.name'), config(repo.path, '--local', '--get', 'user.email'), git(repo.path, ['remote'], quiet)]);
  const names = remotes.stdout.split('\n').map((x) => x.trim()).filter(Boolean);
  return { name, email, own: { name: ownName, email: ownEmail },
    remotes: await Promise.all(names.map(async (n) => ({ name: n, address: (await git(repo.path, ['remote', 'get-url', n], quiet)).stdout.trim() }))) };
};
/** Sets who commits in this repo are made as. An empty value goes back to the computer's own setting. */
export const setIdentity = async (repo: Target, fields: { name: string; email: string }) => {
  for (const key of ['name', 'email'] as const) {
    const value = String(fields[key] ?? '').trim();
    if (/[\r\n<>]/.test(value)) fail('BAD_NAME', 'A name or email address can’t contain line breaks or the characters < and >.');
    if (value) await git(repo.path, ['config', '--local', `user.${key}`, value]);
    else if (await config(repo.path, '--local', '--get', `user.${key}`)) await git(repo.path, ['config', '--local', '--unset-all', `user.${key}`]);
  }
};
/** Adds a remote, or changes the address of one that is there. */
export const setRemote = async (repo: Target, name: string, address: string) => {
  const [clean, to] = [String(name ?? '').trim(), String(address ?? '').trim()];
  if (!/^[\w][\w.-]*$/.test(clean) || clean.includes('..') || clean.endsWith('.lock')) fail('BAD_NAME', `“${clean}” can't be used as the name of a remote. Use letters, digits and dashes, such as origin.`);
  if (!to || to.startsWith('-') || /[\r\n]/.test(to)) fail('BAD_ADDRESS', 'That is not the address of a repo.');
  const known = (await git(repo.path, ['remote'], quiet)).stdout.split('\n').includes(clean);
  await git(repo.path, known ? ['remote', 'set-url', clean, to] : ['remote', 'add', clean, to]);
  return { status: known ? 'changed' as const : 'added' as const, name: clean };
};

/** Makes a new repo: in a new folder called `name`, or without one in the folder itself, whose files are left as they are. */
export const initRepo = async (folder: string, name?: string) => {
  if (!fs.existsSync(folder)) fail('NO_FOLDER', `The folder ${folder} was not found.`);
  const clean = name?.trim();
  if (name !== undefined && (!clean || /^\.{1,2}$/.test(clean) || /[<>:"/\\|?*\u0000-\u001f]/.test(clean))) fail('BAD_NAME', 'That can’t be used as the name of a folder.');
  const place = clean ? path.join(folder, clean) : folder;
  if (clean && fs.existsSync(place) && fs.readdirSync(place).length) fail('EXISTS', `There is already a folder ${place} with something in it.`);
  if (fs.existsSync(path.join(place, '.git'))) fail('EXISTS', 'This folder is a repo already.');
  fs.mkdirSync(place, { recursive: true });
  const chosen = await config(place, '--get', 'init.defaultBranch');
  await git(place, ['init', ...(chosen ? [] : ['-b', 'main'])]);
  return place;
};

const MARKS: Record<string, Submodule['state']> = { '-': 'missing', '+': 'moved', U: 'conflict' };
/** Repos inside this one, and whether each is at the commit this repo asks for. */
export const submodules = async (repo: Target): Promise<Submodule[]> => {
  const { stdout } = await git(repo.path, ['submodule', 'status'], quiet);
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [, mark, oid, rest] = /^(.)([0-9a-f]+) (.*)$/.exec(line) ?? fail('GIT', 'Git gave a list of submodules Git Board doesn’t understand.');
    return { path: mark === '-' ? rest : rest.replace(/ \([^()]*\)$/, ''), oid, state: MARKS[mark] ?? 'ok' };
  });
};
/** Gets every submodule and puts it at the commit this repo asks for. Git refuses where that would overwrite changes. */
export const updateSubmodules = async (repo: Target) => {
  await git(repo.path, ['submodule', 'update', '--init', '--recursive'], { timeout: 60 * 60_000 });
  return { status: 'updated' as const };
};
