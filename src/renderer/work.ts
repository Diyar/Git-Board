import { h, button, ago, plural, askText, ask, openMenu, asError, complain, toast, type Child } from './ui.js';
import { commitMenu, discard } from './commit-tools.js';
import { isDiscarded } from './discarded.js';
import { store, uiOf, api, act, run, report, redraw, clearCommit, pull, editorName, startHere, type RepoUi, type Slot, type Slots, type TabName } from './store.js';
import { branchOptions, runNotice, sequencePanel } from './sequence.js';
import { diffView } from './diff.js';
import { blockIsOn, partsOf, toggleParts, unitsOf } from './parts.js';
import { showBlame } from './blame.js';
import { showFileHistory } from './file-history.js';
import { layOut } from './graph.js';
import { branchNames, graphCell, graphWidth } from './graph-view.js';
import { compareBranches } from './branch-tools.js';
import { newBranch } from './column.js';
import { newTag } from './tags.js';
import { writeButton, fixButton, fixWithAi } from './ai.js';
import type { ApiArgs, Change, ChangeKind, Commit, CommitMark, HistoryFilter, HistoryPage, IgnoreWhat, Place, PlaceStatus, RepoAction, RepoView, Side } from '../shared/types.js';

export const KIND: Record<ChangeKind, string> = { modified: 'Edited', new: 'New', deleted: 'Deleted', renamed: 'Renamed', conflict: 'Conflict' };
/** Loads something for a panel and drops the answer if the user has moved on. */
const load = async <S extends keyof Slots>(id: string, slot: S, key: string, get: () => Promise<Slots[S]>) => {
  const ui: { [K in S]?: Slot<Slots[S]> | null } = uiOf(id);
  ui[slot] = { key, data: null };
  redraw(id);
  const data = await report(get());
  if (ui[slot]?.key !== key) return;
  ui[slot] = { key, data: data ?? { text: '' } };
  redraw(id);
};

const loadPlaces = (id: string, oid: string) => load(id, 'places', oid, () => api('commitPlaces', { repoId: id, oid }));

const markResolved = async (id: string, path: string) => {
  const r = await run(id, 'Marking', 'markResolved', { paths: [path] });
  if (r?.markers.length && await ask({ title: 'Conflict markers are still in this file', action: 'Mark resolved anyway',
    message: `“${path}” still contains lines such as <<<<<<< or >>>>>>>. Mark it resolved only if they belong there.` }))
    await run(id, 'Marking', 'markResolved', { paths: [path], force: true });
};

/** What the two versions of a conflicted file are. In a rebase the branch below comes first, and the user's own commit is the one coming in. */
const sidesOf = ({ operation, head }: RepoView): [ours: string, theirs: string] => {
  const here = `Version of ${head.branch ?? 'this branch'}`;
  if (operation === 'rebase') return ['Version of the branch you rebase onto', 'Version of your commit'];
  return [here, operation === 'merge' ? 'Version being merged in' : operation === 'cherry-pick' ? 'Version of the commit' : operation === 'revert' ? 'Version with the commit taken back' : 'Version from the stash'];
};
const keepMenu = (id: string, state: RepoView, path: string) => (e: MouseEvent & { currentTarget: HTMLElement }) => {
  const [ours, theirs] = sidesOf(state);
  const keep = async (side: 'ours' | 'theirs') => { if (await run(id, 'Resolving', 'keepSide', { path, side }, `Resolved ${path} with one version.`)) { uiOf(id).open = null; redraw(id); } };
  openMenu(e.currentTarget, [{ label: ours, run: () => keep('ours') }, { label: theirs, run: () => keep('theirs') }]);
};
/** After bringing or reverting was found to conflict: offers to do it anyway, with the conflicts to resolve under Changes. */
const offerResolve = async (id: string, what: 'bring' | 'revert', oids: string[], branch: string, files: string[]) => {
  const away = store.repos[id]?.head?.branch !== branch;
  const yes = await ask({ title: what === 'bring' ? `This conflicts with ${branch}` : 'Later commits changed the same lines', action: away ? `Switch to ${branch} and resolve` : 'Resolve it here',
    message: `In ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}. Nothing was changed yet. You can resolve it under Changes, or stop there to get ${branch} back as it was.` });
  if (!yes) return false;
  const r = await report(startHere(id, { what, oids, branch }));
  if (!r) return false;
  if (r.status === 'resolving') { Object.assign(uiOf(id), { tab: 'changes', open: null }); redraw(id); toast('Resolve the files with a conflict, then choose Continue.'); } else toast(`Done on ${branch}. Push it when you are ready.`);
  return true;
};

