import { git, fail, outputOf } from './run';
import { gitDirOf, readOperation, readRepo } from './read';
import { stashSave, switchTo, type Target } from './actions';
import { toBring } from './places';
import type { StartedHere } from '../../shared/types';

const conflictsIn = async (repo: Target) => ((await readRepo(repo.path)).changes ?? []).filter((c) => c.kind === 'conflict').map((c) => c.path);
/**
 * Brings or reverts commits that are known to conflict, in the files themselves, so the user can resolve them.
 * It goes on from there like any cherry-pick or revert that git stopped.
 */
export const startHere = async (repo: Target, what: 'bring' | 'revert', oids: string[], name: string, { stashFirst = false }: { stashFirst?: boolean } = {}): Promise<StartedHere> => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  if (state.operation) fail('BUSY', `A ${state.operation} is in progress in this repo. Finish it first.`);
  let args: string[];
  if (what === 'bring') args = ['cherry-pick', ...(await toBring(repo, oids, name)).todo];
  else {
    if (state.head.branch !== name || oids.length !== 1) fail('NO_BRANCH', `You are no longer on “${name}”.`);
    const isMerge = (await git(repo.path, ['show', '-s', '--format=%P', oids[0]], { quiet: true })).stdout.trim().includes(' ');
    args = ['revert', '--no-edit', ...(isMerge ? ['-m', '1'] : []), oids[0]];
  }
  if (stashFirst && state.changes.length) await stashSave(repo, `Before resolving a conflict on ${name}`);
  await switchTo(repo, name);
  try { await git(repo.path, args); } catch (e) {
    if (readOperation(await gitDirOf(repo.path))) return { status: 'resolving', branch: name, files: await conflictsIn(repo) };
    // With several commits, git may have begun before it was refused. Without, there is nothing to stop.
    await git(repo.path, [args[0], '--abort'], { quiet: true, okCodes: [0, 1, 128] });
    if (/would be overwritten/.test(outputOf(e).stderr)) fail('SWITCH_BLOCKED', 'Resolving this here would overwrite your uncommitted changes.');
    throw e;
  }
  return { status: 'finished', branch: name, files: [] };
};
