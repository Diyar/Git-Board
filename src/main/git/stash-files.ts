import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git, fail, outputOf } from './run';
import { asDiff, asked, EMPTY_TREE, parseNames } from './read';
import { imagesOf } from './images';
import type { Target } from './actions';
import type { CommitFile, Diff, DiffHow, Stash } from '../../shared/types';

const quiet = { quiet: true };
/** New files that git didn't know are kept in a third parent of a stash. */
const extraOf = async (repo: string, oid: string) => (await git(repo, ['rev-parse', '-q', '--verify', `${oid}^3`], { ...quiet, okCodes: [0, 1, 128] })).stdout.trim();
const newIn = async (repo: string, extra: string) => (extra ? (await git(repo, ['ls-tree', '-r', '-z', '--name-only', extra], quiet)).stdout.split('\0').filter(Boolean) : []);

export const stashFileList = async (repo: string, oid: string): Promise<CommitFile[]> => {
  const [known, fresh] = await Promise.all([git(repo, ['diff', '--no-ext-diff', '-M', '--name-status', '-z', `${oid}^1`, oid, '--'], quiet), extraOf(repo, oid).then((x) => newIn(repo, x))]);
  return [...parseNames(known.stdout), ...fresh.map((p): CommitFile => ({ kind: 'new', path: p }))];
};
export const stashFileDiff = async (repo: string, oid: string, file: string, from?: string, how?: DiffHow): Promise<Diff> => {
  const extra = await extraOf(repo, oid);
  const isNew = (await newIn(repo, extra)).includes(file);
  const [before, after] = isNew ? [EMPTY_TREE, extra] : [`${oid}^1`, oid];
  const [text, images] = await Promise.all([git(repo, ['--literal-pathspecs', 'diff', '--no-ext-diff', '-M', ...asked(how), before, after, '--', ...[file, from].filter((p) => p !== undefined)], quiet), imagesOf(repo, file, { before, after, from })]);
  return { ...asDiff(text.stdout), ...(images && { images }) };
};

/**
 * Brings back some files of a stash and keeps the stash. Git can only restore a whole one, so this makes one that holds
 * just these files. Git then merges them with what is there now, or refuses, as always.
 */
export const restoreStashFiles = async (repo: Target, { oid }: Pick<Stash, 'oid'>, paths: string[]) => {
  const chosen = (await stashFileList(repo.path, oid)).filter((f) => paths.includes(f.path));
  if (!chosen.length || chosen.length < new Set(paths).size) fail('NO_FILE', 'That file is not in this stash.');
  const extra = await extraOf(repo.path, oid);
  const fresh = new Set(await newIn(repo.path, extra));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-board-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index'), GIT_AUTHOR_NAME: 'Git Board', GIT_AUTHOR_EMAIL: 'git-board', GIT_COMMITTER_NAME: 'Git Board', GIT_COMMITTER_EMAIL: 'git-board' };
  const run = async (...args: string[]) => (await git(repo.path, args, { env, quiet: true })).stdout.trim();
  /** The tree of `start` with these files as they are in `source`. Files that aren't there are taken out. */
  const treeWith = async (start: string | null, source: string, files: string[]) => {
    await run('read-tree', ...(start ? [start] : ['--empty']));
    const there = files.length ? (await git(repo.path, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', source, '--', ...files], quiet)).stdout.split('\0').filter(Boolean) : [];
    const found = new Map(there.map((l) => { const [info, name] = l.split('\t'); const [mode, , id] = info.split(' '); return [name, `${mode} ${id}\t${name}`]; }));
    const lines = files.map((f) => found.get(f) ?? `0 ${'0'.repeat(oid.length)}\t${f}`);
    await git(repo.path, ['update-index', '-z', '--index-info'], { env, quiet: true, input: lines.map((l) => `${l}\0`).join('') });
    return run('write-tree');
  };
  try {
    const base = (await git(repo.path, ['rev-parse', `${oid}^1`], quiet)).stdout.trim();
    const known = chosen.filter((f) => !fresh.has(f.path)).flatMap((f) => [f.path, f.from]).filter((p) => p !== undefined);
    const added = chosen.filter((f) => fresh.has(f.path)).map((f) => f.path);
    const tree = known.length ? await treeWith(base, oid, known) : await run('rev-parse', `${base}^{tree}`);
    const index = await run('commit-tree', '-p', base, '-m', 'index', `${base}^{tree}`);
    const third = added.length ? ['-p', await run('commit-tree', '-m', 'untracked files', await treeWith(null, extra, added))] : [];
    const part = await run('commit-tree', '-p', base, '-p', index, ...third, '-m', 'Some files of a stash', tree);
    try { await git(repo.path, ['stash', 'apply', part]); } catch (e) {
      const { stdout, stderr } = outputOf(e);
      if (/CONFLICT/.test(stdout)) fail('STASH_CONFLICT', 'The file was brought back, but it conflicts with what is there now. Resolve it under Changes. The stash was kept.');
      if (/already exists, no checkout|would be overwritten/.test(stderr)) fail('IN_THE_WAY', 'There is a changed file with this name already, so nothing was brought back. Commit, stash or discard that one first.');
      throw e;
    }
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
  return { status: 'restored' as const };
};
