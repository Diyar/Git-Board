import { git } from './run';
import { parseNames } from './read';
import type { FileCommit } from '../../shared/types';

const quiet = { quiet: true };
/** Commits that changed one file, newest first, following it through renames. `path` is its name at that moment. */
export const fileHistory = async (repo: string, file: string, skip = 0, limit = 50): Promise<FileCommit[]> => {
  const born = await git(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { ...quiet, okCodes: [0, 1] });
  if (born.exitCode) return [];
  // --follow only takes a plain path, so special characters are switched off for the whole command. Skipping is done here: git counts it before following.
  const { stdout } = await git(repo, ['--literal-pathspecs', 'log', '--follow', '-M', '-z', '--name-status', `--max-count=${skip + limit}`, '--format=%x1e%H%x1f%P%x1f%an%x1f%cI%x1f%s', '--', file], quiet);
  return stdout.split('\x1e').slice(1 + skip).flatMap((row) => {
    const end = row.indexOf('\0');
    const [oid, parents, author, date, ...subject] = row.slice(0, end).split('\x1f');
    const [change] = parseNames(row.slice(end + 1).replace(/^\n/, ''));
    return change ? [{ oid, parents: parents.split(' ').filter(Boolean), author, date, subject: subject.join(' '), path: change.path, from: change.from, kind: change.kind }] : [];
  });
};
export const listFiles = async (repo: string) => [...new Set((await git(repo, ['ls-files', '-z'], quiet)).stdout.split('\0').filter(Boolean))];
