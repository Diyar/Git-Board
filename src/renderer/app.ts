import { h, button, os, openDialog, askText, ask, asError, toast, openMenu, replaceKeeping } from './ui.js';
import { store, freshUi, onChange, redrawAll, loadConfig, api, report, act, merge, describeRun, workspace, repoIds, shownIds, selectedIds, refresh, refreshAll, switchBranch, pulled, tell } from './store.js';
import { column } from './column.js';
import { showToday, todayView } from './today.js';
import { commitTogether } from './joint-commit.js';
import { mayPush } from './push.js';
import { openPalette, type Command } from './palette.js';
import { showMyWork } from './my-work.js';
import { updateEverything } from './update-all.js';
import { showUpdate } from './update.js';
import { newOnRemote } from './news.js';
import { tagForAll } from './tags.js';
import { cloneRepos, copyAddresses, newRepo, saveWorkspace, setUpWorkspace, showCloning } from './clone.js';
import { branchesOfSelected, inSelected, onBranch, onRemoteOf, skip, usable } from './selected.js';
import { restoreInEach, undoInEach } from './back.js';
import { packRepo, unpackView, type SavedView } from './saved.js';
import { compareInEach, deleteInEach, mergeInEach, requestInEach, stashInEach } from './across.js';
import { cleanUp } from './branch-tools.js';
import { findEverywhere } from './find.js';
import { readPullRequests } from './pull-requests.js';
import { shortcutOf } from './shortcuts.js';
import { applyPrefs, onImport, openSettings, type Update } from './settings.js';
import type { ActivityEntry } from '../shared/types.js';

const top = document.getElementById('top')!;
const board = document.getElementById('board')!;
const activity = document.getElementById('activity')!;

/** Redrawing would end a drag halfway. The board is drawn again as soon as the column is dropped. */
const dragging = () => !!board.querySelector(':scope > .dragging');
const drawRepo = (id: string) => { if (dragging()) return; if (store.today) { drawAll(); return; } const el = board.querySelector<HTMLElement>(`[data-repo="${CSS.escape(id)}"]`); if (el) replaceKeeping(el, ...column(id).filter((x) => !!x)); drawTop(); };

const update: Update = async (name, args) => { const v = await report((api as (n: typeof name, a: typeof args) => ReturnType<typeof api<typeof name>>)(name, args).then((x) => x ?? true)); await loadConfig(); redrawAll(); refreshAll(); return v; };
const addWorkspace = async () => {
  const r = await askText({ title: 'New workspace', label: 'Name', action: 'Create workspace', hint: 'A workspace is a group of repos shown together, such as one product.' });
  if (r) await update('addWorkspace', { name: r.text });
  return !!r;
};
const addRepos = async () => {
  if (!workspace() && !(await addWorkspace())) return;
  const ws = workspace();
  if (!ws) return;
  const picked = await report(api('pickAndDiscover'));
  if (!picked) return;
  if (!picked.found.length) {
    if (await ask({ title: 'No git repo here yet', action: 'Make it a repo', message: `There is no git repo in ${picked.folder}. Make this folder one? Its files stay as they are, and nothing is committed yet.` })) await update('initRepo', { workspaceId: ws.id, folder: picked.folder });
    return;
  }
  const chosen = new Set(picked.found.length === 1 ? picked.found : []);
  const ok = picked.found.length === 1 || await openDialog({ title: 'Choose repos to add', action: 'Add repos',
    body: [h('p', { class: 'soft' }, `Found in ${picked.folder}`), h('div', { class: 'scroll' }, picked.found.map((p) => h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? chosen.add(p) : chosen.delete(p)) }), p.slice(picked.folder.length + 1))))],
    submit: () => { if (!chosen.size) throw new Error('Tick at least one repo.'); return true; } });
  if (ok) await update('addRepos', { workspaceId: ws.id, paths: [...chosen] });
};

const startCloning = async () => { if (workspace() || await addWorkspace()) await cloneRepos(); };
const startNew = async () => { if (workspace() || await addWorkspace()) await newRepo(); };

