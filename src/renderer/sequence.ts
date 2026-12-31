import { h, button, openDialog, ask, asError, toast, plural, type Child } from './ui.js';
import { store, uiOf, repoIds, api, run, report, merge, resolveRun, loadConfig, refresh, redraw } from './store.js';
import { pushMerged } from './push.js';
import { dragHandle } from './drag.js';
import { chosenIndex, freeName, summary } from './sequence-choice.js';
import type { Branch, RepoView, Sequence, Step, StepForecast, StepPreview, StepResult, ApiArgs } from '../shared/types.js';

const short = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '');
const LABELS: Record<StepResult['status'], string> = { 'up-to-date': 'Up to date', merged: 'Merged', 'fast-forward': 'Merged', running: 'Merging', conflict: 'Conflict', failed: 'Stopped here', aborted: 'Stopped here', skipped: 'Skipped' };
const TONE: Record<StepResult['status'], string> = { 'up-to-date': 'clear', merged: 'done', 'fast-forward': 'done', running: 'waiting', conflict: 'stuck', failed: 'stuck', aborted: 'stuck', skipped: 'off' };
/** How one step looks: its tone, its text and the files expected to conflict. */
type Told = [tone: string, text: string, files?: string[]];
const describe = (p: StepPreview | undefined, ahead: StepForecast | undefined): Told => {
  if (!p) return ['clear', ''];
  if (p.missing) return ['stuck', `No branch “${p.missing}”`];
  const files = ahead?.files ?? [];
  if (files.length && (p.count || p.waits)) return ['waiting warn', `${p.count ? `${plural(p.count, 'commit')} to merge` : 'After the step above'}, conflict expected in ${plural(files.length, 'file')}`, files];
  if (p.waits) return ['waiting', 'After the step above'];
  return p.count ? ['waiting', `${plural(p.count, 'commit')} to merge`] : ['clear', 'Up to date'];
};

/** The sequence as a line: branches are stops, each merge is the track between two stops. */
const line = (steps: Step[], tell: (i: number) => Told, toggle: false | undefined | ((step: Step, i: number) => Child)) => {
  const stops: HTMLElement[] = [];
  steps.forEach((s, i) => {
    if (i === 0 || steps[i - 1].into !== s.from) stops.push(h('li', { class: `stop${i ? ' apart' : ''}` }, h('b', { dir: 'auto' }, short(s.from))));
    const [tone, text, files] = tell(i);
    stops.push(h('li', { class: `track ${tone}` },
      h('div', { class: 'track-head' }, h('span', {}, text), toggle && toggle(s, i)), files && h('ul', { class: 'expected' }, files.slice(0, 6).map((f) => h('li', { dir: 'auto' }, f)), files.length > 6 && h('li', {}, `and ${files.length - 6} more`))), h('li', { class: 'stop' }, h('b', { dir: 'auto' }, short(s.into))));
  });
  return h('ol', { class: 'line' }, stops);
};
/** Turns one step on or off. The board changes at once; a failed save puts it back. */
const setStep = async (id: string, step: Step, on: boolean) => {
  if (on) delete step.off; else step.off = true;
  redraw(id);
  try { await api('saveSequences', { repoId: id, sequences: store.config.repos[id].sequences }); } catch (e) { toast(asError(e).message, 'error'); await loadConfig(); }
  await refresh(id);
  redraw(id);
};
/** Shows another sequence and remembers it for this repo. */
export const chooseSequence = async (id: string, at: number) => {
  const repo = store.config.repos[id];
  const chosen = repo.sequences.at(at)?.id;
  if (!chosen || chosen === repo.sequence) return;
  repo.sequence = chosen;
  redraw(id);
  try { await api('chooseSequence', { repoId: id, sequence: chosen }); } catch (e) { toast(asError(e).message, 'error'); await loadConfig(); redraw(id); }
};
const sameSteps = (a: Step[], b: Step[]) => JSON.stringify(a) === JSON.stringify(b);

