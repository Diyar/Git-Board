import { ask, askWithOption, asError, complain, toast, openDialog, h, plural } from './ui.js';
import type { LeftOut } from './parts.js';
import type { CommitFile, ActivityEntry, AiInfo, Answer, ApiArgs, ApiName, ApiProblem, ApiValue, Board, BoardConfig, CommitDetail, Confirm, Diff, HistoryFilter, HistoryPage, MarkedCommit, Places, PullAllResult, PullRequests, PullResult, RepoAction, RepoState, Run, Side, Step, StepForecast, Tag } from '../shared/types.js';

declare global { interface Window { board: Board } }

/** What a panel shows when loading failed. The reason was already reported. */
export interface Failed { text: ''; message?: undefined; files?: undefined; local?: undefined }
/** Something loaded for a panel. `data` is null until the answer arrives. */
export interface Slot<T> { key: string; data: T | Failed | null }
export interface Slots { open: Diff; commit: CommitDetail; commitFile: Diff; places: Places; stash: { files: CommitFile[]; text?: undefined }; stashFile: Diff }
export type TabName = 'changes' | 'branches' | 'merge' | 'history' | 'stashes';
/** What the user has open or typed in one repo. */
export type RepoUi = { [K in keyof Slots]?: Slot<Slots[K]> | null } & {
  tab: TabName;
  scope: 'local' | 'remote' | 'tags';
  /** The tags, once they were shown. `onRemote` is null until the remote answered. */
  tags?: { key: string; list: Tag[] | null; onRemote: string[] | null } | null;
  search: string;
  message: string;
  /** Paths left out of the next commit. */
  skip: Set<string>;
  /** Files of which only some blocks go into the next commit. */
  left: LeftOut;
  history: { key: string; rows: MarkedCommit[] | null; more: boolean; counts?: HistoryPage['counts'] } | null;
  /** A full ref, 'all', or every local branch with its remote copy when not set. */
  historyRef?: string;
  /** Show only the commits of one side. */
  historySide?: Side;
  historySearch?: string;
  historyTyped?: string;
  /** Narrows history down. Not set while its fields are hidden. */
  filter?: HistoryFilter | null;
  filterTyped?: HistoryFilter;
  filterTimer?: ReturnType<typeof setTimeout>;
  historyTimer?: ReturnType<typeof setTimeout>;
  /** The branch whose new remote commits are shown. */
  incoming?: string | null;
  /** Commits ticked to bring to another branch, while that is going on. */
  picks?: Set<string> | null;
  /** The branch to bring them to. */
  pickInto?: string;
  /** The last commit while it is being changed, and what the form held before. */
  fixing?: { oid: string; message: string; skip: Set<string>; left: LeftOut } | null;
  /** What the AI is working on: 'commit' or a file. */
  asking?: string | null;
};
interface Store {
  config: BoardConfig;
  /** Chosen provider and models; never the keys. */
  ai: AiInfo;
  /** Last state read from git, by repo id. */
  repos: Partial<Record<string, RepoState>>;
  /** Label of the running action, by repo id. */
  busy: Partial<Record<string, string>>;
  /** Expected conflicts per sequence and step, by repo id. */
  forecast: Partial<Record<string, StepForecast[][]>>;
  /** Open pull requests, by repo id. Empty while that is turned off. */
  requests: Partial<Record<string, PullRequests>>;
  /** Showing the Today view instead of one workspace. */
  today: boolean;
  /** Live sequence progress, by repo id. */
  progress: Partial<Record<string, Run>>;
  ui: Partial<Record<string, RepoUi>>;
  unselected: Set<string>;
  collapsed: Set<string>;
  activity: ActivityEntry[];
  activityOpen: boolean;
}

export const store: Store = {
  config: null!, // both are loaded before anything is drawn
  ai: null!,
  repos: {},
  busy: {},
  forecast: {},
  requests: {},
  today: false,
  progress: {},
  ui: {},
  unselected: new Set(),
  collapsed: new Set(),
  activity: [],
  activityOpen: false,
};
const hooks: { repo: (id: string) => void; all: () => void } = { repo: () => {}, all: () => {} };
export const onChange = (fns: typeof hooks) => Object.assign(hooks, fns);
export const redraw = (id: string) => hooks.repo(id);
export const redrawAll = () => hooks.all();

