import { git, fail } from './run';
import { readRefs } from './read';
import { catchUp, switchTo, switchToRemote, type Target } from './actions';

interface Wanted { number: number; branch: string; /** Where the host keeps the commits of a pull request from a fork, when it does. */ ref: string | null }
/** Gets the branch of a pull request and switches to it. One from a fork becomes a local branch of its own. */
export const checkOutRequest = async (repo: Target, { number, branch, ref }: Wanted, options: { stashFirst?: boolean } = {}) => {
  const { remote } = repo;
  if (!remote) return fail('NO_REMOTE', 'This repo has no remote.');
  const isFork = branch.startsWith('fork:');
  const find = async (name: string) => (await readRefs(repo.path)).find((r) => r.ref === name);
  if (!isFork) {
    await git(repo.path, ['fetch', '--prune', remote]);
    if (!(await find(`refs/remotes/${remote}/${branch}`))) fail('NO_BRANCH', `“${branch}” is not on the remote any more.`);
    const done = await find(`refs/heads/${branch}`) ? await switchTo(repo, branch, options) : await switchToRemote(repo, `${remote}/${branch}`, options);
    const result = await catchUp(repo, branch);
    return { ...done, diverged: result.status === 'diverged' };
  }
  if (!ref) return fail('FORK', 'This pull request comes from a fork, and its host doesn’t offer those commits here. Open its page instead.');
  const name = `pr-${number}`;
  const place = `refs/git-board/pull/${number}`; // kept apart from branches, and given up again below
  await git(repo.path, ['fetch', '--no-tags', remote, `+${ref}:${place}`]);
  try {
    const oid = (await git(repo.path, ['rev-parse', '--verify', `${place}^{commit}`], { quiet: true })).stdout.trim();
    const mine = await find(`refs/heads/${name}`);
    if (!mine) await git(repo.path, ['branch', '--no-track', name, oid]);
    const done = await switchTo(repo, name, options);
    if (!mine || mine.oid === oid) return { ...done, diverged: false };
    const ahead = (await git(repo.path, ['merge-base', '--is-ancestor', mine.oid, oid], { quiet: true, okCodes: [0, 1] })).exitCode === 0;
    if (ahead) await git(repo.path, ['merge', '--ff-only', oid]);
    return { ...done, diverged: !ahead };
  } finally { await git(repo.path, ['update-ref', '-d', place], { quiet: true }); }
};
