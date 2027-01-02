import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git, fail, GitError, messageOf, outputOf } from './run';
import { withHooks } from './hooks';
import { commitOf, plainDiff, readRefs, readRepo, stashes } from './read';
import { chooseParts, patchOf, splitBlocks } from './blocks';
import type { Change, LastCommit, PullAllResult, PullResult, Ref, Stash } from '../../shared/types';

/** The repo an action works on. */
export interface Target { path: string; remote: string | null }
/** What moving a branch needs to know about it. */
export type Movable = Pick<Ref, 'oid' | 'current' | 'worktree'> & { name: string };
interface SwitchOptions { stashFirst?: boolean }
const done = <S extends string>(status: S) => ({ status });
const doneOn = <S extends string>(status: S, branch: string) => ({ status, branch });

const localBranch = async (repo: Target, name: string) => {
  const found = (await readRefs(repo.path)).find((r) => r.ref === `refs/heads/${name}`);
  return found ? { ...found, name } : fail('NO_BRANCH', `There is no local branch named “${name}”.`);
};

const fetch = async (repo: Target) => {
  if (!repo.remote) fail('NO_REMOTE', 'This repo has no remote to fetch from.');
  await git(repo.path, ['fetch', '--prune', repo.remote]); // also forgets branches that were deleted there
  return done('fetched');
};

/** Moves a branch that isn't checked out. Fails if the branch changed since it was read. */
const moveBranch = async (repo: Target, branch: Movable, oid: string, reason: string) => {
  if (branch.worktree && !branch.current) fail('WORKTREE', `“${branch.name}” is open in another worktree (${branch.worktree}).`);
  await git(repo.path, ['update-ref', '-m', reason, `refs/heads/${branch.name}`, oid, branch.oid]);
};

/** Brings a local branch up to its already fetched remote copy, only when that loses nothing. */
const catchUp = async (repo: Target, name: string): Promise<PullResult> => {
  const branch = await localBranch(repo, name);
  if (!branch.upstream || !branch.upstreamRef || branch.gone) return { status: 'no-upstream', branch: name };
  if (!branch.behind) return { status: branch.ahead ? 'ahead' : 'up-to-date', branch: name };
  if (branch.ahead) return { status: 'diverged', branch: name, ahead: branch.ahead, behind: branch.behind, upstream: branch.upstream };
  const target = (await git(repo.path, ['rev-parse', '--verify', branch.upstreamRef], { quiet: true })).stdout.trim();
  if (branch.current) await git(repo.path, ['merge', '--ff-only', target]);
  else await moveBranch(repo, branch, target, 'pull: Fast-forward');
  return { status: 'updated', branch: name, count: branch.behind };
};
const pull = async (repo: Target, name: string) => {
  const branch = await localBranch(repo, name);
  if (!branch.upstream || branch.gone) fail('NO_UPSTREAM', `“${name}” has no copy on the remote to pull from.`);
  const remote = (await git(repo.path, ['config', '--get', `branch.${name}.remote`], { quiet: true })).stdout.trim();
  if (remote !== '.') await git(repo.path, ['fetch', '--prune', remote]);
  const result = await catchUp(repo, name);
  return result.status === 'no-upstream' ? fail('NO_UPSTREAM', `“${name}” was deleted on the remote, so there is nothing to pull.`) : result;
};
/** Pulls every branch that is only behind its remote copy. One that can't be updated doesn't stop the others. */
const pullAll = async (repo: Target): Promise<PullAllResult> => {
  const onRemote = async () => (await readRefs(repo.path)).filter((r) => r.ref.startsWith('refs/heads/') && r.upstreamRef?.startsWith('refs/remotes/') && !r.gone);
  const before = await onRemote();
  if (!before.length) fail('NO_UPSTREAM', 'None of your branches has a copy on a remote to pull from.');
  const remotes = (await git(repo.path, ['remote'], { quiet: true })).stdout.split('\n').filter((x) => before.some((b) => x && b.upstreamRef?.startsWith(`refs/remotes/${x}/`)));
  for (const remote of remotes) await git(repo.path, ['fetch', '--prune', remote]);
  const result: PullAllResult = { updated: [], diverged: [], blocked: [] };
  for (const { ref } of (await onRemote()).filter((b) => b.behind)) {
    const branch = ref.slice(11);
    try {
      const r = await catchUp(repo, branch);
      if (r.status === 'updated') result.updated.push({ branch, count: r.count });
      else if (r.status === 'diverged') result.diverged.push(branch);
    } catch (e) { result.blocked.push({ branch, message: messageOf(e) }); }
  }
  return result;
};