const bulk = {
  fetch: () => inSelected('Fetch', async (id, s) => { usable(s); if (!store.config.repos[id].remote) skip('Skipped: no remote.'); await act(id, 'Fetching', 'fetch'); return 'Fetched'; }),
  pull: () => inSelected('Pull', async (id, s) => {
    const branch = onBranch(s);
    if (!usable(s).branches.find((b) => b.current)?.upstream) skip(`Skipped: ${branch} is not on the remote.`);
    const r = await act(id, 'Pulling', 'pull', { branch });
    if (r.status === 'diverged') throw new Error(`${branch} and its remote copy both have new commits. Use Pull in this repo to merge them.`);
    return pulled(r);
  }),
  push: async () => {
    const targets = selectedIds().flatMap((id) => { const b = store.repos[id]?.head?.branch; return b && store.config.repos[id].remote ? [{ id, branches: [b] }] : []; });
    if (await mayPush(targets)) await bulk.pushNow();
  },
  pushNow: () => inSelected('Push', async (id, s) => {
    const branch = onBranch(s);
    if (!store.config.repos[id].remote) skip('Skipped: no remote.');
    return (await act(id, 'Pushing', 'push', { branch })) && `Pushed ${branch}`;
  }),
  switchTo: async () => {
    const names = branchesOfSelected({ remote: true });
    if (!names.length) return;
    const pick = h('select', {}, names.map(({ name, label }) => h('option', { value: name }, label)));
    if (!(await openDialog({ title: 'Switch selected repos', action: 'Switch', body: [h('label', { class: 'field' }, 'Branch', pick), h('p', { class: 'soft' }, 'Also lists branches that are only on the remote, as of the last fetch. Those are made here and follow the remote one.')] }))) return;
    await inSelected(`Switch to ${pick.value}`, async (id, s) => {
      if (usable(s).branches.some((b) => b.name === pick.value)) return (await switchBranch(id, pick.value)) && 'Switched';
      const there = onRemoteOf(id, usable(s), pick.value) ?? skip('Skipped: no such branch here.');
      return (await switchBranch(id, there.name, true)) && 'Got it from the remote and switched';
    });
  },
  newBranch: async () => {
    const from = h('select', {}, h('option', { value: '' }, 'The branch each repo is on'), branchesOfSelected({ remote: true }).map(({ name: n, label }) => h('option', { value: n }, label)));
    const name = h('input', { type: 'text', spellcheck: 'false' });
    const go = h('input', { type: 'checkbox', checked: true });
    if (!(await openDialog({ title: 'New branch in selected repos', action: 'Create branches', body: [h('label', { class: 'field' }, 'Name', name), h('label', { class: 'field' }, 'Start from', from, h('small', {}, 'Where you don’t have the branch yourself, the one on the remote is used, as of the last fetch.')), h('label', { class: 'check' }, go, 'Switch to it')],
      submit: () => { if (!name.value.trim()) throw new Error('Give the branch a name.'); return true; } }))) return;
    await inSelected(`New branch ${name.value.trim()}`, async (id, s) => {
      const source = from.value || onBranch(s);
      const start = usable(s).branches.find((b) => b.name === source) ?? onRemoteOf(id, usable(s), source) ?? skip(`Skipped: no branch “${source}” here.`);
      const made = await act(id, 'Creating', 'createBranch', { name: name.value, from: start.ref });
      if (go.checked) return (await switchBranch(id, made.branch)) ? 'Created and switched' : 'Created, not switched';
      return 'Created';
    });
  },
  tag: async () => {
    const t = await tagForAll();
    if (t) await inSelected(`Tag ${t.name}`, async (id, s) => {
      const branch = t.branch || onBranch(s);
      if (!usable(s).branches.some((b) => b.name === branch)) skip(`Skipped: no branch “${branch}” here.`);
      return t.tag(id, branch);
    });
  },
  sequence: async () => {
    const names = [...new Set(selectedIds().flatMap((id) => store.config.repos[id].sequences.map((s) => s.name)))];
    if (!names.length) { toast('None of the selected repos has a merge sequence yet.', 'error'); return; }
    const pick = h('select', {}, names.map((n) => h('option', { value: n }, n)));
    if (names.length > 1 && !(await openDialog({ title: 'Run a sequence in selected repos', action: 'Run sequence', body: h('label', { class: 'field' }, 'Sequence', pick) }))) return;
    await inSelected(`Run ${pick.value}`, async (id, s) => {
      usable(s);
      const seq = store.config.repos[id].sequences.find((x) => x.name === pick.value) ?? skip('Skipped: no sequence with this name here.');
      if (seq.steps.every((x) => x.off)) skip('Skipped: every step is turned off here.');
      const r = await merge(id, seq.steps, { quiet: true });
      if (r && r.status !== 'done') throw new Error(describeRun(r));
      return r && describeRun(r);
    });
  },
};

