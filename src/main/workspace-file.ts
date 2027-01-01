import fs from 'node:fs';
import path from 'node:path';
import { git, fail } from './git/run';
import { folderFor, withoutLogin } from './git/clone';
import { readRefs } from './git/read';
import { parse } from './pull-request';
import { samePath } from './config';
import type { RepoConfig, SharedRepo, SharedWorkspace, Step } from '../shared/types';

/** A workspace to hand to someone else: where its repos come from and how they are set up, without anything about this computer. */
const KIND = 'git-board-workspace';
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 2000;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isBranch = (v: unknown): v is string => isText(v) && /^refs\/(heads|remotes)\/[^\s~^:?*[\\]+$/.test(v) && !v.includes('..');

export const shareRepo = (repo: RepoConfig, address: string): SharedRepo => ({
  name: repo.name, address: withoutLogin(address), remote: repo.remote ?? 'origin', protected: repo.protected,
  sequences: repo.sequences.map(({ name, steps }) => ({ name, steps })),
});
export const writeShared = (file: string, shared: SharedWorkspace) => fs.writeFileSync(file, `${JSON.stringify({ kind: KIND, version: 1, ...shared }, null, 2)}\n`);
/** Reads a file that anyone may have made, so only what is understood is taken from it. */
export const readShared = (file: string): SharedWorkspace => {
  const wrong = () => fail('BAD_FILE', 'This is not a Git Board workspace file. To bring in exported settings, use Import settings.');
  if (fs.statSync(file).size > 5_000_000) wrong();
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { wrong(); }
  if (!isObject(raw) || raw.kind !== KIND) return wrong();
  if (raw.version !== 1) fail('NEWER_FILE', 'This file was made by a newer Git Board. Update first.');
  const repos = listOf(raw.repos).filter(isObject).flatMap((r): SharedRepo[] => {
    if (!isText(r.address) || r.address.startsWith('-') || /[\r\n]/.test(r.address) || !folderFor(r.address)) return [];
    const sequences = listOf(r.sequences).filter(isObject).flatMap((s) => {
      const steps = listOf(s.steps).filter(isObject).flatMap((x): Step[] => (isBranch(x.from) && isBranch(x.into) ? [{ from: x.from, into: x.into, ...(x.off === true && { off: true }) }] : []));
      return isText(s.name) && steps.length ? [{ name: s.name, steps }] : [];
    });
    return [{ name: isText(r.name) ? r.name : folderFor(r.address)!, address: r.address, remote: isText(r.remote) ? r.remote : 'origin', protected: listOf(r.protected).filter(isText), sequences }];
  });
  if (!repos.length) fail('EMPTY_FILE', 'This file names no repos.');
  return { name: isText(raw.name) ? raw.name : 'Workspace', repos: repos.slice(0, 200) };
};

/** One form for the addresses of a repo, whether over https or SSH. */
const placeOf = (address: string) => { const at = parse(address.trim()); return at ? `${at.host}/${at.path}`.toLowerCase() : path.resolve(address.trim()).replace(/\.git$/i, '').toLowerCase(); };
export const sameAddress = (a: string, b: string) => placeOf(a) === placeOf(b);
/** The folder a clone would go to, when this very repo is there already. Null when nothing is, or something else. */
export const alreadyAt = async (folder: string, address: string) => {
  const place = path.join(folder, folderFor(address) ?? '');
  if (!fs.existsSync(path.join(place, '.git'))) return null;
  try {
    const top = (await git(place, ['rev-parse', '--show-toplevel'], { quiet: true })).stdout.trim();
    if (!samePath(top, place)) return null;
    const names = (await git(place, ['remote'], { quiet: true })).stdout.split('\n').filter(Boolean);
    for (const name of names) if (sameAddress((await git(place, ['remote', 'get-url', name], { quiet: true })).stdout, address)) return place;
  } catch { /* not a repo that can be used */ }
  return null;
};
/** Sequences as they fit here: with the name of this clone's remote, and with the local branches they need, which a fresh clone doesn't have yet. */
export const fitSequences = async (repo: string, remote: string | null, shared: SharedRepo) => {
  const fit = (ref: string) => (remote && ref.startsWith(`refs/remotes/${shared.remote}/`) ? `refs/remotes/${remote}/${ref.slice(`refs/remotes/${shared.remote}/`.length)}` : ref);
  const sequences = shared.sequences.map((s) => ({ name: s.name, steps: s.steps.map((x) => ({ ...x, from: fit(x.from), into: fit(x.into) })) }));
  const refs = new Set((await readRefs(repo)).map((r) => r.ref));
  for (const ref of new Set(sequences.flatMap((s) => s.steps.flatMap((x) => [x.from, x.into])))) {
    const name = ref.startsWith('refs/heads/') ? ref.slice(11) : '';
    if (name && !refs.has(ref) && refs.has(`refs/remotes/${remote}/${name}`)) await git(repo, ['branch', '--track', '--', name, `refs/remotes/${remote}/${name}`]);
  }
  return sequences;
};