/** Offers what to ignore for a new file: itself, its folder, or everything that ends the same. */
const ignoreMenu = (id: string, path: string) => (e: MouseEvent & { currentTarget: HTMLElement }) => {
  const ignore = (what: IgnoreWhat) => () => run(id, 'Ignoring', 'ignoreFile', { path, what }, (v) => `Added ${v.line} to .gitignore.`);
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const ending = /[^/.][^/]*(\.[^/.]+)$/.exec(path)?.[1];
  openMenu(e.currentTarget, [{ label: 'Ignore this file', run: ignore('file') }, folder !== '' && { label: `Ignore the folder ${folder}`, run: ignore('folder') }, ending !== undefined && { label: `Ignore every ${ending} file`, run: ignore('ending') }]);
};
/** Loads the last commit into the form, with no file ticked, so nothing is added to it by accident. */
const startFixing = async (id: string, state: RepoView) => {
  const last = await report(api('lastCommit', { repoId: id }));
  if (!last) return;
  const ui = uiOf(id);
  ui.fixing = { oid: last.oid, message: ui.message, skip: ui.skip, left: ui.left };
  ui.left = new Map();
  ui.message = last.message;
  ui.skip = new Set(state.changes.map((c) => c.path));
  redraw(id);
};
const stopFixing = (ui: RepoUi) => { if (ui.fixing) { ui.message = ui.fixing.message; ui.skip = ui.fixing.skip; ui.left = ui.fixing.left; ui.fixing = null; } };

const blocksIn = (ui: RepoUi) => (ui.open?.data && 'blocks' in ui.open.data ? unitsOf(ui.open.data.text, ui.open.data.blocks ?? []).flat() : []);
/** Commits. When chosen parts no longer fit, unticks those files, so they can't go in whole by accident. */
const tryCommit = async (id: string, work: () => Promise<unknown>, success: string) => {
  const ui = uiOf(id);
  try { await work(); toast(success); return true; } catch (problem) {
    const e = asError(problem);
    complain(e);
    if (e.code === 'BLOCKS_CHANGED') { for (const p of ui.left.keys()) ui.skip.add(p); ui.left.clear(); ui.open = null; redraw(id); }
    return false;
  }
};