/** What can be done in every ticked repo, apart from the buttons. */
const moreForAll = (): Command[] => [
  { label: 'Create pull requests', run: requestInEach }, { label: 'Merge a branch into another', run: mergeInEach }, { label: 'Delete a branch', run: deleteInEach },
  { label: 'Clean up branches', run: () => cleanUp(...selectedIds().filter((id) => store.repos[id]?.state === 'ok')) }, { label: 'Stash changes', run: stashInEach }, { label: 'Restore stashes', run: restoreInEach },
  { label: 'Compare branches', run: compareInEach }, { label: 'Undo the last action', run: undoInEach },
];
const workspaceMenu = (e: MouseEvent & { currentTarget: HTMLElement }) => {
  const ws = workspace();
  const place = store.config.workspaces.findIndex((w) => w.id === ws?.id);
  openMenu(e.currentTarget, [
    { label: 'New workspace', run: addWorkspace },
    ws && { label: 'Rename workspace', run: async () => { const r = await askText({ title: 'Rename workspace', label: 'Name', value: ws.name, action: 'Rename' }); if (r) update('renameWorkspace', { workspaceId: ws.id, name: r.text }); } },
    ws && store.config.workspaces.length > 1 && { label: 'Move up in the list', disabled: place === 0, run: () => update('moveWorkspace', { workspaceId: ws.id, by: -1 }) },
    ws && store.config.workspaces.length > 1 && { label: 'Move down in the list', disabled: place === store.config.workspaces.length - 1, run: () => update('moveWorkspace', { workspaceId: ws.id, by: 1 }) },
    ws && { label: 'Copy repo addresses', disabled: !ws.repoIds.length, run: copyAddresses },
    ws && { label: 'Save workspace file', disabled: !ws.repoIds.length, run: saveWorkspace },
    ws && { label: 'Delete workspace', danger: true, run: async () => {
      if (await ask({ title: `Delete the workspace “${ws.name}”?`, danger: true, action: 'Delete workspace', message: 'Your repos on disk are not touched. Sequences saved for repos that are in no other workspace are deleted.' })) update('removeWorkspace', { workspaceId: ws.id });
    } },
  ]);
};

const showSettings = async () => { await openSettings(); readPullRequests(); };
const openWorkspace = (id: string) => { store.today = false; return update('selectWorkspace', { workspaceId: id }); };
const search = () => {
  const chosen = selectedIds().length > 0 && !store.today;
  const general: Command[] = [
    ...(chosen ? [{ label: 'Update everything', run: updateEverything }, { label: 'Commit in several repos', run: commitTogether }, { label: 'Fetch in ticked repos', run: bulk.fetch }, { label: 'Pull in ticked repos', run: bulk.pull }, { label: 'Push in ticked repos', run: bulk.push }, { label: 'Switch branch in ticked repos', run: bulk.switchTo }, { label: 'New branch in ticked repos', run: bulk.newBranch }, { label: 'Tag ticked repos', run: bulk.tag }, { label: 'Run sequence in ticked repos', run: bulk.sequence }, ...moreForAll().map((c) => ({ ...c, hint: 'In ticked repos' }))] : []),
    ...(store.today || !repoIds().length ? [] : [{ label: 'Find commits in every repo', run: findEverywhere }]),
    { label: store.today ? 'Close Today' : 'Today', run: () => showToday(!store.today) }, { label: 'My work', run: showMyWork }, { label: 'Settings', run: showSettings }, { label: 'Add repos', run: addRepos }, { label: 'Clone repos', run: startCloning }, { label: 'New repo', run: startNew }, { label: 'Set up a workspace from a file', run: setUpWorkspace },
    ...store.config.workspaces.filter((w) => w.id !== workspace()?.id).map((w) => ({ label: w.name, hint: 'Workspace', run: () => openWorkspace(w.id) })),
  ];
  return openPalette(general);
};
addEventListener('keydown', (e) => {
  const pressed = shortcutOf(e);
  if (!pressed || document.querySelector('dialog') || !store.config?.workspaces.length) return;
  e.preventDefault();
  if (e.repeat) return;
  document.querySelector('.menu')?.remove();
  const { name, number = 0 } = pressed;
  if (name === 'search') search();
  else if (name === 'today') toggleToday();
  else if (name === 'settings') showSettings();
  else if (name === 'refresh') { refreshAll(); readPullRequests({ now: true }); }
  else if (name === 'workspace') { const ws = store.config.workspaces[number - 1]; if (ws && (store.today || ws.id !== workspace()?.id)) openWorkspace(ws.id); }
  else if (store.today) fetchAll();
  else if (selectedIds().length && !selectedIds().some((id) => store.busy[id])) bulk.fetch();
});

