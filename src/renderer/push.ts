import { h, ago, plural, openDialog } from './ui.js';
import { store, api, run } from './store.js';
import type { PushPreview } from '../shared/types.js';

/** Shows what is about to go out and asks whether to push. Skipped when there is nothing to show, or nothing wrong and the user only wants to see problems. */
export const mayPush = async (targets: { id: string; branches: string[] }[]) => {
  const wanted = targets.flatMap(({ id, branches }) => branches.map((branch) => ({ id, branch })));
  let found: { id: string; p: PushPreview }[];
  try { found = await Promise.all(wanted.map(async ({ id, branch }) => ({ id, p: await api('pushPreview', { repoId: id, branch }) }))); } catch { return true; } // the push itself says what is wrong
  const shown = found.filter(({ p }) => p.count || p.isNew || p.behind);
  const warned = shown.some(({ p }) => p.warnings.length);
  if (!shown.length || (store.config.prefs.pushReview === 'problems' && !warned && !shown.some(({ p }) => p.behind))) return true;
  const section = ({ id, p }: { id: string; p: PushPreview }) => h('section', { class: 'outgoing' },
    h('h3', { dir: 'auto' }, `${p.branch}${targets.length > 1 || store.config.workspaces.length ? `, ${store.config.repos[id].name}` : ''}`),
    p.behind > 0 && h('p', { class: 'notice stuck' }, `The remote has ${plural(p.behind, 'commit')} you don’t have, so it will refuse this push. Pull first.`),
    p.warnings.length > 0 && h('div', { class: 'notice stuck' }, h('p', {}, 'Check this before it leaves your computer:'), h('ul', {}, p.warnings.slice(0, 12).map((w) => h('li', { dir: 'auto' }, `${w.path}: ${w.text}`)), p.warnings.length > 12 && h('li', {}, `and ${p.warnings.length - 12} more`))),
    p.isNew && h('p', { class: 'soft' }, p.count ? 'New on the remote.' : 'New on the remote. All its commits are already there.'),
    p.count > 0 && h('details', { open: shown.length < 3 }, h('summary', {}, plural(p.count, 'commit')), h('ul', { class: 'commits' }, p.commits.map((c) => h('li', {}, h('div', { class: `commit-row${c.parents.length > 1 ? ' merge' : ''}`, title: c.oid }, h('span', { class: 'subject', dir: 'auto' }, c.subject), h('span', { class: 'soft' }, `${c.author}, ${ago(c.date)}`)))), p.count > p.commits.length && h('li', { class: 'empty' }, `and ${p.count - p.commits.length} older ones`))),
    p.files.length > 0 && h('details', {}, h('summary', {}, plural(p.files.length, 'changed file')), h('ul', { class: 'file-list' }, p.files.slice(0, 300).map((f) => h('li', { class: 'path', dir: 'auto' }, f.path)), p.files.length > 300 && h('li', { class: 'empty' }, `and ${p.files.length - 300} more`))));
  return !!(await openDialog({ title: shown.length > 1 ? `Push ${shown.length} branches` : 'Push', wide: true, action: warned ? 'Push anyway' : 'Push', danger: warned, body: shown.map(section) }));
};
export const pushBranch = async (id: string, branch: string) => (await mayPush([{ id, branches: [branch] }])) ? run(id, 'Pushing', 'push', { branch }, `Pushed ${branch}.`) : undefined;
export const pushMerged = async (id: string) => {
  const branches = store.repos[id]?.run?.changed ?? [];
  if (await mayPush([{ id, branches }])) await run(id, 'Pushing', 'pushMerged', {}, (v) => `Pushed ${v.pushed.join(', ')}.`);
};
