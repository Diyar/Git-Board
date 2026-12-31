import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './run';

/** The folder name git would choose: the last part of the address, without `.git`. */
export const folderFor = (address: string) => {
  const name = address.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '').split(/[\\/:]/).at(-1) ?? '';
  let plain = name;
  try { plain = decodeURIComponent(name); } catch { /* use it as it is */ }
  return /^\.{0,2}$/.test(plain) || /[<>:"/\\|?*\u0000-\u001f]/.test(plain) ? null : plain;
};
/** An address to share: without the user name or password some web addresses carry. */
export const withoutLogin = (address: string) => address.replace(/^(https?:\/\/)[^/@]*@/i, '$1');

/** Clones into a new folder inside `parent`. A folder that already holds something is never touched. */
export const clone = async (address: string, parent: string) => {
  const from = String(address ?? '').trim();
  if (!from || from.startsWith('-') || /[\r\n]/.test(from)) fail('BAD_ADDRESS', 'That is not the address of a repo.');
  const name = folderFor(from) ?? fail('BAD_ADDRESS', `“${withoutLogin(from)}” doesn't end in the name of a repo.`);
  if (!fs.existsSync(parent)) fail('NO_FOLDER', `The folder ${parent} was not found.`);
  const folder = path.join(parent, name);
  const isNew = !fs.existsSync(folder);
  if (!isNew && fs.readdirSync(folder).length) fail('EXISTS', `There is already a folder ${folder}. If it is this repo, use Add repos.`);
  try { await git(parent, ['clone', '--', from, folder], { timeout: 60 * 60_000 }); } catch (e) {
    if (isNew) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); // half a clone, made just now
    throw e;
  }
  return folder;
};
