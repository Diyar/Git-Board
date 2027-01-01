import { git, fail } from './run';
import { readRefs, gitDirOf, readOperation } from './read';
import { moveBranch, type Target } from './actions';
import { configValue } from './sequence';
import type { BringResult, Places, PlaceStatus } from '../../shared/types';

const quiet = { quiet: true };
const readCommit = async (repo: Target, oid: string) => {
  const { stdout } = await git(repo.path, ['show', '-s', '--date=raw', '--format=%P%x00%an%x00%ae%x00%ad%x00%B', oid], quiet);
  const [parents, name, email, date, ...message] = stdout.split('\0');
  return { parents: parents.split(' ').filter(Boolean), name, email, date, message: message.join('\0').trim() };
};
/** True when the branch has a different commit that makes the same change, such as a cherry-picked one. */
const hasCopy = async (repo: Target, tip: string, oid: string, parent?: string) =>
  (await git(repo.path, ['cherry', tip, oid, ...(parent ? [parent] : [])], quiet)).stdout.split('\n').some((l) => l === `- ${oid}`);

/** Where a commit is: per local branch 'has', 'copy', 'remote' (only its remote copy has it) or 'missing'. */
const places = async (repo: Target, oid: string): Promise<Places> => {
  const [refs, commit, containing] = await Promise.all([readRefs(repo.path), readCommit(repo, oid),
    git(repo.path, ['for-each-ref', `--contains=${oid}`, '--format=%(refname)', 'refs/heads', 'refs/remotes'], quiet)]);
  const has = new Set(containing.stdout.split('\n').filter(Boolean));
  const locals = refs.filter((r) => r.ref.startsWith('refs/heads/'));
  const local = await Promise.all(locals.map(async (r) => {
    let status: PlaceStatus = 'missing';
    if (has.has(r.ref)) status = 'has';
    else if (r.upstreamRef && has.has(r.upstreamRef)) status = 'remote';
    else if (commit.parents.length < 2 && await hasCopy(repo, r.oid, oid, commit.parents[0])) status = 'copy';
    return { name: r.ref.slice(11), status };
  }));
  const tracked = new Set(locals.map((r) => r.upstreamRef));
  const remoteOnly = refs.filter((r) => r.ref.startsWith('refs/remotes/') && !r.symref && has.has(r.ref) && !tracked.has(r.ref)).map((r) => r.ref.slice(13));
  return { local, remoteOnly, isMerge: commit.parents.length > 1 };
};

/** What bringing these commits to a branch comes down to: the ones it doesn't have yet, oldest first. */
const toBring = async (repo: Target, oids: string[], name: string) => {
  if (!oids.length) fail('NO_COMMIT', 'Choose at least one commit.');
  if (oids.length > 100) fail('TOO_MANY', 'That is more than 100 commits. Merge the branch instead.');
  const found = (await readRefs(repo.path)).find((r) => r.ref === `refs/heads/${name}`) ?? fail('NO_BRANCH', `There is no local branch named “${name}”.`);
  const branch = { ...found, name };
  const commits = new Map(await Promise.all(oids.map(async (oid) => [oid, await readCommit(repo, oid)] as const)));
  for (const { parents } of commits.values()) {
    if (parents.length > 1) fail('IS_MERGE', 'This is a merge, not a single change. Merge the branch instead.');
    if (!parents.length) fail('IS_FIRST', 'The first commit of a repo can’t be copied to another branch.');
  }
  const already = (): never => fail('ALREADY', `“${name}” already has ${commits.size > 1 ? 'these changes' : 'this change'}.`);
  const order = (await git(repo.path, ['rev-list', '--topo-order', '--reverse', ...commits.keys(), `^${branch.oid}`], quiet)).stdout.split('\n').filter((oid) => commits.has(oid));
  const copied = await Promise.all(order.map((oid) => hasCopy(repo, branch.oid, oid, commits.get(oid)!.parents[0])));
  const todo = order.filter((_, i) => !copied[i]);
  return todo.length ? { branch, commits, todo, already } : already();
};
/** Copies commits onto another branch, all of them or none. If one would conflict, nothing changes and the files are named. */
const bring = async (repo: Target, chosen: string | string[], name: string): Promise<BringResult> => {
  const { branch, commits, todo, already } = await toBring(repo, [chosen].flat(), name);
  const sign = !branch.current && (await configValue(repo, 'commit.gpgsign', '--bool')) === 'true' ? ['-S'] : [];
  const treeOf = async (oid: string) => (await git(repo.path, ['rev-parse', `${oid}^{tree}`], quiet)).stdout.trim();
  const brought: string[] = [];
  let tip = branch.oid;
  let before = await treeOf(tip);
  for (const oid of todo) {
    const commit = commits.get(oid)!;
    const merged = await git(repo.path, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${commit.parents[0]}`, tip, oid], { okCodes: [0, 1] });
    const [tree, ...files] = merged.stdout.split('\0').filter(Boolean);
    if (merged.exitCode === 1) return { status: 'conflict', branch: name, files: [...new Set(files)] };
    if (tree === before) continue; // nothing of it is new here
    before = tree;
    brought.push(oid);
    if (branch.current && oid === todo.at(-1)) break; // the real commits are made below
    tip = (await git(repo.path, ['commit-tree', ...sign, '-p', tip, '-F', '-', tree],
      { input: `${commit.message}\n`, env: { GIT_AUTHOR_NAME: commit.name, GIT_AUTHOR_EMAIL: commit.email, GIT_AUTHOR_DATE: `@${commit.date}` } })).stdout.trim();
  }
  if (!brought.length) already();

  if (branch.current) {
    const gitDir = await gitDirOf(repo.path);
    if (readOperation(gitDir)) fail('BUSY', 'Another merge or rebase is in progress in this repo. Finish it first.');
    try { await git(repo.path, ['cherry-pick', ...brought]); } catch (e) {
      // With several commits, git may have made some of them before it stopped.
      if (readOperation(gitDir) === 'cherry-pick' || brought.length > 1) await git(repo.path, ['cherry-pick', '--abort'], { okCodes: [0, 1, 128] });
      throw e;
    }
  } else await moveBranch(repo, branch, tip, `cherry-pick: ${brought.length > 1 ? `${brought.length} commits` : commits.get(brought[0])!.message.split('\n')[0]}`);
  return { status: 'brought', branch: name, count: brought.length };
};
export { places, bring, toBring };
