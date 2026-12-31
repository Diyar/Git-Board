import { h, openDialog, asError, toast } from './ui.js';
import { mayPush } from './push.js';
import { store, uiOf, act, redrawAll, asSentences, describeRun, selectedIds } from './store.js';

type Kind = 'ok' | 'error' | 'skipped';
interface Outcome { id: string; lines: [kind: Kind, text: string][] }
const ONLY_PULL = '';

const updateOne = async (id: string, sequence: string): Promise<Outcome> => {
  const lines: Outcome['lines'] = [];
  const state = store.repos[id];
  if (state?.state !== 'ok') return { id, lines: [['skipped', 'Skipped: the folder is not available.']] };
  if (state.run?.status === 'conflict' || state.run?.status === 'resolving' || state.operation) return { id, lines: [['error', 'Not updated: a merge or other operation is unfinished here. Finish or stop it first.']] };
  try {
    if (state.branches.some((b) => b.upstreamRef?.startsWith('refs/remotes/') && !b.gone)) {
      const pulled = asSentences(await act(id, 'Pulling all branches', 'pullAll'));
      for (const text of pulled.good) lines.push(['ok', text]);
      for (const text of pulled.bad) lines.push(['error', text]);
    } else lines.push(['skipped', 'Nothing to pull: no branch is on a remote.']);
    const seq = store.config.repos[id].sequences.find((s) => s.name === sequence);
    if (sequence !== ONLY_PULL) {
      if (!seq) lines.push(['skipped', `No sequence named “${sequence}” here.`]);
      else if (seq.steps.every((s) => s.off)) lines.push(['skipped', `Every step of “${sequence}” is turned off.`]);
      else {
        const r = await act(id, 'Merging', 'runSequence', { steps: seq.steps, skipFetch: true });
        if (r && (r.status !== 'done' || r.changed.length)) uiOf(id).tab = 'merge'; // where it goes on
        if (!r) lines.push(['skipped', 'Merging was cancelled.']);
        else lines.push([r.status === 'done' ? 'ok' : 'error', `${sequence}: ${describeRun(r)}`]);
      }
    }
  } catch (e) { lines.push(['error', asError(e).message]); }
  return { id, lines };
};
/** Fetches, pulls every branch and runs a merge sequence in each ticked repo. Then one summary, from which everything merged can be pushed. */
export const updateEverything = async () => {
  const ids = selectedIds();
  const names = [...new Set(ids.flatMap((id) => store.config.repos[id].sequences.map((s) => s.name)))];
  const pick = h('select', {}, names.map((n) => h('option', { value: n }, n)), h('option', { value: ONLY_PULL }, 'None, only pull'));
  if (names.length > 1 && !(await openDialog({ title: 'Update everything', action: 'Update', body: [h('p', { class: 'soft' }, 'Fetches and pulls every branch in the ticked repos, then runs this sequence.'), h('label', { class: 'field' }, 'Sequence', pick)] }))) return;
  const results = await Promise.all(ids.map((id) => updateOne(id, pick.value)));
  const waiting = () => ids.flatMap((id) => { const run = store.repos[id]?.run; return run?.changed.length && run.status !== 'conflict' && run.status !== 'resolving' && store.config.repos[id].remote ? [{ id, branches: run.changed }] : []; });
  redrawAll();
  const ready = waiting();
  const push = await openDialog({ title: 'Update everything', cancel: 'Close', action: ready.length ? 'Push merged branches' : undefined, body: [
    h('ul', { class: 'results' }, results.map((r) => h('li', {}, h('b', {}, store.config.repos[r.id].name), r.lines.map(([kind, text]) => h('div', { class: kind }, h('span', {}, text)))))),
    ready.length > 0 && h('p', { class: 'soft' }, `Ready to push: ${ready.map((r) => `${r.branches.join(', ')} in ${store.config.repos[r.id].name}`).join('; ')}.`)] });
  if (!push || !(await mayPush(ready))) return;
  const pushed: string[] = [];
  // One at a time, because a protected branch may ask first.
  for (const { id } of ready) {
    try { const r = await act(id, 'Pushing', 'pushMerged'); if (r) pushed.push(`${r.pushed.join(', ')} in ${store.config.repos[id].name}`); } catch (e) { toast(`${store.config.repos[id].name}: ${asError(e).message}`, 'error'); }
  }
  if (pushed.length) toast(`Pushed ${pushed.join('; ')}.`);
};