export const runNotice = (id: string, state: RepoView) => {
  const { run: r } = state;
  if (!r) return null;
  const files = state.changes.filter((c) => c.kind === 'conflict');
  const into = short(r.steps[r.index]?.into ?? '');
  if (r.status === 'conflict') {
    return h('div', { class: 'notice stuck' },
      h('p', {}, `Merging ${short(r.steps[r.index].from)} into ${into} has conflicts. Nothing in ${into} was changed yet.`),
      h('ul', { class: 'files' }, (r.results[r.index].files ?? []).map((f) => h('li', { dir: 'auto' }, f))),
      h('div', { class: 'row' },
        button(`Switch to ${into} and resolve`, () => report(resolveRun(id), 'Merge started. The conflicts are listed under Changes.').then(() => { uiOf(id).tab = 'changes'; redraw(id); }), { class: 'primary' }),
        button('Stop here', () => run(id, 'Stopping', 'abortRun'))));
  }
  if (r.status === 'resolving') {
    return h('div', { class: 'notice stuck' },
      h('p', {}, files.length ? `${plural(files.length, 'file')} left to resolve. Use “Fix with AI” under Changes, or fix in your editor and click “Mark resolved”.` : 'All conflicts are resolved.'),
      h('div', { class: 'row' },
        button('Continue', async () => { const v = await run(id, 'Continuing', 'continueRun'); if (v) { uiOf(id).tab = 'merge'; redraw(id); toast(v.status === 'done' ? 'Sequence finished.' : v.message || 'Stopped at the next conflict.', v.status === 'done' ? 'ok' : 'error'); } }, { class: 'primary', disabled: files.length > 0 }),
        button('Stop merge', async () => {
          if (await ask({ title: 'Stop this merge?', message: `${into} goes back to how it was. Conflict fixes made so far are lost.`, action: 'Stop merge', danger: true })) run(id, 'Stopping', 'abortRun');
        })));
  }
  return h('div', { class: `notice ${r.status === 'done' ? 'done' : 'stuck'}` },
    h('p', {}, r.message || `Merged and ready to push: ${r.changed.join(', ')}.`),
    r.message && r.changed.length > 0 && h('p', {}, `Merged and not pushed yet: ${r.changed.join(', ')}.`),
    h('div', { class: 'row' },
      r.changed.length > 0 && store.config.repos[id].remote && button('Push merged', () => pushMerged(id), { class: 'primary' }),
      button('Dismiss', () => run(id, 'Closing', 'dismissRun'))));
};

export const sequencePanel = (id: string, state: RepoView) => {
  const repo = store.config.repos[id];
  const at = chosenIndex(repo);
  const seq = repo.sequences.at(at); // none when the repo has no sequence yet
  const live = store.progress[id] ?? state.run;
  const busy = !!store.busy[id];
  const locked = state.run?.status === 'conflict' || state.run?.status === 'resolving';
  const showing = live && (!seq || locked || sameSteps(live.steps, seq.steps) || store.progress[id]);
  const steps = showing ? live.steps : seq?.steps;
  // A paused run, or one that isn't the chosen sequence, shows its own steps: those can't be switched.
  const toggle = seq && !locked && (!showing || sameSteps(live.steps, seq.steps)) && ((s: Step, i: number) => h('input', { type: 'checkbox', role: 'switch', checked: !s.off, disabled: busy,
    title: s.off ? 'Turn this step on' : 'Skip this step', 'aria-label': `Merge ${short(s.from)} into ${short(s.into)}`, 'data-key': `step-${i}`, onchange: (e) => setStep(id, seq.steps[i], e.target.checked) }));
  const tell = (i: number): Told => {
    if (steps?.[i].off) return ['off', 'Turned off, will be skipped'];
    const now = state.previews?.[at]?.[i];
    const ahead = store.forecast[id]?.[at]?.[i];
    if (showing && live.status === 'done' && (now?.count || now?.waits || now?.missing)) return describe(now, ahead); // newer work since that run
    const result = showing && live.results[i];
    if (result) return [TONE[result.status], LABELS[result.status]];
    if (showing && live.status !== 'done') return ['waiting', 'Not started'];
    return describe(now, ahead);
  };
  // While a run is going or stopped, its own sequence is the one marked.
  const fixed = locked || !!store.progress[id];
  const marked = fixed && live && !(seq && sameSteps(live.steps, seq.steps)) ? repo.sequences.findIndex((s) => sameSteps(live.steps, s.steps)) : at;
  const choice = (s: Sequence, i: number) => {
    const [tone, text] = summary(s.steps, state.previews?.[i], store.forecast[id]?.[i]);
    return h('label', { class: 'choice' },
      h('input', { type: 'radio', name: `sequence-${id}`, checked: i === marked, disabled: fixed, 'data-key': `seq-${i}`, onchange: () => chooseSequence(id, i) }),
      h('b', { dir: 'auto' }, s.name), h('span', { class: tone }, text));
  };
  return h('section', { class: 'panel sequence' },
    h('div', { class: 'section-head' }, h('h3', {}, 'Merge sequence'),
      repo.sequences.length === 1 && h('span', { class: 'soft', dir: 'auto' }, seq?.name),
      h('span', { class: 'grow' }), seq && button('+ New', () => editSequences(id, true), { class: 'quiet', 'aria-label': 'New sequence', 'data-key': 'new-seq' }),
      button(seq ? 'Edit' : 'Create sequence', () => editSequences(id), { class: 'quiet', 'data-key': 'edit-seq' })),
    repo.sequences.length > 1 && h('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Merge sequence' }, repo.sequences.map(choice)),
    steps ? line(steps, tell, toggle) : h('p', { class: 'empty' }, 'Save the merges you repeat, then run them all with one button.'),
    runNotice(id, state),
    seq && !locked && button('Run sequence', () => merge(id, seq.steps), { class: `i-run ${state.run?.changed.length ? '' : 'primary'}`, disabled: busy || seq.steps.every((s) => s.off), title: seq.steps.length && seq.steps.every((s) => s.off) ? 'Every step is turned off' : null, 'data-key': 'run-seq' }));
};