export const freshUi = (): RepoUi => ({ tab: 'changes', scope: 'local', search: '', message: '', skip: new Set(), left: new Map(), open: null, history: null, stash: null });
export const uiOf = (id: string): RepoUi => (store.ui[id] ??= freshUi());
/** Empties the commit form of a repo after its commit was made. */
export const clearCommit = (id: string) => Object.assign(uiOf(id), { message: '', skip: new Set(), left: new Map(), open: null, history: null, fixing: null });
export const editorName = () => {
  const { editor, editorProgram } = store.config.prefs;
  return editor === 'cursor' ? 'Grok Build' : editor === 'vscode' ? 'VS Code' : editorProgram.split(/[\\/]/).at(-1)!.replace(/\.(exe|app)$/i, '');
};
/** Opens History at one commit, whichever branch it is in. */
export const showInHistory = (id: string, oid: string) => {
  store.collapsed.delete(id);
  Object.assign(uiOf(id), { tab: 'history', historyRef: 'all', historySide: undefined, historySearch: oid, historyTyped: oid.slice(0, 10), filter: null, filterTyped: {}, incoming: null, commit: null });
  redraw(id);
  document.querySelector(`[data-repo="${CSS.escape(id)}"]`)?.scrollIntoView({ inline: 'nearest' });
};
export const workspace = () => store.config.workspaces.find((w) => w.id === store.config.activeWorkspace) ?? null;
export const repoIds = () => workspace()?.repoIds ?? [];
/** The repos on screen: every repo in the Today view, otherwise those of the open workspace. */
export const shownIds = () => (store.today ? Object.keys(store.config.repos) : repoIds());
export const selectedIds = () => repoIds().filter((id) => !store.unselected.has(id));

export class ApiError extends Error {
  readonly code: string;
  constructor(e: ApiProblem) { super(e.message); this.code = e.code; }
}
/** Leaves out the arguments object when an action needs none. */
type Rest<A> = {} extends A ? [args?: A] : [args: A];
/** What an action on one repo needs besides the repo. */
export type RepoArgs<K extends RepoAction> = Omit<ApiArgs<K>, 'repoId'>;
/** Calls the main process. When it answers with a question, asks the user and calls again. Returns undefined if they say no. */
export const api = async <K extends ApiName>(name: K, ...[args]: Rest<ApiArgs<K>>): Promise<ApiValue<K>> => {
  const r = await window.board.call(name, args ?? {}) as Answer<ApiValue<K> | Confirm>;
  if (!r.ok) throw new ApiError(r.error);
  const question = (r.value as Partial<Confirm> | null | undefined)?.confirm;
  if (!question) return r.value as ApiValue<K>;
  const { option } = question;
  const asking = { ...question, danger: /^Delete|^Stop/.test(question.action) };
  const yes = option ? await askWithOption({ ...asking, option }) : await ask(asking);
  const ticked = option && yes && typeof yes === 'object' && yes.ticked ? { [option.name]: true } : {};
  const again = { ...args, ...ticked, confirmed: true } as unknown as ApiArgs<K>;
  return yes ? api(name, ...([again] as Rest<ApiArgs<K>>)) : undefined as ApiValue<K>;
};
export const loadConfig = async () => { store.config = await api('getConfig'); store.ai = await api('getAi'); };

