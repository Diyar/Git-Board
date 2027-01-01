import { h, ago, openDialog, toast } from './ui.js';
import { store, act, selectedIds } from './store.js';
import { isDiscarded } from './discarded.js';
import { inSelected } from './selected.js';
import { likeNewest } from './alike.js';

const MINUTES = 2 * 60_000;
/** Git writes “On main: name” or “WIP on main: id subject”. Without a name, only the time can tell which stashes belong together. */
const nameOf = (message: string) => /^On [^:]+: (.+)$/.exec(message)?.[1] ?? null;

/** Brings stashes back in several repos. Those made together with the newest one are ticked. */
export const restoreInEach = async () => {
  const rows = selectedIds().flatMap((id) => {
    const state = store.repos[id];
    const stashes = state?.state === 'ok' && !state.operation ? state.stashes.filter((s) => !isDiscarded(s)) : [];
    return stashes.length ? [{ id, stashes }] : [];
  });
  if (!rows.length) { toast('None of the ticked repos has a stash to restore.', 'error'); return; }
  const first = likeNewest(rows.flatMap((r) => r.stashes.map((s) => ({ id: r.id, at: new Date(s.date).getTime(), name: nameOf(s.message), stash: s }))), MINUTES);
  const shown = rows.map(({ id, stashes }) => {
    const match = first.find((f) => f.id === id)?.stash;
    return { id, on: h('input', { type: 'checkbox', checked: !!match }), pick: h('select', { 'aria-label': `Stash of ${store.config.repos[id].name}`, value: (match ?? stashes[0]).oid }, stashes.map((s) => h('option', { value: s.oid }, `${nameOf(s.message) ?? s.message}, ${ago(s.date)}`))) };
  });
  const ok = await openDialog({ title: 'Restore stashes in several repos', action: 'Restore', wide: true, body: [
    h('p', { class: 'soft' }, 'Brings the changes back and removes the stash. Where that would conflict, the stash is kept.'),
    h('ul', { class: 'each-repo' }, shown.map((r) => h('li', {}, h('label', { class: 'check' }, r.on, h('b', { dir: 'auto' }, store.config.repos[r.id].name)), r.pick)))],
  submit: () => { if (!shown.some((r) => r.on.checked)) throw new Error('Tick at least one repo.'); return true; } });
  if (!ok) return;
  const wanted = shown.filter((r) => r.on.checked);
  await inSelected('Restore stashes', async (id) => { await act(id, 'Restoring', 'stashPop', { oid: wanted.find((r) => r.id === id)!.pick.value }); return 'Changes restored'; }, wanted.map((r) => r.id));
};

/** Undoes the last action in several repos. Those where the newest action was done are ticked. */
export const undoInEach = async () => {
  const rows = selectedIds().flatMap((id) => { const undo = store.repos[id]?.state === 'ok' ? store.repos[id].undo : null; return undo ? [{ id, at: undo.at, name: undo.label, undo }] : []; });
  if (!rows.length) { toast('There is nothing to undo in the ticked repos.', 'error'); return; }
  const first = new Set(likeNewest(rows, MINUTES, true).map((r) => r.id));
  const shown = rows.map((r) => ({ ...r, on: h('input', { type: 'checkbox', checked: first.has(r.id) }) }));
  const ok = await openDialog({ title: 'Undo in several repos', action: 'Undo', body: [
    h('p', { class: 'soft' }, 'The branches go back to where they were. What a commit held stays in your files, and uncommitted work is never overwritten.'),
    h('ul', { class: 'each-repo' }, shown.map((r) => h('li', {}, h('label', { class: 'check' }, r.on, h('b', { dir: 'auto' }, store.config.repos[r.id].name)), h('span', { class: 'soft' }, `${r.undo.label} on ${r.undo.branches.slice(0, 4).join(', ')}${r.undo.branches.length > 4 ? ` and ${r.undo.branches.length - 4} more` : ''}, ${ago(new Date(r.at).toISOString())}`))))],
  submit: () => { if (!shown.some((r) => r.on.checked)) throw new Error('Tick at least one repo.'); return true; } });
  if (!ok) return;
  const wanted = shown.filter((r) => r.on.checked);
  await inSelected('Undo', async (id) => {
    const now = store.repos[id]?.state === 'ok' ? store.repos[id].undo : null;
    if (now?.at !== wanted.find((r) => r.id === id)!.at) throw new Error('Something else was done here meanwhile, so nothing was undone.');
    const r = await act(id, 'Undoing', 'undo', { confirmed: true });
    return r && `Undone on ${r.branches.join(', ')}`;
  }, wanted.map((r) => r.id));
};
