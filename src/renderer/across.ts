import { h, askText, asError, button, openDialog, plural, toast } from './ui.js';
import { store, act, api, describeRun, merge, selectedIds } from './store.js';
import { mayPush } from './push.js';
import { compareBranches, mainBranch, needsPush, releaseNotes, type NotesPart } from './branch-tools.js';
import { branchesOfSelected, inSelected, onRemoteOf, skip, usable } from './selected.js';
import type { RepoView } from '../shared/types.js';

/** Opens a page for a new pull request in each ticked repo, with both branches filled in. */
export const requestInEach = async () => {
  const left: string[] = [];
  const rows = selectedIds().flatMap((id) => {
    const state = store.repos[id];
    const { name, remote } = store.config.repos[id];
    const out = (why: string) => { left.push(`${name}: ${why}.`); return []; };
    if (state?.state !== 'ok') return out('the folder is not available');
    const targets = state.remoteBranches.filter((b) => b.remote === remote).map((b) => b.short);
    if (!remote || !targets.length) return out('nothing is on a remote');
    if (!state.branches.length) return out('no branches yet');
    const main = mainBranch(id, state);
    const branch = state.head.branch ?? state.branches[0].name;
    const from = h('select', { 'aria-label': `Branch of ${name}`, value: branch }, state.branches.map((b) => h('option', { value: b.name }, b.name)));
    const into = h('select', { 'aria-label': `Merge into, in ${name}`, value: main && targets.includes(main) ? main : targets[0] }, targets.map((t) => h('option', { value: t }, t)));
    const on = h('input', { type: 'checkbox', checked: branch !== into.value });
    from.addEventListener('change', () => { on.checked = from.value !== into.value; });
    return [{ id, name, state, from, into, on }];
  });
  if (!rows.length) { toast('None of the ticked repos has a branch on a remote to merge into.', 'error'); return; }
  const title = h('input', { type: 'text' });
  const body = h('textarea', { rows: 4, dir: 'auto', maxlength: '3000' });
  const link = h('input', { type: 'checkbox', checked: true });
  const chosen = () => rows.filter((r) => r.on.checked);
  const ok = await openDialog({ title: 'Pull requests in several repos', action: 'Push and open pages', wide: true, body: [
    h('p', { class: 'soft' }, 'Opens one page per repo in your browser. Branches with commits that are not on the remote are pushed first. Nothing is created until you confirm it on each page.'),
    h('ul', { class: 'each-repo' }, rows.map((r) => h('li', {}, h('label', { class: 'check' }, r.on, h('b', { dir: 'auto' }, r.name)), r.from, h('span', {}, 'into'), r.into))),
    h('label', { class: 'field' }, 'Title (optional)', title, h('small', {}, 'Filled in on GitHub and GitLab, like the description.')),
    h('label', { class: 'field' }, 'Description (optional)', body), rows.length > 1 && h('label', { class: 'check' }, link, 'Link them to each other in the description, by repo name'),
    left.length > 0 && h('p', { class: 'soft' }, `Not included. ${left.join(' ')}`)],
  submit: () => { if (!chosen().length) throw new Error('Tick at least one repo.'); const same = chosen().find((r) => r.from.value === r.into.value); if (same) throw new Error(`Choose two different branches in ${same.name}.`); return true; } });
  if (!ok) return;
  const wanted = chosen();
  const outgoing = wanted.filter((r) => needsPush(r.id, r.state, r.from.value));
  if (outgoing.length && !(await mayPush(outgoing.map((r) => ({ id: r.id, branches: [r.from.value] }))))) return;
  await inSelected('Pull requests', async (id) => {
    const r = wanted.find((x) => x.id === id)!;
    if (outgoing.includes(r) && !(await act(id, 'Pushing', 'push', { branch: r.from.value }))) return false;
    await api('openPullRequest', { repoId: id, from: r.from.value, into: r.into.value, title: title.value, body: body.value, together: link.checked ? wanted.map((x) => ({ repoId: x.id, branch: x.from.value })) : [] });
    return `${outgoing.includes(r) ? 'Pushed and opened' : 'Opened'} the page for ${r.from.value} into ${r.into.value}`;
  }, wanted.map((r) => r.id));
};

