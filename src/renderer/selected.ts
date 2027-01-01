import { h, openDialog, asError, problemText } from './ui.js';
import { store, selectedIds } from './store.js';
import type { RepoState, RepoView } from '../shared/types.js';

export function skip(message: string): never { throw Object.assign(new Error(message), { skip: true }); }
export const usable = (s: RepoState | undefined): RepoView => (s?.state === 'ok' ? s : skip('Skipped: the folder is not available.'));
export const onBranch = (s: RepoState | undefined) => usable(s).head.branch ?? skip('Skipped: not on a branch.');

/** Does one thing in every ticked repo at the same time, then reports each result. */
export const inSelected = async (title: string, action: (id: string, state: RepoState | undefined) => Promise<string | false | null | undefined>, ids = selectedIds()) => {
  const rows = await Promise.all(ids.map(async (id) => {
    try { return [id, 'ok', (await action(id, store.repos[id])) || 'Cancelled'] as const; } catch (problem) { const e = asError(problem); return [id, e.skip ? 'skipped' : 'error', e.message] as const; }
  }));
  await openDialog({ title, cancel: 'Close', body: h('ul', { class: 'results' }, rows.map(([id, kind, text]) => h('li', { class: kind }, h('b', {}, store.config.repos[id].name), problemText(text)))) });
};
/** The copy of a branch on the remote that a repo fetches from. */
export const onRemoteOf = (id: string, state: RepoView, name: string) => state.remoteBranches.find((b) => b.remote === store.config.repos[id].remote && b.short === name);
/** Branch names of the ticked repos, those in most repos first, with how many have each. */
export const branchesOfSelected = ({ remote = false } = {}) => {
  const count = new Map<string, number>();
  for (const id of selectedIds()) {
    const state = store.repos[id];
    if (state?.state !== 'ok') continue;
    const names = new Set([...state.branches.map((b) => b.name), ...(remote ? state.remoteBranches.filter((b) => b.remote === store.config.repos[id].remote).map((b) => b.short) : [])]);
    for (const name of names) count.set(name, (count.get(name) ?? 0) + 1);
  }
  const of = selectedIds().length;
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => ({ name, label: n === of ? name : `${name} (in ${n} of ${of})` }));
};
