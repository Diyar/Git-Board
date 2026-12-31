import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const SKIP = new Set(['node_modules', 'build', 'dist', 'bin', 'obj', 'out', 'target', 'vendor', 'packages', 'windows', 'program files', 'appdata']);

/** Lists git repos at or below a folder, a few levels deep. Doesn't look inside a repo it found. */
const discover = async (root: string, depth = 4): Promise<string[]> => {
  let entries: Dirent[];
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  if (entries.some((e) => e.name === '.git')) return [root];
  if (depth === 0) return [];
  const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name.toLowerCase()));
  return (await Promise.all(folders.map((e) => discover(path.join(root, e.name), depth - 1)))).flat();
};
export { discover };