const has = (s: RepoView, name: string) => { if (!s.branches.some((b) => b.name === name)) skip(`Skipped: no branch “${name}” here.`); };
const options = () => branchesOfSelected().map(({ name, label }) => h('option', { value: name }, label));
/** Merges one branch into another wherever both exist. Pushing stays a separate step. */
export const mergeInEach = async () => {
  const names = branchesOfSelected();
  if (names.length < 2) { toast('The ticked repos have only one branch.', 'error'); return; }
  const from = h('select', { value: store.repos[selectedIds()[0]]?.head?.branch ?? names[0].name }, options());
  const into = h('select', { value: names.find((n) => n.name !== from.value)!.name }, options());
  const ok = await openDialog({ title: 'Merge a branch in several repos', action: 'Merge', body: [h('label', { class: 'field' }, 'Merge', from), h('label', { class: 'field' }, 'Into', into),
    h('p', { class: 'soft' }, 'Fetches first. Repos without both branches are skipped, and a conflict in one doesn’t hold up the others. Nothing is pushed.')],
  submit: () => { if (from.value === into.value) throw new Error('Choose two different branches.'); return true; } });
  if (ok) await inSelected(`Merge ${from.value} into ${into.value}`, async (id, s) => {
    has(usable(s), from.value); has(usable(s), into.value);
    const r = await merge(id, [{ from: `refs/heads/${from.value}`, into: `refs/heads/${into.value}` }], { quiet: true });
    if (r && r.status !== 'done') throw new Error(describeRun(r));
    return r && describeRun(r);
  });
};
/** Deletes a finished local branch everywhere. One with work that is nowhere else stays. */
export const deleteInEach = async () => {
  const pick = h('select', {}, options());
  if (!pick.options.length) { toast('The ticked repos have no branches yet.', 'error'); return; }
  if (!(await openDialog({ title: 'Delete a branch in several repos', action: 'Delete branches', danger: true, body: [h('label', { class: 'field' }, 'Branch', pick),
    h('p', { class: 'soft' }, 'Only on this computer; copies on the remotes stay. A branch is kept where you are on it, where it is protected or in a merge sequence, and where its commits are in no other branch. Undo in each repo brings it back.')] }))) return;
  await inSelected(`Delete ${pick.value}`, async (id, s) => {
    has(usable(s), pick.value);
    const r = await act(id, 'Deleting', 'deleteBranches', { branches: [pick.value] });
    if (r.kept.length) throw new Error(r.kept[0].message);
    return 'Deleted';
  });
};
/** Whether one branch is fully in another, in every ticked repo, with one list of what is new from all of them. */
export const compareInEach = async () => {
  const ids = selectedIds().filter((id) => store.repos[id]?.state === 'ok');
  const names = branchesOfSelected({ remote: true });
  if (names.length < 2) { toast('The ticked repos have only one branch.', 'error'); return; }
  const firstState = usable(store.repos[ids[0]]);
  const main = mainBranch(ids[0], firstState);
  const list = () => names.map(({ name, label }) => h('option', { value: name }, label));
  const into = h('select', { 'aria-label': 'Branch to compare with', value: names.find((n) => n.name === main)?.name ?? names[0].name, onchange: () => load() }, list());
  const here = firstState.head.branch;
  const from = h('select', { 'aria-label': 'Branch with the commits', value: here && here !== into.value && names.some((n) => n.name === here) ? here : names.find((n) => n.name !== into.value)!.name, onchange: () => load() }, list());
  const refIn = (id: string, name: string) => { const s = store.repos[id]; return s?.state !== 'ok' ? undefined : (s.branches.find((b) => b.name === name) ?? onRemoteOf(id, s, name))?.ref; };
  const result = h('ul', { class: 'each-repo compared' });
  const notes = button('Release notes', () => releaseNotes(parts), { disabled: true, title: 'One list of what is new, from every repo' });
  let parts: NotesPart[] = [];
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    parts = [];
    notes.disabled = true;
    if (from.value === into.value) { result.replaceChildren(h('li', { class: 'empty' }, 'Choose two different branches.')); return; }
    result.replaceChildren(h('li', { class: 'empty' }, 'Comparing'));
    const found = await Promise.all(ids.map(async (id) => {
      const [a, b] = [refIn(id, from.value), refIn(id, into.value)];
      if (!a || !b) return { id, text: `No branch “${!a ? from.value : into.value}” here`, tone: 'clear' };
      try {
        const c = await api('compare', { repoId: id, from: a, into: b });
        const text = !c.count ? `Fully in ${into.value}` : !c.files.length ? `${plural(c.count, 'commit')} not in ${into.value}, but the files are the same` : `${plural(c.count, 'commit')} not in ${into.value} yet${c.conflicts.length ? `. Merging would conflict in ${plural(c.conflicts.length, 'file')}` : ''}`;
        return { id, text, tone: !c.count ? 'done' : c.conflicts.length ? 'stuck' : 'waiting', part: { id, from: a, into: b, c } };
      } catch (e) { return { id, text: asError(e).message, tone: 'stuck' }; }
    }));
    if (mine !== turn) return;
    parts = found.flatMap((f) => (f.part?.c.count ? [f.part] : []));
    notes.disabled = !parts.length;
    result.replaceChildren(...found.map((f) => h('li', {}, h('span', { class: `mark ${f.tone}` }), h('b', { dir: 'auto' }, store.config.repos[f.id].name), h('span', { class: 'soft grow' }, f.text), f.part && button('Show', () => compareBranches(f.id, f.part.from, f.part.into), { 'aria-label': `Compare in ${store.config.repos[f.id].name}` }))));
  };
  load();
  await openDialog({ title: 'Compare branches in several repos', cancel: 'Close', wide: true, body: [
    h('div', { class: 'row compare-head' }, h('span', {}, 'Is'), from, h('span', {}, 'in'), into, button('Swap', () => { [from.value, into.value] = [into.value, from.value]; load(); })), result,
    h('div', { class: 'row' }, h('span', { class: 'soft grow' }, 'As of the last fetch. Your local branch counts where you have one, otherwise the one on the remote.'), notes)] });
};
export const stashInEach = async () => {
  const r = await askText({ title: 'Stash changes in several repos', label: 'Name (optional)', action: 'Stash changes', required: false, hint: 'Sets every uncommitted change in the ticked repos aside, including new files. Bring them back from the Stashes tab of each repo.' });
  if (r) await inSelected('Stash changes', async (id, s) => {
    const { changes, operation } = usable(s);
    if (operation) skip(`Skipped: a ${operation} is in progress.`);
    if (!changes.length) skip('Skipped: no uncommitted changes.');
    await act(id, 'Stashing', 'stashSave', { message: r.text });
    return `Stashed ${plural(changes.length, 'file')}`;
  });
};
