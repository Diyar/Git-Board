import { git } from './run';
import type { PastSpot } from '../../shared/types';

const quiet = { quiet: true };
/**
 * Where a branch, or the user on any branch, was before, newest first. Git keeps these notes for some weeks, also about
 * commits that no branch has any more. Only reads: the way back is a new branch.
 */
export const pastOf = async (repo: string, branch: string | null): Promise<PastSpot[]> => {
  const ref = branch === null ? 'HEAD' : `refs/heads/${branch}`;
  const known = await git(repo, ['rev-parse', '-q', '--verify', '--end-of-options', `${ref}^{commit}`], { ...quiet, okCodes: [0, 1, 128] });
  if (known.exitCode) return []; // no commit yet
  const { stdout } = await git(repo, ['log', '-g', '-z', '--max-count=300', '--date=iso-strict', '--format=%H%x1f%gd%x1f%gs%x1f%s', ref, '--'], quiet);
  const spots = stdout.split('\0').filter(Boolean).map((row) => {
    const [oid, when, what, ...subject] = row.split('\x1f');
    return { oid, date: /@\{(.+)\}$/.exec(when)?.[1] ?? '', what, subject: subject.join(' ') };
  }).filter((s, i, all) => s.oid !== all[i - 1]?.oid).slice(0, 100);
  if (!spots.length) return [];
  const lost = new Set((await git(repo, ['rev-list', '--stdin'], { ...quiet, input: [...new Set(spots.map((s) => s.oid)), '--not', '--branches', '--remotes', '--tags', ''].join('\n') })).stdout.split('\n'));
  return spots.map((s) => ({ ...s, lost: lost.has(s.oid) }));
};