const push = async (repo: Target, name: string) => {
  await localBranch(repo, name);
  if (!repo.remote) fail('NO_REMOTE', 'This repo has no remote to push to.');
  try {
    // Always the same name on both sides, so a branch that tracks e.g. origin/main can't write to it.
    await withHooks(repo, 'push', () => git(repo.path, ['push', '--set-upstream', repo.remote!, `refs/heads/${name}:refs/heads/${name}`]));
  } catch (e) {
    if (/\((non-fast-forward|fetch first)\)/.test(outputOf(e).stderr)) fail('PUSH_REJECTED', `The remote has commits on “${name}” that you don't have yet. Pull first, then push.`);
    throw e;
  }
  return doneOn('pushed', name);
};

const guardSwitch = async (repo: Target, args: string[], { stashFirst, label }: SwitchOptions & { label: string }) => {
  if (stashFirst) await stashSave(repo, `Before switching to ${label}`);
  try { await git(repo.path, ['switch', ...args]); } catch (e) {
    if (/would be overwritten/.test(outputOf(e).stderr)) fail('SWITCH_BLOCKED', `Switching to “${label}” would overwrite your uncommitted changes.`);
    throw e;
  }
  return doneOn('switched', label);
};
const switchTo = async (repo: Target, name: string, { stashFirst = false }: SwitchOptions = {}) => {
  const branch = await localBranch(repo, name);
  if (branch.current) return doneOn('already-there', name);
  return guardSwitch(repo, ['--no-guess', name], { stashFirst, label: name });
};
const switchToRemote = async (repo: Target, remoteName: string, options: SwitchOptions = {}) => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  const remote = state.remoteBranches.find((b) => b.name === remoteName) ?? fail('NO_BRANCH', `There is no remote branch named “${remoteName}”.`);
  if (state.branches.some((b) => b.name === remote.short)) return switchTo(repo, remote.short, options);
  return guardSwitch(repo, ['-c', remote.short, '--track', remote.ref], { ...options, label: remote.short });
};

/** The name without spaces around it, when git accepts it and no branch has it yet. */
const newName = async (repo: Target, name: string) => {
  const clean = String(name ?? '').trim();
  const check = clean && !clean.startsWith('-') && !clean.includes('@{')
    ? await git(repo.path, ['check-ref-format', '--branch', clean], { quiet: true, okCodes: [0, 1, 128] }) : { exitCode: 1 };
  if (check.exitCode) fail('BAD_NAME', `“${clean}” can't be used as a branch name. Avoid spaces and the characters ~ ^ : ? * [ \\.`);
  if ((await readRefs(repo.path)).some((r) => r.ref === `refs/heads/${clean}`)) fail('EXISTS', `A branch named “${clean}” already exists.`);
  return clean;
};
/** `from` is a full ref or a commit id. */
const createBranch = async (repo: Target, name: string, from: string, { switchTo: andSwitch = false, stashFirst = false }: SwitchOptions & { switchTo?: boolean } = {}) => {
  const clean = await newName(repo, name);
  const source = (/^[0-9a-f]{40,64}$/.test(from) ? await commitOf(repo.path, from) : (await readRefs(repo.path)).find((r) => r.ref === from)?.oid)
    || fail('NO_BRANCH', 'The branch or commit to start from no longer exists.');
  await git(repo.path, ['branch', '--no-track', clean, source]);
  if (andSwitch) await switchTo(repo, clean, { stashFirst });
  return doneOn('created', clean);
};

/** Renames a local branch. Its copy on the remote keeps the old name, and the branch goes on following it until the next push. */
const renameBranch = async (repo: Target, name: string, to: string) => {
  await localBranch(repo, name);
  const clean = await newName(repo, to);
  await git(repo.path, ['branch', '-m', name, clean]);
  return doneOn('renamed', clean);
};

