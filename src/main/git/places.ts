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

/** Copies one commit onto another branch. If it would conflict, nothing changes and the files are named. */
const bring = async (repo: Target, oid: string, name: string): Promise<BringResult> => {
  const found = (await readRefs(repo.path)).find((r) => r.ref === `refs/heads/${name}`) ?? fail('NO_BRANCH', `There is no local branch named “${name}”.`);
  const branch = { ...found, name };
  const commit = await readCommit(repo, oid);
  if (commit.parents.length > 1) fail('IS_MERGE', 'This is a merge, not a single change. Merge the branch instead.');
  if (!commit.parents.length) fail('IS_FIRST', 'The first commit of a repo can’t be copied to another branch.');
  const already = (): never => fail('ALREADY', `“${name}” already has this change.`);
  const contained = await git(repo.path, ['merge-base', '--is-ancestor', oid, branch.oid], { ...quiet, okCodes: [0, 1] });
  if (contained.exitCode === 0 || await hasCopy(repo, branch.oid, oid, commit.parents[0])) already();

  const merged = await git(repo.path, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', `--merge-base=${commit.parents[0]}`, branch.oid, oid], { okCodes: [0, 1] });
  const [tree, ...files] = merged.stdout.split('\0').filter(Boolean);
  if (merged.exitCode === 1) return { status: 'conflict', branch: name, files: [...new Set(files)] };
  if (tree === (await git(repo.path, ['rev-parse', `${branch.oid}^{tree}`], quiet)).stdout.trim()) already();

  if (branch.current) {
    const gitDir = await gitDirOf(repo.path);
    if (readOperation(gitDir)) fail('BUSY', 'Another merge or rebase is in progress in this repo. Finish it first.');
    try { await git(repo.path, ['cherry-pick', oid]); } catch (e) {
      if (readOperation(gitDir) === 'cherry-pick') await git(repo.path, ['cherry-pick', '--abort']);
      throw e;
    }
  } else {
    const sign = (await configValue(repo, 'commit.gpgsign', '--bool')) === 'true' ? ['-S'] : [];
    const made = await git(repo.path, ['commit-tree', ...sign, '-p', branch.oid, '-F', '-', tree],
      { input: `${commit.message}\n`, env: { GIT_AUTHOR_NAME: commit.name, GIT_AUTHOR_EMAIL: commit.email, GIT_AUTHOR_DATE: `@${commit.date}` } });
    await moveBranch(repo, branch, made.stdout.trim(), `cherry-pick: ${commit.message.split('\n')[0]}`);
  }
  return { status: 'brought', branch: name };
};
export { places, bring };