const changesTab = (id: string, state: RepoView) => {
  const ui = uiOf(id);
  if (ui.fixing && ui.fixing.oid !== state.head.oid && !store.busy[id]) stopFixing(ui); // it is no longer the last commit
  const { fixing } = ui;
  const merging = !!state.operation;
  const other = merging && state.operation !== 'merge' ? state.operation : null;
  const inRun = state.run?.status === 'resolving';
  const files = state.changes;
  const usable = files.filter((c) => c.kind !== 'conflict');
  const ticked = usable.filter((c) => !ui.skip.has(c.path));
  const busy = !!store.busy[id];
  const some = ticked.length > 0 && ticked.length < files.length; // then only the ticked ones are stashed
  const filled = (c: Change) => c.kind === 'conflict' && !!state.run?.remembered?.includes(c.path);
  const row = (c: Change) => {
    const part = ui.left.get(c.path);
    return h('li', { class: ui.open?.key === c.path ? 'open' : '' },
    h('div', { class: 'file-row' },
      !merging && c.kind !== 'conflict' && h('input', { type: 'checkbox', checked: !ui.skip.has(c.path), indeterminate: ui.left.has(c.path), 'aria-label': `Include ${c.path}`, 'data-key': `tick-${c.path}`,
        onchange: (e) => { ui.left.delete(c.path); if (e.target.checked) ui.skip.delete(c.path); else ui.skip.add(c.path); redraw(id); } }),
      button([h('span', { class: `kind ${c.kind}` }, KIND[c.kind]), h('span', { class: 'path', dir: 'auto', title: c.path }, c.from ? `${c.path} (was ${c.from})` : c.path)],
        () => { if (ui.open?.key === c.path) { ui.open = null; redraw(id); } else load(id, 'open', c.path, () => api('fileDiff', { repoId: id, path: c.path })); }, { class: 'file', 'data-key': `file-${c.path}`, 'aria-expanded': String(ui.open?.key === c.path) }),
      part && h('span', { class: 'soft' }, `${part.all.length - part.off.size} of ${part.all.length} changed lines`),
      c.kind !== 'deleted' && button('Open', () => report(api('openEditor', { repoId: id, path: c.path })), { class: 'quiet', title: `Open in ${editorName()}`, 'aria-label': `Open ${c.path} in ${editorName()}` }),
      c.untracked && button('Ignore', ignoreMenu(id, c.path), { class: 'quiet', disabled: busy, title: 'Leave it out of git with a line in .gitignore', 'aria-label': `Ignore ${c.path}`, 'data-key': `ignore-${c.path}` }),
      !merging && c.kind !== 'conflict' && !state.head.unborn && button('Discard', () => discard(id, [c.path]), { class: 'quiet', disabled: busy, title: 'Take these changes out. They are kept under Stashes until you delete them there.', 'aria-label': `Discard the changes in ${c.path}`, 'data-key': `discard-${c.path}` }),
      c.kind === 'conflict' && !filled(c) && fixButton(id, c.path, busy),
      filled(c) && button('Start over', async () => { if (await run(id, 'Starting over', 'startOver', { path: c.path })) { ui.open = null; redraw(id); } }, { disabled: busy, title: 'Bring the conflict back and forget the remembered fix' }),
      c.kind === 'conflict' && button('Keep one version', keepMenu(id, state, c.path), { disabled: busy, title: 'Settle the whole file with one of its two versions', 'aria-haspopup': 'menu', 'data-key': `keep-${c.path}` }),
      c.kind === 'conflict' && button('Mark resolved', () => markResolved(id, c.path), { disabled: busy })),
    filled(c) && h('p', { class: 'soft filled' }, 'Filled in the way you fixed this conflict before. Check it, then mark it resolved.'),
    ui.open?.key === c.path && [
      h('div', { class: 'row' }, h('span', { class: 'grow' }), c.kind !== 'new' && [button('File history', () => showFileHistory(id, c.from ?? c.path), { class: 'quiet' }), c.kind !== 'deleted' && !(ui.open.data && 'images' in ui.open.data && !ui.open.data.text.includes('\n@@')) && button('Who changed it', () => showBlame(id, c.path), { class: 'quiet', title: 'Who last changed each line' })]),
      diffView(ui.open.data, { path: c.path, again: (how) => api('fileDiff', { repoId: id, path: c.path, how }), picker: merging ? undefined : { isOn: (b) => blockIsOn(ui, c.path, b), toggle: (ids) => { toggleParts(ui, c.path, blocksIn(ui), ids); redraw(id); } } })]);
  };
  const fixLast = () => state.head.oid && !state.head.unborn && button('Fix last commit', () => startFixing(id, state), { class: 'quiet', disabled: busy, title: 'Change its message or add files, while it is not pushed', 'data-key': 'fix-last' });
  if (!files.length && !merging && !fixing) return h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'No uncommitted changes.'), h('div', { class: 'row' }, fixLast()));
  const conflicts = files.filter((c) => c.kind === 'conflict' && !filled(c)).map((c) => c.path);
  return h('div', { class: 'panel' },
    inRun && runNotice(id, state),
    conflicts.length > 1 && h('div', { class: 'row' }, h('span', { class: 'soft grow' }, `${conflicts.length} files with conflicts`), button('Fix all with AI', () => fixWithAi(id, conflicts), { class: 'i-ai', disabled: busy || !!ui.asking })),
    !merging && usable.length > 1 && h('div', { class: 'row' }, h('span', { class: 'soft grow' }, `${ticked.length} of ${plural(usable.length, 'file')} ticked`),
      button(ticked.length === usable.length ? 'Untick all' : 'Tick all', () => { ui.left.clear(); ui.skip = new Set<string>(ticked.length === usable.length ? usable.map((c) => c.path) : []); redraw(id); }, { class: 'quiet' })),
    h('ul', { class: 'file-list', 'data-scroll': 'files' }, files.slice(0, 500).map(row)),
    files.length > 500 && h('p', { class: 'empty' }, `${files.length - 500} more files are not shown, but ticked ones are still committed.`),
    other ? h('div', { class: 'row' },
      button(`Continue ${other}`, async () => {
        const r = await run(id, 'Continuing', 'continueOperation', {}, (v) => v.status === 'finished' && `The ${other} is finished.`);
        if (r?.status === 'conflict') toast(`Stopped at the next conflict, in: ${r.files.join(', ')}.`, 'error');
        if (r?.status === 'paused') toast(`The ${other} stopped again, where it was told to.`);
      }, { class: 'primary', disabled: busy || files.some((c) => c.kind === 'conflict') }),
      button(`Stop ${other}`, () => run(id, 'Stopping', 'abortOperation', {}, `The ${other} was stopped. The branch is back where it was.`), { disabled: busy }))
      : merging ? !inRun && h('div', { class: 'row' },
      button('Finish merge', () => run(id, 'Finishing', 'finishMerge', {}, 'Merge committed.'), { class: 'primary', disabled: busy || files.some((c) => c.kind === 'conflict') }),
      button('Stop merge', () => run(id, 'Stopping', 'abortMerge', {}, 'Merge stopped.')))
      : h('form', { class: 'commit', onsubmit: async (e) => {
        e.preventDefault();
        const paths = ticked.map((c) => c.path);
        if (fixing) {
          const fixed = await tryCommit(id, () => act(id, 'Changing the commit', 'fixLastCommit', { oid: fixing.oid, paths, message: ui.message, parts: partsOf(ui, paths) }), 'Last commit changed.');
          if (fixed) { stopFixing(ui); ui.open = null; ui.history = null; redraw(id); }
          return;
        }
        if (await tryCommit(id, () => act(id, 'Committing', 'commit', { paths, message: ui.message, parts: partsOf(ui, paths) }), `Committed ${plural(ticked.length, 'file')} to ${state.head.branch ?? 'HEAD'}.`)) { clearCommit(id); redraw(id); }
      } },
      fixing && h('p', { class: 'soft' }, files.length ? 'Changing the last commit. Tick files to add them to it.' : 'Changing the message of the last commit.'),
      h('textarea', { rows: Math.min(8, Math.max(2, ui.message.split('\n').length)), disabled: ui.asking === 'commit', onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); const go = e.target.form?.querySelector<HTMLButtonElement>('[type=submit]'); if (go && !go.disabled) e.target.form!.requestSubmit(); } }, placeholder: 'What changed, and why', 'aria-label': 'Commit message', 'data-key': 'message', dir: 'auto', value: ui.message,
        oninput: (e) => { ui.message = e.target.value; e.target.form!.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = busy || (!ticked.length && !fixing) || !ui.message.trim(); } }),
      h('div', { class: 'row' },
        h('button', { type: 'submit', class: 'primary', disabled: busy || (!ticked.length && !fixing) || !ui.message.trim() }, !fixing ? `Commit ${plural(ticked.length, 'file')}` : ticked.length ? `Change last commit, adding ${plural(ticked.length, 'file')}` : 'Change last commit'),
        fixing ? button('Cancel', () => { stopFixing(ui); redraw(id); }, { disabled: busy }) : [writeButton(id, ticked.map((c) => c.path), busy || !ticked.length),
        button(some ? `Stash ${plural(ticked.length, 'file')}` : 'Stash all', async () => {
          const paths = some ? ticked.map((c) => c.path) : undefined;
          const r = await askText({ title: some ? `Stash ${plural(ticked.length, 'ticked file')}` : 'Stash all changes', label: 'Name (optional)', action: 'Stash changes', required: false,
            hint: some ? `Sets the ticked files aside${ui.left.size ? ', whole, also those of which you ticked only parts' : ''}. The others stay. Bring them back from the Stashes tab.` : 'Sets every change aside, including new files. Bring them back from the Stashes tab.' });
          if (r) run(id, 'Stashing', 'stashSave', { message: r.text, paths }, 'Changes stashed.');
        }, { disabled: busy || !files.length }), fixLast()], button('⋯', commitMenu(id, ticked.map((c) => c.path)), { class: 'quiet more', 'aria-label': 'More for the ticked files', title: 'Co-authors, template and discard', 'aria-haspopup': 'menu', 'data-key': 'commit-menu' }))));
};