/** The copy of a branch that may be deleted on the remote: the one with the same name, as with a push, and never the remote's default branch. */
const remoteCopy = async (repo: Target, name: string) => {
  const refs = await readRefs(repo.path);
  const copy = repo.remote && refs.find((r) => r.ref === `refs/remotes/${repo.remote}/${name}`);
  return copy && !copy.symref && !refs.some((r) => r.symref === copy.ref) ? copy : null;
};
/** Deletes the remote copy of a branch that is about to be deleted here. Refuses when it holds commits that are in no other branch. */
const deleteRemoteCopy = async (repo: Target, name: string) => {
  const copy = await remoteCopy(repo, name) ?? fail('NO_UPSTREAM', `“${name}” has no copy on the remote that can be deleted. Nothing was deleted.`);
  const { stdout } = await git(repo.path, ['for-each-ref', `--contains=${copy.oid}`, '--format=%(refname)', 'refs/heads', 'refs/remotes'], { quiet: true });
  // The local branch counts: its own commits were already found in another branch.
  if (!stdout.split('\n').some((ref) => ref && ref !== copy.ref)) fail('UNMERGED', `“${name}” has commits on the remote that are in no other branch. Nothing was deleted. Merge them first.`);
  try {
    // The lease makes the remote refuse when someone pushed there since the last fetch.
    await withHooks(repo, 'push', () => git(repo.path, ['push', `--force-with-lease=refs/heads/${name}:${copy.oid}`, repo.remote!, `:refs/heads/${name}`]));
  } catch (e) {
    if (/\(stale info\)|remote ref does not exist/.test(outputOf(e).stderr)) fail('REMOTE_MOVED', `“${name}” has changed on the remote since the last fetch. Nothing was deleted. Fetch, then try again.`);
    throw e;
  }
};

interface DeleteOptions {
  /** Asked about a branch whose commits are in no other branch: whether its changes are, so nothing is lost. */
  isCopied?: (branch: Ref) => Promise<boolean>;
  /** Deletes its copy on the remote too. That goes first, so when it fails the local branch is still there. */
  onRemote?: boolean;
}
const deleteBranch = async (repo: Target, name: string, { isCopied = async () => false, onRemote = false }: DeleteOptions = {}) => {
  const branch = await localBranch(repo, name);
  if (branch.current) fail('CURRENT', `You are on “${name}”. Switch to another branch before deleting it.`);
  if (branch.worktree) fail('WORKTREE', `“${name}” is open in another worktree (${branch.worktree}).`);
  const { stdout } = await git(repo.path, ['for-each-ref', `--contains=${branch.oid}`, '--format=%(refname)', 'refs/heads', 'refs/remotes'], { quiet: true });
  const ownCopy = (ref: string) => ref === branch.ref || ref === branch.upstreamRef || (repo.remote && ref === `refs/remotes/${repo.remote}/${name}`);
  if (!stdout.split('\n').filter(Boolean).some((ref) => !ownCopy(ref)) && !(await isCopied(branch)))
    fail('UNMERGED', `“${name}” has commits that are in no other branch, so it was not deleted. Merge it first.`);
  if (onRemote) await deleteRemoteCopy(repo, name);
  await git(repo.path, ['branch', '-D', name]);
  return { ...doneOn('deleted', name), oid: branch.oid, onRemote };
};

