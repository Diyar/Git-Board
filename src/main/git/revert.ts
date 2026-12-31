import { git, fail } from './run';
import { gitDirOf, readOperation, readRepo } from './read';
import type { Target } from './actions';
import type { RevertResult } from '../../shared/types';

const quiet = { quiet: true };
/**
 * Adds a commit to the current branch that takes back what an earlier one changed. History stays as it is, so this is
 * safe after pushing. If it would conflict, nothing changes and the files are named.
 */
export const revert = async (repo: Target, oid: string): Promise<RevertResult> => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  const { branch, oid: tip } = state.head;
  if (!branch || !tip) return fail('NO_BRANCH', 'Switch to a branch first.');
  if (state.operation) fail('BUSY', `A ${state.operation} is in progress in this repo. Finish it first.`);
  const contained = await git(repo.path, ['merge-base', '--is-ancestor', oid, tip], { ...quiet, okCodes: [0, 1] });
  if (contained.exitCode) fail('NOT_HERE', `“${branch}” doesn't have this commit. Switch to a branch that does.`);
  const parents = (await git(repo.path, ['show', '-s', '--format=%P', oid], quiet)).stdout.trim().split(' ').filter(Boolean);
  if (!parents.length) fail('IS_FIRST', 'The first commit of a repo can’t be reverted.');

  const merged = await git(repo.path, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${oid}`, tip, parents[0]], { okCodes: [0, 1] });
  const [tree, ...files] = merged.stdout.split('\0').filter(Boolean);
  if (merged.exitCode === 1) return { status: 'conflict', branch, files: [...new Set(files)] };
  if (tree === (await git(repo.path, ['rev-parse', `${tip}^{tree}`], quiet)).stdout.trim()) fail('ALREADY', `“${branch}” no longer has these changes, so there is nothing to take back.`);
  try { await git(repo.path, ['revert', '--no-edit', ...(parents.length > 1 ? ['-m', '1'] : []), oid]); } catch (e) {
    if (readOperation(await gitDirOf(repo.path)) === 'revert') await git(repo.path, ['revert', '--abort']);
    throw e;
  }
  return { status: 'reverted', branch };
};
