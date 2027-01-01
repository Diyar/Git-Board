import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './run';
import { readRefs } from './read';
import { samePath } from '../config';
import type { Target } from './actions';
import type { Worktree } from '../../shared/types';

const quiet = { quiet: true };
/** Every folder this repo is checked out in. The first is the repo itself. */
export const worktrees = async (repo: Target): Promise<Worktree[]> => {
  const { stdout } = await git(repo.path, ['worktree', 'list', '--porcelain', '-z'], quiet);
  return stdout.split('\0\0').filter(Boolean).flatMap((entry, i) => {
    const fields = new Map(entry.split('\0').filter(Boolean).map((l) => { const at = l.indexOf(' '); return at < 0 ? [l, ''] : [l.slice(0, at), l.slice(at + 1)]; }));
    if (fields.has('bare')) return [];
    const place = path.normalize(fields.get('worktree') ?? '');
    return [{ path: place, branch: fields.get('branch')?.replace(/^refs\/heads\//, '') ?? null, main: i === 0, here: samePath(place, repo.path), locked: fields.has('locked'), missing: !fs.existsSync(place) }];
  });
};
/** One of this repo's folders. Anything else is refused, so the window can't reach other places. */
export const findWorktree = async (repo: Target, place: string) => (await worktrees(repo)).find((w) => samePath(w.path, place)) ?? fail('NO_WORKTREE', 'That worktree no longer exists.');

/** Opens a branch in a new folder of its own, beside the one the repo is in. */
export const addWorktree = async (repo: Target, branch: string, parent: string, name: string) => {
  const found = (await readRefs(repo.path)).find((r) => r.ref === `refs/heads/${branch}`) ?? fail('NO_BRANCH', `There is no local branch named “${branch}”.`);
  if (found.worktree) fail('IN_USE', `“${branch}” is already open in ${found.worktree}. A branch can be open in one folder at a time.`);
  const clean = String(name ?? '').trim();
  if (!clean || /^\.{1,2}$/.test(clean) || /[<>:"/\\|?*\u0000-\u001f]/.test(clean)) fail('BAD_NAME', 'That can’t be used as the name of a folder.');
  if (!fs.existsSync(parent)) fail('NO_FOLDER', `The folder ${parent} was not found.`);
  const place = path.join(parent, clean);
  if (fs.existsSync(place) && fs.readdirSync(place).length) fail('EXISTS', `There is already a folder ${place} with something in it.`);
  await git(repo.path, ['worktree', 'add', '--', place, branch]);
  return { path: place };
};
/** Removes the folder of a worktree. The branch stays. Git refuses while the folder has uncommitted changes. */
export const removeWorktree = async (repo: Target, place: string) => {
  const found = await findWorktree(repo, place);
  if (found.main || found.here) fail('MAIN', 'This is the folder of the repo itself, not an extra worktree.');
  if (found.locked) fail('LOCKED', 'This worktree is locked, so it was not removed.');
  try { await git(repo.path, ['worktree', 'remove', '--', found.path]); } catch (e) {
    if (/contains modified or untracked files/.test(String((e as Error).message))) fail('NOT_CLEAN', 'This worktree has uncommitted changes, so it was not removed. Commit or stash them first.');
    throw e;
  }
  return { status: 'removed' as const };
};
