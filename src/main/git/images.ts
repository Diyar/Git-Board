import fs from 'node:fs/promises';
import path from 'node:path';
import { git } from './run';
import type { Images } from '../../shared/types';

const TYPES: Partial<Record<string, string>> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.bmp': 'bmp', '.ico': 'x-icon', '.avif': 'avif', '.svg': 'svg+xml' };
const MAX = 5_000_000;
const typeOf = (file: string) => TYPES[path.extname(file).toLowerCase()];
const asUrl = (type: string, data: Buffer) =>
  // A file kept in Git LFS is only a note here, not the picture.
  (data.length && data.length <= MAX && !data.subarray(0, 40).toString('latin1').startsWith('version https://git-lfs') ? `data:image/${type};base64,${data.toString('base64')}` : undefined);
/** A picture as it is in a commit, when it is there and not too large. */
const fromGit = async (repo: string, ref: string, file: string) => {
  const type = typeOf(file);
  if (!type) return undefined;
  const spec = `${ref}:${file}`;
  const size = await git(repo, ['cat-file', '-s', spec], { quiet: true, okCodes: [0, 128] });
  if (size.exitCode || Number(size.stdout) > MAX) return undefined;
  return asUrl(type, Buffer.from((await git(repo, ['cat-file', 'blob', spec], { quiet: true, binary: true })).stdout, 'latin1'));
};
const fromDisk = async (repo: string, file: string) => {
  const type = typeOf(file);
  const place = path.join(repo, file);
  const info = type && await fs.lstat(place).catch(() => null);
  return type && info && info.isFile() && info.size <= MAX ? asUrl(type, await fs.readFile(place)) : undefined;
};
/** A picture before and after a change, or undefined when the file is no picture. Without `after`, the file as it is on disk. */
export const imagesOf = async (repo: string, file: string, { before, after, from = file }: { before: string; after?: string; from?: string }): Promise<Images | undefined> => {
  if (!typeOf(file)) return undefined;
  const [old, now] = await Promise.all([fromGit(repo, before, from), after ? fromGit(repo, after, file) : fromDisk(repo, file)]);
  return old || now ? { before: old, after: now } : undefined;
};