const toggleToday = () => { showToday(!store.today); if (store.today) { autoFetch(); readPullRequests(); } };

let topKey = '';
function drawTop() {
  const ws = workspace();
  const ids = repoIds();
  const chosen = selectedIds();
  const busy = chosen.some((id) => store.busy[id]);
  const key = JSON.stringify([store.config.workspaces, ws?.id, chosen, busy, store.today]);
  if (key === topKey) return;
  topKey = key;
  const action = (label: string, fn: () => unknown, k: string, icon: string) => button(label, fn, { class: icon, disabled: busy || !chosen.length, 'data-key': k });
  replaceKeeping(top,
    h('div', { class: 'row titlebar' }, h('img', { src: '../../assets/icon.svg', alt: '', class: 'logo' }), h('h1', {}, 'Git Board'),
      store.config.workspaces.length > 0 && button('Today', toggleToday, { class: 'i-today', 'data-key': 'today', 'aria-pressed': String(store.today), title: 'What needs you, in every workspace' }),
      store.config.workspaces.length > 0 && h('select', { 'aria-label': 'Workspace', 'data-key': 'ws', value: ws?.id, onchange: (e) => openWorkspace(e.target.value) }, store.config.workspaces.map((w) => h('option', { value: w.id }, w.name))),
      button('⋯', workspaceMenu, { class: 'quiet more', 'aria-label': 'Workspace actions', 'data-key': 'ws-menu' }),
      button('Add repos', (e) => openMenu(e.currentTarget, [{ label: 'From this computer', run: addRepos }, { label: 'Clone from an address', run: startCloning }, { label: 'New repo', run: startNew }, { label: 'Whole workspace from a file', run: setUpWorkspace }]), { 'data-key': 'add', 'aria-haspopup': 'menu' }), h('span', { class: 'grow' }), store.config.workspaces.length > 0 && button('Search', search, { class: 'quiet i-search', 'data-key': 'search-all', title: 'Search branches and actions (' + (os === 'mac' ? '⌘K' : 'Ctrl+K') + ')' }), button('Settings', showSettings, { class: 'quiet i-settings', 'data-key': 'settings' })),
    ...(store.today ? [h('div', { class: 'row bulk' }, h('span', { class: 'soft' }, 'What needs you, in every workspace'), button('Fetch all repos', fetchAll, { class: 'i-fetch', 'data-key': 'fetch-all' }), button('My work', showMyWork, { class: 'i-work', 'data-key': 'my-work', title: 'Your commits in every repo, by day' }))] : ids.length ? [h('div', { class: 'row bulk' }, action('Update everything', updateEverything, 'b0', 'i-update'), action('Commit', commitTogether, 'b7', 'i-commit'), action('Fetch', bulk.fetch, 'b1', 'i-fetch'), action('Pull', bulk.pull, 'b2', 'i-pull'), action('Push', bulk.push, 'b3', 'i-push'), action('Switch branch', bulk.switchTo, 'b4', 'i-switch'), action('New branch', bulk.newBranch, 'b5', 'i-branch'), action('Tag', bulk.tag, 'b8', 'i-tag'), action('Run sequence', bulk.sequence, 'b6', 'i-run'), button('More', (e) => openMenu(e.currentTarget, moreForAll()), { disabled: busy || !chosen.length, 'data-key': 'b9', 'aria-haspopup': 'menu' }), button('Find commits', findEverywhere, { class: 'quiet i-search', 'data-key': 'find-commits', title: 'In every branch of every repo here' }), h('span', { class: 'soft count' }, `${chosen.length} of ${ids.length} repos selected`))] : []));
}
function drawActivity() {
  const last = store.activity[0];
  const row = (a: ActivityEntry) => h('li', { class: a.ok ? '' : 'error' }, h('span', { class: 'soft' }, new Date(a.at).toLocaleTimeString()), h('span', { class: 'soft' }, a.cwd.split(/[\\/]/).at(-1)), h('code', {}, a.command), !a.ok && h('span', {}, a.message));
  replaceKeeping(activity, h('div', { class: 'row' },
    button(store.activityOpen ? 'Hide activity' : 'Show activity', () => { store.activityOpen = !store.activityOpen; drawActivity(); }, { class: 'quiet', 'data-key': 'activity', 'aria-expanded': String(store.activityOpen) }),
    !store.activityOpen && last && h('code', { class: last.ok ? 'last' : 'last error' }, last.command)),
  ...(store.activityOpen ? [h('ul', { 'data-scroll': 'activity' }, store.activity.length ? store.activity.map(row) : h('li', { class: 'empty' }, 'Git commands you run from here are listed here.'))] : []));
}
const drawAll = () => {
  if (dragging()) return;
  topKey = '';
  drawTop();
  if (store.today) { replaceKeeping(board, todayView()); return; }
  const ids = repoIds();
  if (!ids.length) {
    board.replaceChildren(h('div', { class: 'welcome' }, h('h2', {}, workspace() ? 'Add the repos you work on together' : 'See every branch of your projects in one place'),
      h('p', {}, 'Choose one repo, or a folder that contains several and tick the ones you want.'), h('div', { class: 'row' }, button('Add repos', addRepos, { class: 'primary' }), button('Clone repos', startCloning), button('Set up from a file', setUpWorkspace, { title: 'A workspace file a colleague saved' }))));
    return;
  }
  replaceKeeping(board, ...ids.map((id) => h('article', { 'data-repo': id, class: store.collapsed.has(id) ? 'collapsed' : '', 'data-scroll': id }, ...column(id))));
};

