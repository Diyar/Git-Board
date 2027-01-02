import { h, button, ago, plural, openMenu, openDialog, ask, askText, asError, toast } from './ui.js';
import { store, uiOf, workspace, run, act, fetched, pull, pullAll, switchBranch, merge, editorName, report, api, redraw, redrawAll, refresh, loadConfig } from './store.js';
import { branchOptions } from './sequence.js';
import { tabs } from './work.js';
import { cleanUp, compareBranches, createPullRequest } from './branch-tools.js';
import { pushBranch } from './push.js';
import { pickFile } from './file-history.js';
import { dragHandle } from './drag.js';
import { repoSettings } from './repo-settings.js';
import { showSubmodules, showWorktrees } from './places.js';
import { newTag, tagRows } from './tags.js';
import { showPast } from './past.js';
import { readPullRequests, requestLinks, requestProblem } from './pull-requests.js';
import type { ApiArgs, Branch, RemoteBranch, RepoView } from '../shared/types.js';

/** `from` is a full ref or a commit id. */
export const newBranch = async (id: string, from?: string) => {
  const state = store.repos[id];
  if (state?.state !== 'ok') return;
  const name = h('input', { type: 'text', spellcheck: 'false' });
  const source = h('select', { value: from ?? `refs/heads/${state.head.branch}` }, from && !from.startsWith('refs/') && h('option', { value: from }, `Commit ${from.slice(0, 10)}`), branchOptions(state, from?.startsWith('refs/') ? from : undefined));
  const go = h('input', { type: 'checkbox', checked: true });
  const made = await openDialog({ title: `New branch in ${store.config.repos[id].name}`, action: 'Create branch',
    body: [h('label', { class: 'field' }, 'Name', name), h('label', { class: 'field' }, 'Start from', source), h('label', { class: 'check' }, go, 'Switch to it')],
    submit: () => act(id, 'Creating', 'createBranch', { name: name.value, from: source.value }) });
  if (made && go.checked) await report(switchBranch(id, made.branch), `Created ${made.branch} and switched to it.`);
};

const renameBranch = async (id: string, name: string) => {
  const r = await askText({ title: `Rename ${name}`, label: 'New name', value: name, action: 'Rename branch', hint: 'Only on this computer. A copy on the remote keeps the old name, and the next push makes a new one there. Merge sequences and protected branches follow the new name.' });
  if (!r || r.text === name) return;
  if (await run(id, 'Renaming', 'renameBranch', { branch: name, name: r.text }, (v) => `Renamed ${name} to ${v.branch}.`)) { await loadConfig(); redraw(id); }
};
const mergeInto = async (id: string, branch: Branch) => {
  const state = store.repos[id];
  if (state?.state !== 'ok') return;
  const into = h('select', {}, state.branches.filter((b) => b.ref !== branch.ref).map((b) => h('option', { value: b.ref }, b.name)));
  if (await openDialog({ title: `Merge ${branch.name}`, action: 'Merge', body: h('label', { class: 'field' }, 'Into', into) }))
    await merge(id, [{ from: branch.ref, into: into.value }]);
};

