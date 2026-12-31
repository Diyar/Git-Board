import { git, GitError, messageOf } from './run';
import { readRefs } from './read';
import { deleteBranch, type Target } from './actions';
import type { CleanupBranch, CleanupResult } from '../../shared/types';

const quiet = { quiet: true };
/** The branch names a remote has right now, or null when it can't be reached. Doesn't change what was fetched. */
const namesOn = async (repo: Target, remote: string) => {
  try {
    const { stdout } = await git(repo.path, ['ls-remote', '--heads', '--', remote], quiet);
    return new Set(stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[1]));
  } catch (e) { if (e instanceof GitError) return null; throw e; }
};

/** Local branches that look finished: all their commits are in another branch, or their remote copy was deleted. `keep` are never listed. */
export const finished = async (repo: Target, keep: string[]): Promise<CleanupBranch[]> => {
  const refs = await readRefs(repo.path);
  const prefix = `refs/remotes/${repo.remote}/`;
  const live = repo.remote ? await namesOn(repo, repo.remote) : null;
  const locals = refs.filter((r) => r.ref.startsWith('refs/heads/') && !r.current && !r.worktree && !keep.includes(r.ref.slice(11)));
  const found = await Promise.all(locals.map(async (r): Promise<CleanupBranch | null> => {
    const name = r.ref.slice(11);
    const own = [r.ref, r.upstreamRef, repo.remote && `${prefix}${name}`];
    const gone = r.gone || !!(live && r.upstreamRef?.startsWith(prefix) && !live.has(`refs/heads/${r.upstreamRef.slice(prefix.length)}`));
    const { stdout } = await git(repo.path, ['for-each-ref', `--contains=${r.oid}`, '--format=%(refname)%00%(symref)', 'refs/heads', 'refs/remotes'], quiet);
    const others = stdout.split('\n').filter(Boolean).map((l) => l.split('\0')).filter(([ref, symref]) => !symref && !own.includes(ref)).map(([ref]) => ref.replace(/^refs\/(heads|remotes)\//, ''));
    const mergedInto = keep.find((n) => others.includes(n)) ?? others[0] ?? null;
    return mergedInto || gone ? { name, gone, mergedInto, date: r.date } : null;
  }));
  return found.filter((b) => !!b);
};
/** Deletes branches one by one. One that has to stay doesn't stop the others. */
export const deleteBranches = async (repo: Target, names: string[]): Promise<CleanupResult> => {
  const result: CleanupResult = { deleted: [], kept: [] };
  for (const name of names) {
    try { await deleteBranch(repo, name); result.deleted.push(name); } catch (e) { result.kept.push({ branch: name, message: messageOf(e) }); }
  }
  return result;
};