const HOUR = 60 * 60_000;
/** Runs a command that makes a commit. Hooks may take long, so it can be stopped, and what they say is kept. */
export const runCommit = async (repo: Target, args: string[], options: { env?: Record<string, string>; input?: string } = {}) => {
  const index = options.env?.GIT_INDEX_FILE ?? (await git(repo.path, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], { quiet: true })).stdout.trim();
  const head = async () => (await git(repo.path, ['rev-parse', '-q', '--verify', 'HEAD'], { quiet: true, okCodes: [0, 1] })).stdout.trim();
  const before = await head();
  try { await withHooks(repo, 'commit', () => git(repo.path, args, { ...options, timeout: HOUR, lock: `${index}.lock` })); } catch (e) {
    // Ended after the commit was made, while a last hook was still running.
    if (e instanceof GitError && ['STOPPED', 'TIMEOUT'].includes(e.code) && await head() !== before) return;
    throw e;
  }
};
/** A file to commit. With `blocks`, only those parts of its changes: whole blocks, or single lines of them. */
export type Picked = Change & { blocks?: string[] };
/** Commits through an index of its own, so the parts that are left out stay as they are in the files. */
const saveParts = async (repo: Target, changes: Picked[], message: string, amend: boolean) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-board-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  const byName = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  const names = (list: Picked[]) => list.flatMap((c) => [c.path, c.from]).filter((p) => p !== undefined).map((p) => `${p}\0`).join('');
  try {
    const real = (await git(repo.path, ['rev-parse', '--path-format=absolute', '--git-path', 'index'], { quiet: true })).stdout.trim();
    await fs.copyFile(real, env.GIT_INDEX_FILE).catch(() => {}); // only saves git from reading every file again
    await git(repo.path, ['read-tree', '--reset', 'HEAD'], { env, quiet: true });
    const whole = changes.filter((c) => !c.blocks);
    if (whole.length) await git(repo.path, ['--literal-pathspecs', 'add', '-A', ...byName], { env, input: names(whole) });
    for (const { path: file, blocks: wanted = [] } of changes.filter((c) => c.blocks)) {
      const { header, blocks } = splitBlocks(await plainDiff(repo.path, file));
      const chosen = chooseParts(blocks, wanted) ?? fail('BLOCKS_CHANGED', `“${file}” has changed since you chose parts of it. Look at it again and choose.`);
      await git(repo.path, ['apply', '--cached', '--whitespace=nowarn', '-'], { env, input: patchOf(header, chosen) });
    }
    await runCommit(repo, ['commit', ...(amend ? ['--amend'] : []), '-m', message.trim()], { env });
    await git(repo.path, ['--literal-pathspecs', 'reset', '-q', ...byName], { input: names(changes) });
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
};
const saveCommit = async (repo: Target, changes: Picked[], message: string, amend = false) => {
  if (!String(message ?? '').trim()) fail('NO_MESSAGE', 'Write a commit message first.');
  if (!changes?.length && !amend) fail('NO_FILES', 'Tick at least one file to commit.');
  if (changes.some((c) => c.blocks)) { await saveParts(repo, changes, message, amend); return; }
  const asInput = (paths: string[]) => paths.map((p) => `${p}\0`).join('');
  const fromStdin = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  const how = ['--literal-pathspecs', 'commit', ...(amend ? ['--amend'] : []), '--only', '-m', message.trim()];
  if (!changes.length) { await runCommit(repo, how); return; }
  const added = asInput(changes.filter((c) => c.untracked).map((c) => c.path));
  if (added) await git(repo.path, ['--literal-pathspecs', 'add', ...fromStdin], { input: added });
  try {
    await runCommit(repo, [...how, ...fromStdin],
      { input: asInput(changes.flatMap((c) => [c.path, c.from].filter((p) => p !== undefined))) });
  } catch (e) {
    if (added) await git(repo.path, ['--literal-pathspecs', 'rm', '--cached', '-q', ...fromStdin], { input: added }).catch(() => {});
    throw e;
  }
};
const commit = async (repo: Target, changes: Picked[], message: string) => { await saveCommit(repo, changes, message); return done('committed'); };

/** The newest commit of the current branch, when it can still be changed: only this branch has it. */
const lastCommit = async (repo: Target): Promise<LastCommit> => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  const { branch, oid, unborn } = state.head;
  if (!branch || !oid || unborn) return fail('NO_COMMIT', 'There is no commit on this branch to change.');
  if (state.operation) fail('BUSY', `A ${state.operation} is in progress. Finish or stop it first.`);
  const { stdout } = await git(repo.path, ['for-each-ref', `--contains=${oid}`, '--format=%(refname)', 'refs/heads', 'refs/remotes'], { quiet: true });
  const others = stdout.split('\n').filter((r) => r && r !== `refs/heads/${branch}`);
  if (others.some((r) => r.startsWith('refs/remotes/'))) fail('PUSHED', 'The last commit is already on the remote, so it can’t be changed. Make a new commit instead.');
  if (others.length) fail('SHARED', `The last commit is also in “${others[0].slice(11)}”, so it can’t be changed. Make a new commit instead.`);
  return { oid, message: (await git(repo.path, ['show', '-s', '--format=%B', oid], { quiet: true })).stdout.trim() };
};
/** Changes the message of the last commit, and adds the given files to it. */
const fixLastCommit = async (repo: Target, oid: string, changes: Picked[], message: string) => {
  if ((await lastCommit(repo)).oid !== oid) fail('MOVED', 'There is a newer commit now. Start again.');
  await saveCommit(repo, changes, message, true);
  return done('fixed');
};