onChange({ repo: drawRepo, all: drawAll });
onImport(update);
window.board.onEvent((...[name, data]) => {
  if (name === 'progress') { store.progress[data.repoId] = data.run; drawRepo(data.repoId); }
  if (name === 'update') showUpdate(data);
  if (name === 'cloning') showCloning(data);
  if (name === 'activity') { store.activity.unshift(data); store.activity.length = Math.min(store.activity.length, 200); drawActivity(); }
});

/** Quiet background fetch. A failure only shows in the activity list, so being offline isn't nagging. */
let lastFetch = 0;
const autoFetch = async () => {
  if (!store.config.prefs.autoFetch) return;
  lastFetch = Date.now();
  await Promise.all(shownIds().filter((id) => store.config.repos[id].remote && !store.busy[id]).map(async (id) => {
    const before = store.repos[id];
    await window.board.call('fetch', { repoId: id });
    await refresh(id);
    const names = newOnRemote(before, store.repos[id]);
    if (names.length) tell(`${store.config.repos[id].name}: new commits`, `On the remote for ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`);
  }));
};
const fetchAll = async () => {
  const ids = shownIds().filter((id) => store.config.repos[id].remote);
  const failed = (await Promise.all(ids.map((id) => act(id, 'Fetching', 'fetch').then(() => null, () => store.config.repos[id].name)))).filter(Boolean);
  if (failed.length) toast(`Couldn't fetch ${failed.join(', ')}. See the activity list for the reason.`, 'error'); else toast('All repos fetched.');
};
const tick = () => { if (!document.hidden) refreshAll(); };

/** What was typed, ticked and folded in, so closing the app or installing an update loses nothing. */
const VIEW = 'view';
let savedView = localStorage.getItem(VIEW);
const keepView = () => {
  const known = (ids: Iterable<string>) => [...ids].filter((id) => store.config.repos[id]);
  const view: SavedView = { repos: Object.fromEntries(known(Object.keys(store.ui)).map((id) => [id, packRepo(store.ui[id]!)])), collapsed: known(store.collapsed), unselected: known(store.unselected) };
  const text = JSON.stringify(view);
  if (text !== savedView) { localStorage.setItem(VIEW, text); savedView = text; }
};

await loadConfig();
const last = unpackView(savedView);
for (const [id, ui] of Object.entries(last.repos)) store.ui[id] = { ...freshUi(), ...ui };
last.collapsed.forEach((id) => store.collapsed.add(id));
last.unselected.forEach((id) => store.unselected.add(id));
setInterval(keepView, 2000);
addEventListener('pagehide', keepView);
applyPrefs();
drawAll();
drawActivity();
api('getUpdate').then(showUpdate, () => {});
await refreshAll();
autoFetch();
readPullRequests();
addEventListener('focus', tick);
document.addEventListener('visibilitychange', tick);
setInterval(tick, 10_000);
setInterval(() => readPullRequests(), 60_000);
setInterval(() => { if (Date.now() - lastFetch >= store.config.prefs.fetchMinutes * 60_000 - 1000) autoFetch(); }, 60_000);
