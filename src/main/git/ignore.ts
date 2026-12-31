import fs from 'node:fs/promises';
import path from 'node:path';
import { fail } from './run';
import type { Target } from './actions';
import type { IgnoreWhat } from '../../shared/types';

const plain = (text: string) => text.replace(/[\\*?[]/g, '\\$&').replace(/ $/, '\\ ');
/** The .gitignore line for a new file: only that file, its folder, or every file that ends the same. */
export const ignoreLine = (file: string, what: IgnoreWhat): string | null => {
  const folder = path.posix.dirname(file);
  const ending = path.posix.extname(file);
  if (what === 'file') return `/${plain(file)}`;
  if (what === 'folder') return folder === '.' ? null : `/${plain(folder)}/`;
  return ending.length > 1 ? `*${plain(ending)}` : null;
};
/** Adds a line to the .gitignore at the top of the repo, in the line endings it already uses. */
export const ignore = async (repo: Target, file: string, what: IgnoreWhat) => {
  const line = ignoreLine(file, what) ?? fail('NO_PATTERN', 'This file can only be ignored by its own name.');
  const place = path.join(repo.path, '.gitignore');
  const text = await fs.readFile(place, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return ''; throw e; });
  const end = text.includes('\r\n') ? '\r\n' : '\n';
  if (!text.split(/\r?\n/).includes(line)) await fs.appendFile(place, `${text && !text.endsWith('\n') ? end : ''}${line}${end}`);
  return { status: 'ignored' as const, line };
};