/** Stashes some files through an index of its own. With the real one, git would also save what is staged in the files that stay. */
const stashFiles = async (repo: Target, how: string[], files: Change[]) => {
  if (!files.length) fail('NO_FILES', 'Tick at least one file to stash.');
  if (files.some((f) => f.kind === 'conflict')) fail('BUSY', 'A file with a conflict can’t be stashed. Resolve it first.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-board-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  const byName = ['--pathspec-from-file=-', '--pathspec-file-nul'];
  const input = files.flatMap((c) => [c.path, c.from]).filter((p) => p !== undefined).map((p) => `${p}\0`).join('');
  try {
    await git(repo.path, ['read-tree', 'HEAD'], { env, quiet: true });
    const added = files.filter((c) => c.kind === 'new' || c.from).map((c) => `${c.path}\0`).join('');
    if (added) await git(repo.path, ['--literal-pathspecs', 'add', ...byName], { env, input: added, quiet: true });
    await git(repo.path, ['--literal-pathspecs', ...how, ...byName], { env, input });
    await git(repo.path, ['--literal-pathspecs', 'reset', '-q', ...byName], { input });
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
};
/** Sets changes aside: all of them, or only the given files. */
const stashSave = async (repo: Target, message?: string, only?: Change[]) => {
  const before = (await stashes(repo.path)).length;
  const how = ['stash', 'push', '--include-untracked', ...(message?.trim() ? ['-m', message.trim()] : [])];
  if (only) await stashFiles(repo, how, only);
  else await git(repo.path, how);
  if ((await stashes(repo.path)).length === before) fail('NOTHING', 'There are no changes to stash.');
  return done('stashed');
};
/** Takes changes out of the files, into a stash that is marked as discarded. So nothing is lost until that is deleted. */
const discard = async (repo: Target, files: Change[]) => {
  const names = files.map((f) => f.path.split('/').at(-1));
  await stashSave(repo, `Discarded: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`, files);
  return done('discarded');
};
const isDiscarded = (s: Stash) => /^On [^:]+: Discarded: /.test(s.message);
/** Deletes every stash that holds discarded changes, the last first, because deleting one moves those after it. */
const dropDiscarded = async (repo: Target) => {
  const found = (await stashes(repo.path)).filter(isDiscarded).reverse();
  for (const s of found) await stashDrop(repo, s);
  return { status: 'dropped' as const, count: found.length };
};
type StashId = Pick<Stash, 'index' | 'oid'>;
const stashRef = async (repo: Target, stash: StashId) => {
  const now = (await stashes(repo.path))[stash.index];
  if (now?.oid !== stash.oid) fail('STASH_MOVED', 'The list of stashes changed. Check it and try again.');
  return `stash@{${stash.index}}`;
};
const stashRestore = async (repo: Target, verb: 'apply' | 'pop', stash: StashId) => {
  const ref = await stashRef(repo, stash);
  try { await git(repo.path, ['stash', verb, ref]); } catch (e) {
    if (/CONFLICT/.test(outputOf(e).stdout)) fail('STASH_CONFLICT', 'The stash was applied but some files conflict. Fix them in your editor. The stash itself was kept.');
    throw e;
  }
  return done('restored');
};
const stashApply = (repo: Target, stash: StashId) => stashRestore(repo, 'apply', stash);
const stashPop = (repo: Target, stash: StashId) => stashRestore(repo, 'pop', stash);
const stashDrop = async (repo: Target, stash: StashId) => {
  await git(repo.path, ['stash', 'drop', await stashRef(repo, stash)]);
  return done('dropped');
};

export { fetch, pull, pullAll, catchUp, push, switchTo, switchToRemote, createBranch, renameBranch, remoteCopy, deleteBranch, commit, lastCommit, fixLastCommit, stashSave, stashApply, stashPop, stashDrop, discard, isDiscarded, dropDiscarded, moveBranch };