const seen: Record<string, string> = {};
const asked: Record<string, number> = {};
const shown: Record<string, number> = {};
export const refresh = async (id: string) => {
  const turn = asked[id] = (asked[id] ?? 0) + 1;
  let state: RepoState;
  try { state = await api('readRepo', { repoId: id }); } catch (e) { state = { state: 'error', message: asError(e).message }; }
  if (turn < (shown[id] ?? 0)) return; // a newer read already arrived
  shown[id] = turn;
  const text = JSON.stringify(state);
  if (seen[id] === text) return;
  seen[id] = text;
  store.repos[id] = state;
  redraw(id);
  lookAhead(id, state);
};
/** A system notification for when the board isn't in front. The main process checks the setting. */
export const tell = (title: string, body: string) => { if (!document.hasFocus()) window.board.call('notify', { title, body }); };
/** Works out expected conflicts after the board is already up to date, because trial merges take a moment. */
const lookAhead = async (id: string, state: RepoState) => {
  const wanted = state.previews?.flat().some((p) => p.count);
  const r = wanted ? await window.board.call('forecast', { repoId: id }) as Answer<StepForecast[][]> : { ok: true as const, value: [] };
  if (!r.ok || store.repos[id] !== state) return; // a newer state has its own forecast; reading the same state again starts none
  if (JSON.stringify(store.forecast[id] ?? []) === JSON.stringify(r.value)) { store.forecast[id] = r.value; return; }
  const files = (all: StepForecast[][] = []) => all.flat().flatMap((f) => f?.files ?? []);
  const fresh = store.forecast[id] && files(r.value).filter((f) => !files(store.forecast[id]).includes(f));
  if (fresh?.length) tell(`${store.config.repos[id].name}: conflict expected`, `The next merge would conflict in ${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''}.`);
  store.forecast[id] = r.value;
  redraw(id);
};
export const refreshAll = () => Promise.all(shownIds().map(refresh));

/** Runs one action on one repo: shows it as busy, then refreshes. Errors reach the caller. */
export const act = async <K extends RepoAction>(id: string, label: string, name: K, ...[args]: Rest<RepoArgs<K>>): Promise<ApiValue<K>> => {
  store.busy[id] = label;
  redraw(id);
  try { return await api(name, ...([{ repoId: id, ...args }] as unknown as Rest<ApiArgs<K>>)); } finally {
    delete store.busy[id];
    delete store.progress[id];
    await refresh(id);
    redraw(id);
  }
};
/** The message after an action worked, or how to make it from the answer. */
type Success<K extends RepoAction> = string | ((value: NonNullable<ApiValue<K>>) => string | false | undefined);
/** Same, for a button: reports the outcome as a message. */
export const run = async <K extends RepoAction>(id: string, label: string, name: K,
  ...[args, success]: {} extends RepoArgs<K> ? [args?: RepoArgs<K>, success?: Success<K>] : [args: RepoArgs<K>, success?: Success<K>]): Promise<ApiValue<K> | undefined> => {
  try {
    const value = await act(id, label, name, ...([args] as Rest<RepoArgs<K>>));
    if (value !== undefined && value !== null && success) { const text = typeof success === 'function' ? success(value) : success; if (text) toast(text); }
    return value;
  } catch (e) { complain(e); return undefined; }
};