const PLACE: Record<PlaceStatus, string> = { has: 'Has it', copy: 'Has it as a copy', remote: 'On the remote, not pulled yet', missing: 'Doesn’t have it' };
/** Branches a saved sequence would carry the commit to, with that sequence's name. */
const carried = (id: string, local: Place[]) => {
  const by = new Map<string, string>();
  for (const seq of store.config.repos[id].sequences) {
    const has = new Set(local.filter((b) => b.status === 'has' || b.status === 'copy').map((b) => `refs/heads/${b.name}`));
    for (const s of seq.steps) if (!s.off && has.has(s.from) && !has.has(s.into)) { has.add(s.into); by.set(s.into.slice(11), seq.name); }
  }
  return by;
};
const placesList = (id: string, oid: string) => {
  const slot = uiOf(id).places;
  if (!slot?.data) return h('p', { class: 'empty' }, 'Looking for it in your branches');
  if (!slot.data.local) return null;
  const { local, remoteOnly, isMerge } = slot.data;
  const by = carried(id, local);
  const busy = !!store.busy[id];
  const again = () => loadPlaces(id, oid);
  const bringTo = async (branch: string) => {
    const r = await run(id, 'Bringing the commit', 'bringCommits', { oids: [oid], branch }, (v) => v.status === 'brought' && `Added to ${branch}. Push it when you are ready.`);
    if (r?.status === 'conflict' && await offerResolve(id, 'bring', [oid], branch, r.files)) return;
    if (r) again();
  };
  const order: PlaceStatus[] = ['has', 'copy', 'remote', 'missing'];
  return h('div', { class: 'places' }, h('b', {}, 'Where this commit is'),
    h('ul', {}, [...local].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)).map((b) => h('li', {},
      h('span', { class: `mark ${{ has: 'done', copy: 'done', remote: 'waiting', missing: 'clear' }[b.status]}` }), h('span', { class: 'branch-name', dir: 'auto' }, b.name),
      h('span', { class: 'soft grow' }, b.status === 'missing' && by.has(b.name) ? `Comes with “${by.get(b.name)}”` : PLACE[b.status]),
      b.status === 'remote' && button('Pull', async () => { await pull(id, b.name); again(); }, { disabled: busy }),
      b.status === 'missing' && !isMerge && button('Bring it here', () => bringTo(b.name), { disabled: busy, class: by.has(b.name) ? 'quiet' : '', 'aria-label': `Bring it to ${b.name}` })))),
    remoteOnly.length > 0 && h('p', { class: 'soft' }, `Also on the remote in ${remoteOnly.slice(0, 5).join(', ')}${remoteOnly.length > 5 ? ` and ${remoteOnly.length - 5} more` : ''}.`),
    isMerge && h('p', { class: 'soft' }, 'This is a merge. To bring it to another branch, merge the branch instead.'));
};

