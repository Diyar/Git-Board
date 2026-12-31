import { git, fail } from './run';
import type { WorkItem } from '../../shared/types';

const quiet = { quiet: true };
/** The user's own commits in any branch since a moment, newest first. Merges and copies of the same commit are left out. */
export const myWork = async (repo: string, since: string): Promise<WorkItem[]> => {
  const start = new Date(since);
  if (Number.isNaN(start.getTime())) fail('BAD_DATE', 'That is not a date.');
  const email = (await git(repo, ['config', '--get', 'user.email'], { ...quiet, okCodes: [0, 1] })).stdout.trim();
  if (!email) fail('NO_EMAIL', 'Git doesn’t know your email address in this repo (user.email), so your commits can’t be found.');
  const { stdout } = await git(repo, ['log', '-z', '--branches', '--remotes', '--no-merges', '--fixed-strings', '--regexp-ignore-case', `--author=<${email}>`,
    `--since=${start.toISOString()}`, '--format=%H%x1f%aI%x1f%s', '--'], quiet);
  const seen = new Set<string>();
  return stdout.split('\0').filter(Boolean).map((row) => { const [oid, date, ...subject] = row.split('\x1f'); return { oid, date, subject: subject.join(' ') }; })
    .filter((c) => { const key = `${c.date} ${c.subject}`; if (seen.has(key) || new Date(c.date) < start) return false; seen.add(key); return true; })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
};
