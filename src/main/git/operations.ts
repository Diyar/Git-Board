import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './run';
import { gitDirOf, readRepo } from './read';
import type { Target } from './actions';
import type { Operation, OperationResult, Status } from '../../shared/types';

/** A merge has its own way to finish, in `sequence`. */
type Other = Exclude<Operation, 'merge'>;
const commandOf = async (repo: Target, operation: Other) =>
  // `git am` keeps its notes in the same folder as the older kind of rebase.
  (operation === 'rebase' && fs.existsSync(path.join(await gitDirOf(repo.path), 'rebase-apply', 'applying')) ? 'am' : operation);
const current = async (repo: Target) => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  const { operation } = state;
  if (!operation || operation === 'merge') return fail('NOTHING', 'There is no rebase, cherry-pick or revert in progress here any more.');
  return { operation, changes: state.changes };
};
const conflictsIn = async (repo: Target) => ((await readRepo(repo.path)).changes ?? []).filter((c) => c.kind === 'conflict').map((c) => c.path);

/** Goes on with a rebase, cherry-pick or revert that was started outside Git Board. It may stop again at the next conflict. */
export const continueOperation = async (repo: Target): Promise<OperationResult> => {
  const { operation, changes } = await current(repo);
  if (changes.some((c) => c.kind === 'conflict')) fail('STILL_CONFLICTED', 'Some files still have conflicts. Fix them and mark them resolved first.');
  const command = await commandOf(repo, operation);
  // When the fix left nothing to commit, git wants to hear that this commit can be left out.
  const empty = (operation === 'cherry-pick' || operation === 'revert') && changes.every((c) => c.untracked);
  try { await git(repo.path, [command, empty ? '--skip' : '--continue']); } catch (e) {
    const files = await conflictsIn(repo);
    if (files.length) return { status: 'conflict', files };
    throw e;
  }
  return { status: (await readRepo(repo.path)).operation ? 'paused' : 'finished', files: [] };
};
/** Puts the branch back to where it was before the operation began. */
export const abortOperation = async (repo: Target): Promise<Status<'aborted'>> => {
  const { operation } = await current(repo);
  await git(repo.path, [await commandOf(repo, operation), '--abort']);
  return { status: 'aborted' };
};