/** What can be done from an older commit. */
const commitActions = (id: string, state: RepoView, oid: string) => {
  const slot = uiOf(id).places;
  const here = slot?.key === oid && slot.data?.local?.some((p) => p.name === state.head.branch && p.status === 'has');
  const busy = !!store.busy[id];
  const revert = async () => {
    const r = await run(id, 'Reverting', 'revertCommit', { oid }, (v) => v.status === 'reverted' && `Reverted on ${v.branch}. Push it when you are ready.`);
    if (r?.status === 'conflict') await offerResolve(id, 'revert', [oid], r.branch, r.files);
  };
  return h('div', { class: 'row commit-actions' },
    button('New branch here', () => newBranch(id, oid), { disabled: busy }), button('Tag', () => newTag(id, oid, `commit ${oid.slice(0, 10)}`), { disabled: busy }),
    here && button('Revert', revert, { disabled: busy, title: `Take these changes back with a new commit on ${state.head.branch}` }),
    button('Copy id', async () => { await report(api('copyText', { text: oid })); toast('Copied the commit id.'); }, { class: 'quiet', title: oid }),
    store.config.repos[id].remote && button('Open on website', () => report(api('openCommit', { repoId: id, oid })), { class: 'quiet' }));
};

const WHERE: Record<Side, { sign: string; one: string; many: string }> = {
  remote: { sign: '↓', one: 'Remote only, not pulled yet', many: 'Remote only, not pulled into' },
  local: { sign: '↑', one: 'Local only, not pushed yet', many: 'Local only, not pushed from' },
};
/** Says which side a commit is on. Branches are named when more than one is shown. */
const markLines = (marks: CommitMark[], named: boolean) => (['remote', 'local'] as const).map((side) => {
  const mine = marks.filter((m) => m.side === side);
  if (!mine.length) return null;
  const names = mine.flatMap((m) => m.branch ?? []);
  const { sign, one, many } = WHERE[side];
  const text = !names.length ? 'Remote only, in none of your branches' : !named ? one : `${many} ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;
  return h('span', { class: `only ${side}`, title: names.length > 3 ? names.join(', ') : null }, `${sign} ${text}`);
});

/** Brings the ticked commits to a branch. They stay ticked until that worked. */
const bringPicked = async (id: string, branch: string) => {
  const ui = uiOf(id);
  const oids = [...ui.picks ?? []];
  const r = await run(id, 'Bringing the commits', 'bringCommits', { oids, branch }, (v) => v.status === 'brought' && `Added ${plural(v.count, 'commit')} to ${branch}.${v.count < oids.length ? ' It had the others already.' : ''} Push it when you are ready.`);
  if (r?.status === 'brought' || (r?.status === 'conflict' && await offerResolve(id, 'bring', oids, branch, r.files))) { ui.picks = null; redraw(id); }
};
const pickBar = (id: string, state: RepoView) => {
  const ui = uiOf(id);
  if (!ui.picks) return null;
  const into = state.branches.find((b) => b.name === ui.pickInto)?.name ?? state.head.branch ?? state.branches[0]?.name;
  return h('div', { class: 'row pick-bar' }, h('span', { class: 'soft' }, ui.picks.size ? `${plural(ui.picks.size, 'commit')} ticked` : 'Tick the commits'), h('label', { class: 'inline' }, 'Bring to', h('select', { value: into, 'data-key': 'pick-into', onchange: (e) => { ui.pickInto = e.target.value; } }, state.branches.map((b) => h('option', { value: b.name }, b.name)))),
    button('Bring commits', (e) => bringPicked(id, e.currentTarget.closest('.pick-bar')!.querySelector('select')!.value), { class: 'primary', disabled: !!store.busy[id] || !ui.picks.size, 'data-key': 'pick-go' }), button('Cancel', () => { ui.picks = null; redraw(id); }));
};
const historyTab = (id: string, state: RepoView) => {
  const ui = uiOf(id);
  const refs = [...state.branches, ...state.remoteBranches];
  // Opened from a branch's ↓ count: only what its remote copy has and it doesn't.
  const behind = ui.incoming ? state.branches.find((b) => b.ref === ui.incoming && b.behind && b.upstreamRef) : undefined;
  if (ui.incoming && !behind) ui.incoming = null;
  const search = behind ? '' : ui.historySearch ?? '';
  const wanted = behind?.upstreamRef ? behind.upstreamRef : ui.historyRef === 'all' || refs.some((b) => b.ref === ui.historyRef) ? ui.historyRef! : 'local';
  const filter = behind ? {} : ui.filter ?? {};
  const filtered = Object.values(filter).some((v) => v);
  const several = wanted === 'all' || wanted === 'local';
  const side = behind ? undefined : ui.historySide;
  // Any branch or remote copy that moves can change the marks, so all of them are part of the key.
  const tip = behind ? refs.find((b) => b.ref === wanted)?.oid : `${state.head.oid} ${refs.map((b) => `${b.oid}${b.upstreamRef ?? ''}`).join('')}`;
  const key = `${wanted} ${tip} ${behind ? behind.oid : ''} ${side ?? ''} ${search} ${JSON.stringify(filter)}`;
  const get = async (skip: number) => {
    const page = await report<Partial<HistoryPage>>(behind ? api('log', { repoId: id, ref: wanted, skip, notIn: behind.ref }).then((found) => ({ rows: found.map((c) => ({ ...c, marks: [] })) }))
      : api('history', { repoId: id, ref: wanted, side, skip, search, filter }));
    if (ui.history?.key !== key) return;
    const rows = page?.rows;
    ui.history.counts = page?.counts;
    ui.history.rows = [...(skip ? ui.history.rows ?? [] : []), ...(rows ?? [])];
    ui.history.more = rows?.length === 50;
    redraw(id);
  };
  if (ui.history?.key !== key) { ui.history = { key, rows: null, more: false, counts: ui.history?.counts }; get(0); }
  const { rows, more, counts } = ui.history;
  const sideTab = (which: Side | undefined, label: string, title: string) => button(label, () => { ui.historySide = which; ui.commit = null; redraw(id); },
    { role: 'tab', 'aria-selected': String(side === which), title, 'data-key': `side-${which ?? 'both'}` });
  const count = (n?: number) => (n === undefined ? '' : ` (${n})`);
  const nothing = search || filtered ? several ? 'No commit matches.' : 'No commit matches. Try “All branches”.'
    : side === 'remote' ? 'Nothing on the remote that you don’t have, as of the last fetch.' : side === 'local' ? 'Everything here is on the remote.' : 'No commits yet.';
  const open = ui.commit;
  // A search or a single side leaves out commits, so there are no lines to draw between the rest.
  const whole = !behind && !side && !search && !filtered;
  const setFilter = (field: keyof HistoryFilter, value: string, wait: number) => {
    ui.filterTyped = { ...ui.filterTyped, [field]: value };
    clearTimeout(ui.filterTimer);
    ui.filterTimer = setTimeout(() => { ui.filter = Object.fromEntries(Object.entries(ui.filterTyped ?? {}).filter(([, v]) => v.trim())); ui.commit = null; redraw(id); }, wait);
  };
  const filterField = (field: keyof HistoryFilter, label: string, type: 'text' | 'date', placeholder?: string) => h('label', { class: 'inline' }, label, h('input', { type, placeholder, spellcheck: 'false', value: ui.filterTyped?.[field] ?? '', 'data-key': `filter-${field}`,
    // A date being typed is a valid one several times before it is finished.
    oninput: (e) => setFilter(field, e.target.value, type === 'date' ? 900 : 300) }));
  const graph = whole && store.config.prefs.graph && rows?.length ? layOut(rows) : null;
  const names = branchNames(state);
  const graphed = (c: Commit, i: number, ...content: Child[]) => {
    const li = h('li', { class: `${open?.key === c.oid ? 'open' : ''}${graph ? ' graphed' : ''}` }, content);
    if (graph) { li.style.setProperty('--graph', `${graphWidth(graph.lanes)}px`); li.prepend(graphCell(graph.rows[i], graph.lanes, c.parents.length > 1, c.oid === state.head.oid)); }
    return li;
  };
  const detail = () => {
    if (!open?.data) return h('p', { class: 'empty' }, 'Loading');
    return h('div', { class: 'detail' }, h('pre', { dir: 'auto' }, open.data.message), h('p', { class: 'soft' }, `Commit ${open.key.slice(0, 10)}`), commitActions(id, state, open.key), placesList(id, open.key), h('ul', { class: 'file-list' }, open.data.files?.map((f) => h('li', {},
      button([h('span', { class: `kind ${f.kind}` }, KIND[f.kind]), h('span', { class: 'path', dir: 'auto' }, f.path)],
        () => { const k = `${open.key} ${f.path}`; if (ui.commitFile?.key === k) { ui.commitFile = null; redraw(id); } else load(id, 'commitFile', k, () => api('commitDiff', { repoId: id, oid: open.key, path: f.path, from: f.from })); }, { class: 'file' }),
      ui.commitFile?.key === `${open.key} ${f.path}` && [h('div', { class: 'row' }, h('span', { class: 'grow' }), button('File history', () => showFileHistory(id, f.path), { class: 'quiet' })), diffView(ui.commitFile.data, { path: f.path, again: (how) => api('commitDiff', { repoId: id, oid: open.key, path: f.path, from: f.from, how }) })]))));
  };
  return h('div', { class: 'panel' },
    behind ? h('div', { class: 'notice' },
      h('p', {}, `${plural(behind.behind, 'new commit')} on ${behind.upstream}, not in your ${behind.name} yet.`),
      h('div', { class: 'row' },
        button('Pull', () => pull(id, behind.name), { class: 'primary', disabled: !!store.busy[id], 'data-key': 'pull-new' }),
        button('Show full history', () => { ui.incoming = null; ui.commit = null; redraw(id); }, { 'data-key': 'full-history' }),
        behind.current && h('span', { class: 'soft' }, 'You are on this branch, so pulling updates your files.')))
      : [h('div', { class: 'history-head' }, h('label', { class: 'inline' }, 'Branch', h('select', { value: wanted, 'data-key': 'history-ref', onchange: (e) => { ui.historyRef = e.target.value; ui.commit = null; redraw(id); } },
        h('option', { value: 'local' }, 'All local branches'), h('option', { value: 'all' }, 'All branches, remote ones too'), branchOptions(state, several ? null : wanted))),
      button('Compare branches', () => compareBranches(id, wanted.startsWith('refs/') ? wanted : undefined), { class: 'quiet', disabled: refs.length < 2, 'data-key': 'compare' }),
      button('Bring several', () => { ui.picks = ui.picks ? null : new Set(); redraw(id); }, { class: 'quiet', 'aria-pressed': String(!!ui.picks), title: 'Tick commits to copy to another branch', 'data-key': 'pick' }),
      h('label', { class: 'check', title: whole ? 'Draw the lines between commits' : 'Shown when every commit is listed, without a search' }, h('input', { type: 'checkbox', checked: store.config.prefs.graph, disabled: !whole, 'data-key': 'graph', onchange: async (e) => { store.config.prefs.graph = e.target.checked; redraw(id); await report(api('setPrefs', { prefs: { graph: e.target.checked } })); } }), 'Graph'), h('span', { class: 'grow' }),
      button(ui.filter ? 'Clear filter' : 'Filter', () => { clearTimeout(ui.filterTimer); ui.filterTyped = {}; ui.filter = ui.filter ? null : {}; ui.commit = null; redraw(id); }, { class: 'quiet', 'aria-expanded': String(!!ui.filter), title: 'By author, day, file or changed text', 'data-key': 'filter' }),
      h('input', { type: 'search', placeholder: 'Find by message or commit id', 'aria-label': 'Find a commit', 'data-key': 'history-search', value: ui.historyTyped ?? search, oninput: (e) => {
        ui.historyTyped = e.target.value;
        clearTimeout(ui.historyTimer);
        ui.historyTimer = setTimeout(() => { ui.historySearch = ui.historyTyped?.trim(); ui.commit = null; redraw(id); }, 300);
      } })),
      ui.filter && h('div', { class: 'row history-filter' }, filterField('author', 'Author', 'text', 'Name or email'), filterField('path', 'File', 'text', 'Part of its name or folder'), filterField('code', 'Changed text', 'text', 'Added or removed'), filterField('since', 'From', 'date'), filterField('until', 'To', 'date')),
      state.remoteBranches.length > 0 && h('div', { class: 'tabs small only-tabs', role: 'tablist', 'aria-label': 'Which commits' },
        sideTab(undefined, 'Everything', 'Commits without a mark are both here and on the remote'),
        sideTab('remote', `↓ Remote only${count(counts?.remote)}`, 'Fetched from the remote, not in your local branch yet'),
        sideTab('local', `↑ Local only${count(counts?.local)}`, 'In your local branch, not pushed yet'))],
    !behind && pickBar(id, state),
    !rows ? h('p', { class: 'empty' }, 'Loading') : !rows.length ? h('p', { class: 'empty' }, nothing)
      : h('ul', { class: 'commits', 'data-scroll': 'commits' }, rows.map((c, i) => graphed(c, i,
        h('div', { class: 'file-row' }, ui.picks && !behind && h('input', { type: 'checkbox', checked: ui.picks.has(c.oid), disabled: c.parents.length !== 1, title: c.parents.length > 1 ? 'A merge can’t be copied. Merge its branch instead.' : null, 'aria-label': `Bring ${c.subject}`, 'data-key': `pick-${c.oid}`, onchange: (e) => { if (e.target.checked) ui.picks?.add(c.oid); else ui.picks?.delete(c.oid); redraw(id); } }),
        button([names(c.oid, c.tags), h('span', { class: 'subject', dir: 'auto' }, c.subject), h('span', { class: 'soft' }, `${c.author}, ${ago(c.date)}`), markLines(c.marks, several)],
          () => { if (open?.key === c.oid) { ui.commit = null; redraw(id); } else { load(id, 'commit', c.oid, () => api('commitDetail', { repoId: id, oid: c.oid })); loadPlaces(id, c.oid); } }, { class: `commit-row${c.parents.length > 1 ? ' merge' : ''}`, 'data-key': c.oid, title: c.oid })),
        open?.key === c.oid && detail())),
      more && h('li', {}, button('Show more', () => get(rows.length)))));
};

const stashesTab = (id: string, state: RepoView) => {
  const ui = uiOf(id);
  const busy = !!store.busy[id];
  if (!state.stashes.length) return h('div', { class: 'panel' }, h('p', { class: 'empty' }, 'No stashes. Use “Stash all” under Changes to set work aside.'));
  const discarded = state.stashes.filter(isDiscarded).length;
  const files = (oid: string) => {
    if (!ui.stash?.data) return h('p', { class: 'empty' }, 'Loading');
    return h('ul', { class: 'stash-files' }, ui.stash.data.files?.map((f) => { const key = `${oid} ${f.path}`; const isOpen = ui.stashFile?.key === key; const args = { repoId: id, oid, path: f.path, from: f.from }; return h('li', {}, h('div', { class: 'file-row' },
      button([h('span', { class: `kind ${f.kind}` }, KIND[f.kind]), h('span', { class: 'path', dir: 'auto', title: f.path }, f.from ? `${f.path} (was ${f.from})` : f.path)], () => { if (isOpen) { ui.stashFile = null; redraw(id); } else load(id, 'stashFile', key, () => api('stashFileDiff', args)); }, { class: 'file', 'aria-expanded': String(isOpen), 'data-key': `stashed-${f.path}` }),
      button('Restore file', () => run(id, 'Restoring', 'stashRestoreFiles', { oid, paths: [f.path] }, `Restored ${f.path}. The stash was kept.`), { class: 'quiet', disabled: busy || !!state.operation, 'aria-label': `Restore ${f.path}`, 'data-key': `restore-${f.path}` })),
      isOpen && diffView(ui.stashFile!.data, { path: f.path, again: (how) => api('stashFileDiff', { ...args, how }) })); }));
  };
  return h('div', { class: 'panel' }, discarded > 0 && h('div', { class: 'row' }, h('span', { class: 'soft grow' }, `${plural(discarded, 'stash', 'stashes')} of discarded changes`), button('Delete discarded', () => run(id, 'Deleting', 'dropDiscarded', {}, (v) => `Deleted ${plural(v.count, 'stash', 'stashes')} of discarded changes.`), { class: 'danger-text', disabled: busy, 'data-key': 'drop-discarded' })),
    h('ul', { class: 'file-list', 'data-scroll': 'stashes' }, state.stashes.map((s) => h('li', {},
    button([isDiscarded(s) && h('span', { class: 'kind deleted' }, 'Discarded'), h('span', { class: 'path', dir: 'auto' }, isDiscarded(s) ? s.message.replace(/^On ([^:]+): Discarded: /, '$1: ') : s.message), h('span', { class: 'soft' }, ago(s.date))],
      () => { if (ui.stash?.key === s.oid) { ui.stash = null; redraw(id); } else load(id, 'stash', s.oid, async () => ({ files: await api('stashFiles', { repoId: id, oid: s.oid }) })); }, { class: 'file', 'aria-expanded': String(ui.stash?.key === s.oid), 'data-key': `stash-${s.index}` }),
    ui.stash?.key === s.oid && files(s.oid),
    h('div', { class: 'row' },
      button('Restore', () => run(id, 'Restoring', 'stashPop', { oid: s.oid }, 'Changes restored.'), { disabled: busy, title: 'Bring the changes back and remove the stash' }),
      button('Restore and keep', () => run(id, 'Restoring', 'stashApply', { oid: s.oid }, 'Changes restored. The stash was kept.'), { disabled: busy }),
      button('Delete', () => run(id, 'Deleting', 'stashDrop', { oid: s.oid }, 'Stash deleted.'), { disabled: busy, class: 'danger-text' }))))));
};

/** What the Merge tab should call attention to while another tab is open. */
const mergeMark = (id: string, state: RepoView, busy?: string): [tone: string, text: string] | null => {
  if (busy === 'Merging') return ['waiting', 'Merging now'];
  if (state.run?.status === 'conflict' || state.run?.status === 'resolving') return ['stuck', 'A merge needs you'];
  if (state.run?.message) return ['stuck', 'The last sequence stopped'];
  if (state.run?.changed.length) return ['done', 'Merged branches are ready to push'];
  if (store.forecast[id]?.flat().some((f) => f?.files.length) && state.previews.flat().some((p) => p.count)) return ['stuck', 'The next merge is expected to conflict'];
  if (state.previews.flat().some((p) => p.count)) return ['waiting', 'There are commits to merge'];
  return null;
};
type Panel = (id: string, state: RepoView) => HTMLElement;
/** Everything about one repo, one tab at a time. The open tab gets all the height there is. */
export const tabs = (id: string, state: RepoView, branchPanel: Panel) => {
  const ui = uiOf(id);
  const mark = mergeMark(id, state, store.busy[id]);
  const tab = (key: TabName, label: string, extra?: Child) => button([label, extra], () => { ui.tab = key; redraw(id); }, { role: 'tab', 'aria-selected': String(ui.tab === key), 'data-key': `tab-${key}` });
  const count = (n: number) => (n ? ` (${n})` : '');
  return [
    h('div', { class: 'tabs', role: 'tablist' },
      tab('changes', `Changes${count(state.changes.length)}`), tab('branches', 'Branches'),
      tab('merge', 'Merge', mark && h('span', { class: `mark ${mark[0]}`, role: 'img', title: mark[1], 'aria-label': mark[1] })),
      tab('history', 'History'), tab('stashes', `Stashes${count(state.stashes.length)}`)),
    { changes: changesTab, branches: branchPanel, merge: sequencePanel, history: historyTab, stashes: stashesTab }[ui.tab](id, state)];
};
