import { h, askText, openDialog, plural, toast } from './ui.js';
import { store, act, api, describeRun, merge, selectedIds } from './store.js';
import { mayPush } from './push.js';
import { mainBranch, needsPush } from './branch-tools.js';
import { branchesOfSelected, inSelected, skip, usable } from './selected.js';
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
  const chosen = () => rows.filter((r) => r.on.checked);
  const ok = await openDialog({ title: 'Pull requests in several repos', action: 'Push and open pages', wide: true, body: [
    h('p', { class: 'soft' }, 'Opens one page per repo in your browser. Branches with commits that are not on the remote are pushed first. Nothing is created until you confirm it on each page.'),
    h('ul', { class: 'each-repo' }, rows.map((r) => h('li', {}, h('label', { class: 'check' }, r.on, h('b', { dir: 'auto' }, r.name)), r.from, h('span', {}, 'into'), r.into))),
    h('label', { class: 'field' }, 'Title (optional)', title, h('small', {}, 'Filled in on GitHub and GitLab. Use the same one to keep them together.')),
    left.length > 0 && h('p', { class: 'soft' }, `Not included. ${left.join(' ')}`)],
  submit: () => { if (!chosen().length) throw new Error('Tick at least one repo.'); const same = chosen().find((r) => r.from.value === r.into.value); if (same) throw new Error(`Choose two different branches in ${same.name}.`); return true; } });
  if (!ok) return;
  const wanted = chosen();
  const outgoing = wanted.filter((r) => needsPush(r.id, r.state, r.from.value));
  if (outgoing.length && !(await mayPush(outgoing.map((r) => ({ id: r.id, branches: [r.from.value] }))))) return;
  await inSelected('Pull requests', async (id) => {
    const r = wanted.find((x) => x.id === id)!;
    if (outgoing.includes(r) && !(await act(id, 'Pushing', 'push', { branch: r.from.value }))) return false;
    await api('openPullRequest', { repoId: id, from: r.from.value, into: r.into.value, title: title.value });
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