export const branchOptions = (state: Pick<RepoView, 'branches' | 'remoteBranches'>, value?: string | null) => {
  const all = [...state.branches, ...state.remoteBranches].map((b) => b.ref);
  const option = (b: Branch) => h('option', { value: b.ref }, b.name);
  return [value && !all.includes(value) && h('option', { value }, `${short(value)} (missing)`),
    h('optgroup', { label: 'Local' }, state.branches.map(option)),
    state.remoteBranches.length > 0 && h('optgroup', { label: 'Remote' }, state.remoteBranches.map(option))];
};

const saveTo = (repoId: string, sequences: ApiArgs<'saveSequences'>['sequences']) => api('saveSequences', { repoId, sequences });
const editSequences = async (id: string, startNew = false) => {
  const state = store.repos[id];
  if (state?.state !== 'ok') return;
  const sequences: Parameters<typeof saveTo>[1] = structuredClone(store.config.repos[id].sequences);
  const others = repoIds().filter((x) => x !== id);
  const locals = state.branches.map((b) => b.ref);
  const newStep = (from?: string): Step => ({ from: from ?? locals[0], into: locals.find((r) => r !== (from ?? locals[0])) ?? locals[0] });
  if (locals.length < 2) { toast('A sequence needs at least two local branches.', 'error'); return; }
  if (!sequences.length) sequences.push({ name: 'My sequence', steps: [newStep()] });
  let at = chosenIndex(store.config.repos[id]);
  const addNew = () => { sequences.push({ name: freeName(sequences.map((s) => s.name)), steps: [newStep()] }); at = sequences.length - 1; };
  if (startNew) addNew();
  const copies = new Set<string>();
  const body = h('div', { class: 'editor' });
  const draw = () => {
    const seq = sequences.at(at);
    const steps = seq?.steps ?? [];
    const move = (from: number, to: number) => { steps.splice(to, 0, ...steps.splice(from, 1)); draw(); body.querySelectorAll<HTMLElement>('.handle')[to].focus(); };
    body.replaceChildren(
      h('div', { class: 'row' },
        sequences.length > 0 && h('select', { 'aria-label': 'Sequence to edit', value: String(at), onchange: (e) => { at = Number(e.target.value); draw(); } }, sequences.map((s, i) => h('option', { value: String(i) }, s.name || 'Unnamed'))),
        button('New sequence', () => { addNew(); draw(); }),
        seq && button('Delete sequence', () => { sequences.splice(at, 1); at = Math.max(0, at - 1); draw(); }, { class: 'danger-text' })),
      ...(seq ? [
        h('label', { class: 'field' }, 'Name', h('input', { type: 'text', value: seq.name, oninput: (e) => { seq.name = e.target.value; } })),
        h('ol', { class: 'steps' }, steps.map((s, i) => h('li', {},
          steps.length > 1 && dragHandle(`Move step ${i + 1}`, move),
          h('label', {}, 'Merge', h('select', { value: s.from, onchange: (e) => { s.from = e.target.value; } }, branchOptions(state, s.from))),
          h('label', {}, 'into', h('select', { value: s.into, onchange: (e) => { s.into = e.target.value; } }, branchOptions({ ...state, remoteBranches: [] }, s.into))),
          button('Remove', () => { steps.splice(i, 1); draw(); }, { 'aria-label': `Remove step ${i + 1}` })))),
        button('Add step', () => { steps.push(newStep(steps.at(-1)?.into)); draw(); }),
        others.length > 0 && h('fieldset', {}, h('legend', {}, 'Also save this sequence to'),
          others.map((o) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: copies.has(o), onchange: (e) => (e.target.checked ? copies.add(o) : copies.delete(o)) }), store.config.repos[o].name))),
      ].filter((x) => x !== false) : []));
  };
  draw();
  const saved = await openDialog({ title: `Merge sequences for ${store.config.repos[id].name}`, body, action: 'Save sequences', wide: true, submit: async () => {
    for (const s of sequences) {
      if (!s.name.trim()) throw new Error('Give every sequence a name.');
      if (!s.steps.length) throw new Error(`“${s.name}” has no steps.`);
      if (s.steps.some((x) => x.from === x.into)) throw new Error(`In “${s.name}”, a step merges a branch into itself.`);
    }
    if (new Set(sequences.map((s) => s.name.trim())).size < sequences.length) throw new Error('Two sequences have the same name.');
    await saveTo(id, sequences);
    for (const o of copies) {
      const { id: _id, ...copy } = sequences[at];
      const there = store.config.repos[o].sequences;
      // Keeps the id of the one it replaces, so that repo's choice stays.
      await saveTo(o, [...there.filter((s) => s.name !== copy.name), { ...copy, id: there.find((s) => s.name === copy.name)?.id }]);
    }
    return true;
  } });
  if (!saved) return;
  await loadConfig();
  await chooseSequence(id, at);
  for (const x of [id, ...copies]) { await refresh(x); redraw(x); }
};
