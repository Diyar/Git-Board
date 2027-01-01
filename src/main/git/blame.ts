import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './run';
import type { Blame, BlameCommit } from '../../shared/types';

const MAX_LINES = 5000;
const NOT_YET = /^0+$/;
/** Who last changed each line of a file, as it is now. Lines that are not committed yet have no commit. */
export const blame = async (repo: string, file: string): Promise<Blame> => {
  if (!fs.existsSync(path.join(repo, file))) return fail('NO_FILE', 'That file is no longer there, so its lines can’t be shown.');
  const { stdout } = await git(repo, ['--literal-pathspecs', 'blame', '--porcelain', '--', file], { quiet: true });
  if (stdout.includes('\0')) return fail('BINARY', 'This is not a text file, so it has no lines to show.');
  const commits: Record<string, BlameCommit> = {};
  const lines: Blame['lines'] = [];
  let oid = '';
  let date = 0;
  for (const row of stdout.split('\n')) {
    if (row.startsWith('\t')) { lines.push({ oid: NOT_YET.test(oid) ? null : oid, text: row.slice(1) }); continue; }
    const start = /^([0-9a-f]{40,64}) \d+ \d+/.exec(row);
    if (start) { oid = start[1]; continue; }
    const space = row.indexOf(' ');
    const [key, value] = [row.slice(0, space), row.slice(space + 1)];
    if (key === 'author') commits[oid] = { author: value, date: '', subject: '' };
    else if (key === 'author-time') { date = Number(value); commits[oid].date = new Date(date * 1000).toISOString(); } else if (key === 'summary') commits[oid].subject = value;
  }
  return { lines: lines.slice(0, MAX_LINES), commits, more: Math.max(0, lines.length - MAX_LINES) };
};