/** What a fetch brought: the branches whose remote copy is now ahead of them. */
export const fetched = (id: string) => {
  const behind = (store.repos[id]?.branches ?? []).filter((b) => b.behind).map((b) => b.name);
  const names = behind.length > 3 ? `${behind.slice(0, 3).join(', ')} and ${behind.length - 3} more` : behind.join(', ');
  return `Fetched ${store.config.repos[id].name}. ${behind.length ? `New commits on the remote for ${names}. History shows them.` : 'Nothing new to pull.'}`;
};
export const pulled = (r: PullResult) => {
  if (r.status === 'updated') return `Pulled ${r.count} new ${r.count === 1 ? 'commit' : 'commits'} into ${r.branch}.`;
  if (r.status === 'up-to-date') return `${r.branch} is up to date.`;
  return r.status === 'ahead' ? `${r.branch} is up to date. It has commits you haven't pushed.` : undefined;
};
export const pull = async (id: string, branch: string) => {
  const r = await run(id, 'Pulling', 'pull', { branch }, pulled);
  if (r?.status !== 'diverged') return r;
  const yes = await ask({ title: 'Both sides have new commits', action: 'Merge them',
    message: `“${r.branch}” has ${r.ahead} commits here and ${r.behind} on the remote that the other side doesn't have. Merge the remote ones into your branch?` });
  if (yes) await merge(id, [{ from: `refs/remotes/${r.upstream}`, into: `refs/heads/${r.branch}` }], { skipFetch: true });
  return r;
};
/** Pulls every branch that is only behind, and says which ones it left alone and why. */
export const pullAll = async (id: string) => {
  const r = await run(id, 'Pulling all branches', 'pullAll');
  if (!r) return;
  const { good, bad } = asSentences(r);
  if (good.length) toast(good.join(' '));
  for (const text of bad) toast(text, 'error');
};
/** What pulling every branch did, in words. */
export const asSentences = ({ updated, diverged, blocked }: PullAllResult) => ({
  good: updated.length ? [`Pulled ${updated.map((u) => `${u.branch} (${plural(u.count, 'commit')})`).join(', ')}.`]
    : !diverged.length && !blocked.length ? ['Every branch already has everything from the remote.'] : [],
  bad: [...(diverged.length ? [`Skipped ${diverged.join(', ')}: new commits both here and on the remote. To merge them, choose Pull from the branch's ⋯ menu.`] : []),
    ...blocked.map((b) => `${b.branch} was not updated. ${b.message}`)],
});

/** Tries something that uncommitted changes can be in the way of, and then offers to stash them. */
export const withStash = async <T>(attempt: (stashFirst: boolean) => Promise<T>) => {
  try { return await attempt(false); } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'SWITCH_BLOCKED') throw e;
    const yes = await ask({ title: 'Your changes are in the way', action: 'Stash and go on',
      message: `${e.message} Stash them first? You can bring them back from the Stashes tab.` });
    return yes ? attempt(true) : undefined;
  }
};
export const switchBranch = (id: string, branch: string, remote = false) => withStash((stashFirst) =>
  act(id, 'Switching', remote ? 'switchToRemote' : 'switchTo', { branch, stashFirst }));
export const resolveRun = (id: string) => withStash((stashFirst) => act(id, 'Starting the merge', 'resolve', { stashFirst }));
export const startHere = (id: string, args: Omit<RepoArgs<'startHere'>, 'stashFirst'>) => withStash((stashFirst) => act(id, 'Starting', 'startHere', { ...args, stashFirst }));
export const report = async <T>(promise: Promise<T>, success?: string): Promise<T | undefined> => {
  try { const v = await promise; if (v !== undefined && success) toast(success); return v; } catch (e) { complain(e); return undefined; }
};

export const describeRun = (r: Run) => {
  if (r.status === 'done') {
    const tried = r.results.filter((x) => x.status !== 'skipped');
    const merged = tried.filter((x) => x.status !== 'up-to-date').length;
    return merged ? `Finished. ${merged} of ${plural(tried.length, 'step')} had something to merge.` : 'Everything was already up to date.';
  }
  if (r.status === 'conflict') return 'Stopped at a conflict.';
  return r.message;
};
/** Runs merge steps. Offers to go on without fetching when the remote can't be reached. */
export const merge = async (id: string, steps: Step[], { skipFetch = false, quiet = false } = {}) => {
  const work = async (args: { skipFetch: boolean }) => act(id, 'Merging', 'runSequence', { steps, ...args });
  let result = await report(work({ skipFetch }));
  if (result?.status === 'fetch-failed') {
    const yes = await openDialog({ title: `Couldn't fetch ${store.config.repos[id].name}`, action: 'Merge without fetching',
      body: [h('p', {}, 'Nothing was merged. You can go on with the branches as they are on this computer.'), h('p', { class: 'mono-block' }, result.message)] });
    result = yes ? await report(work({ skipFetch: true })) : undefined;
  }
  // The Merge tab holds what to do next: resolve, read why it stopped, or push.
  if (result && (result.status !== 'done' || result.changed.length)) { uiOf(id).tab = 'merge'; redraw(id); }
  if (result && !quiet) toast(describeRun(result), result.status === 'done' ? 'ok' : 'error');
  return result;
};