const removeRepo = async (args: ApiArgs<'removeRepo'>) => { await report(api('removeRepo', args)); await loadConfig(); redrawAll(); };
/** Moves a repo's column. The board changes at once; a failed save puts it back. */
const moveColumn = (from: number, to: number) => {
  const ws = workspace();
  if (!ws) return;
  const [id] = ws.repoIds.splice(from, 1);
  ws.repoIds.splice(to, 0, id);
  redrawAll();
  document.querySelector(`[data-key="move-${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  api('moveRepo', { workspaceId: ws.id, repoId: id, by: to - from }).catch(async (e) => { toast(asError(e).message, 'error'); await loadConfig(); redrawAll(); });
};
type OnMenu = MouseEvent & { currentTarget: HTMLElement };
const repoMenu = (id: string) => (e: OnMenu) => {
  const ws = workspace();
  if (!ws) return;
  const state = store.repos[id];
  const usable = state?.state === 'ok';
  openMenu(e.currentTarget, [
    { label: 'Open folder', run: () => report(api('openFolder', { repoId: id })) },
    { label: `Open in ${editorName()}`, disabled: !usable, run: () => report(api('openEditor', { repoId: id })) },
    { label: 'File history', disabled: !usable, run: () => pickFile(id) },
    { label: 'Who changed each line', disabled: !usable, run: () => pickFile(id, 'lines') },
    { label: 'Open terminal', disabled: !usable, run: () => report(api('openTerminal', { repoId: id })) },
    { label: 'Worktrees', disabled: !usable, run: () => showWorktrees(id) },
    usable && state.hasSubmodules && { label: 'Submodules', run: () => showSubmodules(id) },
    { label: 'Recover earlier work', disabled: !usable, run: () => showPast(id, null, newBranch) },
    { label: 'Repo settings', disabled: !usable, run: () => repoSettings(id) },
    { label: 'Remove from workspace', danger: true, run: async () => {
      if (await ask({ title: `Remove ${store.config.repos[id].name}?`, danger: true, action: 'Remove from workspace', message: 'The repo on disk is not touched. If no other workspace uses it, its saved sequences are deleted.' }))
        await removeRepo({ workspaceId: ws.id, repoId: id });
    } },
  ]);
};

const localMenu = (id: string, state: RepoView, b: Branch) => (e: OnMenu) => {
  const remote = store.config.repos[id].remote;
  openMenu(e.currentTarget, [
    { label: 'Switch to this branch', disabled: b.current, run: () => report(switchBranch(id, b.name), `Switched to ${b.name}.`) },
    { label: 'Pull', disabled: !b.upstream || b.gone, run: () => pull(id, b.name) },
    { label: 'Push', disabled: !remote, run: () => pushBranch(id, b.name) },
    { label: 'Merge into another branch', disabled: state.branches.length < 2, run: () => mergeInto(id, b) },
    { label: 'Compare with another branch', disabled: state.branches.length + state.remoteBranches.length < 2, run: () => compareBranches(id, b.ref) },
    { label: 'Create pull request', disabled: !remote, run: () => createPullRequest(id, b.name) },
    { label: 'New branch from here', run: () => newBranch(id, b.ref) },
    { label: 'Tag its latest commit', run: () => newTag(id, b.ref, b.name) },
    { label: 'Copy name', run: async () => { await report(api('copyText', { text: b.name })); toast(`Copied ${b.name}.`); } },
    { label: 'Where it was before', run: () => showPast(id, b.name, newBranch) },
    { label: 'Rename branch', run: () => renameBranch(id, b.name) },
    { label: 'Delete branch', danger: true, disabled: b.current, run: () => run(id, 'Deleting', 'deleteBranch', { branch: b.name }, (v) => `Deleted ${b.name}${v.onRemote ? ', also on the remote' : ''}.`) },
  ]);
};
const remoteMenu = (id: string, b: RemoteBranch) => (e: OnMenu) => openMenu(e.currentTarget, [
  { label: 'Switch to this branch', run: () => report(switchBranch(id, b.name, true), `Switched to ${b.short}.`) },
  { label: 'Merge into a local branch', run: () => mergeInto(id, b) },
  { label: 'Compare with another branch', run: () => compareBranches(id, b.ref) },
  { label: 'New branch from here', run: () => newBranch(id, b.ref) },
]);

const showNew = (id: string, b: Branch) => {
  Object.assign(uiOf(id), { tab: 'history', incoming: b.ref, commit: null, commitFile: null });
  redraw(id);
};
const sync = (id: string, b: Branch) => {
  if (b.gone) return h('span', { class: 'soft' }, 'Remote copy deleted');
  if (!b.upstream) return h('span', { class: 'soft' }, 'Not on remote');
  return h('span', { class: 'sync' },
    b.ahead > 0 && h('span', { class: 'ahead', title: `${plural(b.ahead, 'commit')} to push` }, `↑${b.ahead}`),
    b.behind > 0 && button(`↓${b.behind}`, () => showNew(id, b), { class: 'quiet behind', title: `See ${plural(b.behind, 'new commit')} on ${b.upstream}`, 'aria-label': `See ${plural(b.behind, 'new commit')} for ${b.name}` }));
};
const branchPanel = (id: string, state: RepoView) => {
  const ui = uiOf(id);
  const local = ui.scope === 'local';
  const all: (Branch | RemoteBranch)[] = local ? state.branches : state.remoteBranches;
  const match = (b: Branch) => b.name.toLowerCase().includes(ui.search.trim().toLowerCase());
  const rows = () => {
    if (ui.scope === 'tags') return tagRows(id, state, newBranch);
    const found = all.filter(match);
    if (!found.length) return [h('li', { class: 'empty' }, all.length ? 'No branch matches.' : local ? 'No branches yet. Make the first commit to create one.' : 'No remote branches. Try Fetch.')];
    return found.map((b) => h('li', { class: b.current ? 'current' : '' },
      h('span', { class: 'branch-name', dir: 'auto', title: b.subject }, b.name), b.current && h('span', { class: 'here' }, 'Current'),
      store.config.repos[id].protected.includes(b.name) && h('span', { class: 'soft' }, 'Protected'),
      h('span', { class: 'grow' }), local && requestLinks(id, b.name), local && sync(id, b), h('span', { class: 'soft when' }, ago(b.date)),
      button('⋯', 'short' in b ? remoteMenu(id, b) : localMenu(id, state, b), { class: 'quiet more', 'aria-label': `Actions for ${b.name}`, 'data-key': `branch-${b.name}` })));
  };
  const list = h('ul', { class: 'branches', 'data-scroll': `branches-${ui.scope}` }, rows());
  const scope = (key: typeof ui.scope, label: string) => button(label, () => { ui.scope = key; ui.tags = null; redraw(id); }, { role: 'tab', 'aria-selected': String(ui.scope === key), 'data-key': `scope-${key}` });
  return h('section', { class: 'panel' },
    h('div', { class: 'section-head' },
      h('div', { class: 'tabs small', role: 'tablist' }, scope('local', `Local (${state.branches.length})`), scope('remote', `Remote (${state.remoteBranches.length})`), scope('tags', 'Tags')),
      h('span', { class: 'grow' }),
      local && state.branches.length > 1 && button('Clean up', () => cleanUp(id), { class: 'quiet', disabled: !!store.busy[id], title: 'Find local branches that are finished', 'data-key': 'clean-up' }),
      h('input', { type: 'search', placeholder: ui.scope === 'tags' ? 'Find a tag' : 'Find a branch', 'aria-label': ui.scope === 'tags' ? 'Find a tag' : 'Find a branch', 'data-key': 'search', value: ui.search, oninput: (e) => { ui.search = e.target.value; list.replaceChildren(...rows()); } })),
    local && requestProblem(id), list);
};

/** Actions that mostly wait for a remote or for the checks of a repo, by what the column says meanwhile. */
const CAN_STOP = new Set(['Fetching', 'Pulling', 'Pulling all branches', 'Pushing', 'Pushing the tag', 'Deleting', 'Updating submodules', 'Getting the pull request', 'Committing', 'Changing the commit', 'Finishing']);
export const column = (id: string) => {
  const repo = store.config.repos[id];
  const state = store.repos[id];
  const busy = store.busy[id];
  const collapsed = store.collapsed.has(id);
  const toggle = (set: Set<string>) => () => { if (set.has(id)) set.delete(id); else set.add(id); redrawAll(); };
  const current = state?.branches?.find((b) => b.current);
  const here = !state ? 'Reading' : state.state !== 'ok' ? '' : state.head.detached ? 'Not on a branch' : state.head.branch;
  const title = h('div', { class: 'repo-head' },
    (workspace()?.repoIds.length ?? 0) > 1 && dragHandle(`Move ${repo.name}`, moveColumn, { item: 'article', sideways: true, onStay: redrawAll, 'data-key': `move-${id}` }),
    h('input', { type: 'checkbox', checked: !store.unselected.has(id), onchange: toggle(store.unselected), 'aria-label': `Include ${repo.name} in actions on selected repos`, 'data-key': 'select' }),
    h('h2', { dir: 'auto', title: repo.path }, repo.name), h('span', { class: 'grow' }),
    busy && h('span', { class: 'busy' }, busy),
    busy && CAN_STOP.has(busy) && button('Stop', () => report(api('stopAction', { repoId: id })), { class: 'quiet', 'aria-label': `Stop ${busy.toLowerCase()} in ${repo.name}`, 'data-key': 'stop' }),
    button(collapsed ? 'Expand' : 'Collapse', toggle(store.collapsed), { class: 'quiet', 'data-key': 'collapse' }),
    button('⋯', repoMenu(id), { class: 'quiet more', 'aria-label': `Actions for ${repo.name}`, 'data-key': 'repo-menu' }));
  const status = state?.state === 'ok' && h('div', { class: 'where' }, h('b', { dir: 'auto' }, here),
    h('span', { class: 'soft' }, state.changes.length ? `${plural(state.changes.length, 'uncommitted file')}` : 'No uncommitted changes'), current && sync(id, current));
  if (collapsed) return [title, status];
  if (!state) return [title, h('p', { class: 'empty' }, 'Reading')];
  if (state.state === 'missing') {
    return [title, h('div', { class: 'notice stuck' }, h('p', {}, `Folder not found: ${repo.path}`),
      button('Locate', async () => { await report(api('locateRepo', { repoId: id })); await loadConfig(); await refresh(id); redrawAll(); }, { class: 'primary' }))];
  }
  if (state.state !== 'ok') return [title, h('div', { class: 'notice stuck' }, h('p', {}, state.message ?? 'This folder is not a git repo.'))];
  const off = !!busy;
  const b = state.head.branch;
  const strange = state.operation && !(state.operation === 'merge');
  return [title, h('div', { class: 'lead' }, status,
    h('div', { class: 'row actions' },
      state.undo && button('Undo', () => run(id, 'Undoing', 'undo', {}, (v) => `Undone on ${v.branches.join(', ')}.`), { disabled: off, title: `Undo “${state.undo.label}” on ${state.undo.branches.join(', ')}`, 'data-key': 'undo', class: 'i-undo' }),
      button('Fetch', async () => { if (await run(id, 'Fetching', 'fetch', {}, () => fetched(id))) readPullRequests({ now: true, ids: [id] }); }, { disabled: off || !repo.remote, 'data-key': 'fetch', class: 'i-fetch' }),
      button('Pull', () => b && pull(id, b), { disabled: off || !current?.upstream || current.gone, 'data-key': 'pull', class: 'i-pull' }),
      button('Pull all branches', () => pullAll(id), { disabled: off || !state.branches.some((x) => x.upstreamRef?.startsWith('refs/remotes/') && !x.gone), title: 'Update every branch that is only behind its remote copy', 'data-key': 'pull-all', class: 'i-pull' }),
      button('Push', () => b && pushBranch(id, b), { disabled: off || !current || !repo.remote, 'data-key': 'push', class: 'i-push' }),
      button('New branch', () => newBranch(id), { disabled: off || !state.branches.length, 'data-key': 'new', class: 'i-branch' }))),
    strange && h('div', { class: 'notice stuck' }, h('p', {}, `A ${state.operation} is in progress in this repo. Resolve what is left under Changes, then continue or stop it there.`)),
    ...tabs(id, state, branchPanel)];
};
