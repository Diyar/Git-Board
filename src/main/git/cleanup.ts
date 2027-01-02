import { git, GitError, messageOf } from './run';
import { readRefs } from './read';
import { withScratch } from './forecast';
import { deleteBranch, type Target } from './actions';
import type { CleanupBranch, CleanupResult, Ref } from '../../shared/types';

const quiet = { quiet: true };
/** The branch names a remote has right now, or null when it can't be reached. Doesn't change what was fetched. */
const namesOn = async (repo: Target, remote: string) => {
  try {
    const { stdout } = await git(repo.path, ['ls-remote', '--heads', '--', remote], quiet);
    return new Set(stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[1]));
  } catch (e) { if (e instanceof GitError) return null; throw e; }
};

/**
 * A branch that has every change of this one in commits of its own, as after a squash or rebase merge, or null.
 * Looks at the `keep` branches and the remote's default one, because that is where finished work goes.
 */
export const copiedInto = async (repo: Target, branch: Ref, keep: string[], refs: Ref[]): Promise<string | null> => {
  const defaults = refs.map((r) => r.symref).filter(Boolean);
  const nameOf = (r: Ref) => r.ref.replace(/^refs\/(heads|remotes)\//, '');
  const all = refs.filter((r) => !r.symref && r.ref !== branch.ref && r.ref !== branch.upstreamRef && (keep.includes(nameOf(r)) || defaults.includes(r.ref) || keep.some((k) => r.ref === `refs/remotes/${repo.remote}/${k}`)));
  const targets = all.filter((r, i) => all.findIndex((x) => x.oid === r.oid) === i);
  if (!targets.length) return null;
  return withScratch(repo.path, async (env) => {
    const ask = async (args: string[], okCodes = [0]) => (await git(repo.path, args, { ...quiet, okCodes, env })).stdout.trim();
    /** Whether the target has a commit with the same changes for each commit of `tip` that it lacks. */
    const hasAll = async (target: string, tip: string) => { const lines = (await ask(['cherry', target, tip])).split('\n').filter(Boolean); return lines.length > 0 && lines.every((l) => l.startsWith('- ')); };
    for (const t of targets) {
      const base = await ask(['merge-base', t.oid, branch.oid], [0, 1]);
      if (!base) continue;
      // Cherry leaves out merges, so a branch with one is only judged as a whole.
      const hasMerges = !!(await ask(['rev-list', '--merges', '--max-count=1', branch.oid, `^${t.oid}`]));
      if (!hasMerges && await hasAll(t.oid, branch.oid)) return nameOf(t);
      const whole = await ask(['commit-tree', '-p', base, '-m', 'squashed', `${branch.oid}^{tree}`]);
      if (await hasAll(t.oid, whole)) return nameOf(t);
    }
    return null;
  });
};

/** Local branches that look finished: all their commits or changes are in another branch, or their remote copy was deleted. `keep` are never listed. */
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
    const copied = mergedInto ? null : await copiedInto(repo, r, keep, refs);
    return mergedInto || copied || gone ? { name, gone, mergedInto, copiedInto: copied, date: r.date } : null;
  }));
  return found.filter((b) => !!b);
};
/** Deletes branches one by one. One that has to stay doesn't stop the others. */
export const deleteBranches = async (repo: Target, names: string[], keep: string[] = []): Promise<CleanupResult> => {
  const result: CleanupResult = { deleted: [], kept: [] };
  const isCopied = async (branch: Ref) => !!(await copiedInto(repo, branch, keep, await readRefs(repo.path)));
  for (const name of names) {
    try { await deleteBranch(repo, name, { isCopied }); result.deleted.push(name); } catch (e) { result.kept.push({ branch: name, message: messageOf(e) }); }
  }
  return result;
};
