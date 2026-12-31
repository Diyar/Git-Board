/** Types that the main process and the window both use. Nothing here exists when the app runs. */

// Settings

/** One merge of a sequence. Both are full refs, such as refs/heads/dev. */
export interface Step { from: string; into: string; off?: true }
export interface Sequence { id: string; name: string; steps: Step[] }
/** `sequence` is the id of the chosen one; the first counts when it is not set. */
export interface RepoConfig { id: string; path: string; name: string; remote: string | null; protected: string[]; sequences: Sequence[]; sequence?: string }
export interface Workspace { id: string; name: string; repoIds: string[] }
export interface Prefs {
  autoFetch: boolean;
  fetchMinutes: 5 | 15 | 30 | 60;
  theme: 'system' | 'light' | 'dark';
  accent: 'blue' | 'teal' | 'violet' | 'graphite';
  /** Dark mode has its own accent and background. */
  darkAccent: 'yellow' | 'blue' | 'teal' | 'violet' | 'graphite';
  dark: 'black' | 'grey' | 'blue';
  density: 'comfortable' | 'compact';
  text: 'normal' | 'small' | 'large';
  /** Draw the branch lines in History. */
  graph: boolean;
  notify: boolean;
  /** Closing the window keeps the app beside the clock. */
  tray: boolean;
  startup: boolean;
  /** Look for new versions, and install them where the system allows it. */
  updates: boolean;
  pushReview: 'always' | 'problems';
  /** Ask the git host about open pull requests, with the sign-in git uses. */
  pullRequests: boolean;
  /** 'cursor' is Grok Build, under the name it had before. Saved settings use it. */
  editor: 'vscode' | 'cursor';
}
export type ProviderId = 'claude' | 'openai' | 'google' | 'compatible';
export interface AiConfig { provider: ProviderId | 'none'; models: Record<ProviderId, string>; baseURL: string }
export interface AiFields { provider?: ProviderId | 'none'; models?: Partial<Record<ProviderId, string>>; baseURL?: string }
/** What the window knows about AI. Never the keys themselves. */
export interface AiInfo extends AiConfig { providers: { id: ProviderId; name: string; model: string }[]; hasKey: Record<ProviderId, boolean> }
export interface BoardConfig {
  version: 1;
  workspaces: Workspace[];
  repos: Record<string, RepoConfig>;
  runs: Record<string, Run>;
  activeWorkspace: string | null;
  prefs: Prefs;
  ai: AiConfig;
}

// A repo as read from git

export interface Ref {
  ref: string; oid: string; upstream: string | null; upstreamRef: string | null; date: string; symref: string; subject: string;
  ahead: number; behind: number; gone: boolean; current: boolean; worktree: string | null;
}
export interface Branch extends Ref { name: string }
export interface RemoteBranch extends Branch { remote: string; short: string }
export type ChangeKind = 'modified' | 'new' | 'deleted' | 'renamed' | 'conflict';
export interface Change { path: string; kind: ChangeKind; staged: boolean; untracked?: boolean; from?: string }
export interface Head { branch: string | null; detached: boolean; unborn: boolean; oid: string | null }
export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert';
export interface Stash { index: number; oid: string; date: string; message: string }
export interface RepoRead {
  state: 'ok'; message?: undefined; head: Head; changes: Change[]; branches: Branch[]; remoteBranches: RemoteBranch[]; remotes: string[];
  /** The default branch of each remote, by remote name. */
  defaultBranches: Record<string, string>;
  stashes: Stash[]; operation: Operation | null;
}
/** A folder that can't be shown. The empty fields let callers write `state.branches ?? []`. */
export interface RepoUnusable {
  state: 'missing' | 'not-a-repo' | 'error'; message?: string;
  head?: undefined; changes?: undefined; branches?: undefined; remotes?: undefined; previews?: undefined; run?: undefined; operation?: undefined;
}
export interface StepPreview { count: number; waits: boolean; missing: string | null; off?: true }
export interface RepoView extends RepoRead { previews: StepPreview[][]; run: Run | null; undo: Undoable | null }
/** The last action that can still be undone. `keepsFiles`: what it committed goes back to being uncommitted. */
export interface Undoable { label: string; branches: string[]; keepsFiles: boolean }
export type RepoState = RepoView | RepoUnusable;
/** Files expected to conflict in a step, or null when that can't be known. */
export type StepForecast = { files: string[] } | null;

/** `blocks` names each changed part, in order, when they can be committed separately. */
export interface Diff { text: string; truncated?: boolean; blocks?: string[] }
export interface Commit { oid: string; parents: string[]; author: string; date: string; subject: string }
export type Side = 'remote' | 'local';
/** The commit is only on this side of the branch. No branch: a remote commit that none of the local branches has. */
export interface CommitMark { side: Side; branch?: string }
export interface MarkedCommit extends Commit { marks: CommitMark[]; tags?: string[] }
/** Narrows down history. Days are written as 2026-12-31 and count whole; `path` is any part of a file name. */
export interface HistoryFilter { author?: string; since?: string; until?: string; path?: string }
/** `oid` is the tagged commit. */
export interface Tag { name: string; oid: string; date: string; subject: string; hasMessage: boolean }
export type IgnoreWhat = 'file' | 'folder' | 'ending';
/** One page of history. The counts cover everything shown, not only this page. */
export interface HistoryPage { rows: MarkedCommit[]; counts: Record<Side, number> }
export interface CommitFile { kind: ChangeKind; path: string; from?: string }
export interface CommitDetail { message: string; files: CommitFile[] }
export interface FileCommit extends Commit { path: string; from?: string; kind: ChangeKind }
export interface PushWarning { path: string; text: string }
/** `behind` counts commits on the remote that the branch lacks: git will refuse the push. */
export interface PushPreview { branch: string; isNew: boolean; commits: Commit[]; count: number; behind: number; files: CommitFile[]; warnings: PushWarning[] }
export interface LastCommit { oid: string; message: string }
/** What one branch has that another doesn't. `files` are those that merging would change, `missing` counts the commits the other way. */
export interface Comparison { commits: Commit[]; count: number; missing: number; files: CommitFile[]; conflicts: string[] }
/**
 * `mergedInto` is a branch that has all its commits. `copiedInto` is one that has all its changes in other commits, as after
 * a squash merge. With neither, it can't be deleted without losing work.
 */
export interface CleanupBranch { name: string; gone: boolean; mergedInto: string | null; copiedInto: string | null; date: string }
export interface CleanupResult { deleted: string[]; kept: { branch: string; message: string }[] }
export interface WorkItem { oid: string; date: string; subject: string }
export type PlaceStatus = 'has' | 'copy' | 'remote' | 'missing';
export interface Place { name: string; status: PlaceStatus }
export interface Places { local: Place[]; remoteOnly: string[]; isMerge: boolean }

export interface PullRequest {
  number: number; title: string; url: string; draft: boolean; branch: string; into: string;
  checks: 'passing' | 'failing' | 'running' | 'none';
  review: 'approved' | 'changes' | 'waiting' | 'none';
}
/** `off`: not turned on, or a remote Git Board can't ask. `problem`: it could not be read now, and why. */
export type PullRequests = { status: 'ok'; list: PullRequest[] } | { status: 'off' } | { status: 'problem'; message: string };

/** Whether there is a newer Git Board. `available` has to be downloaded by hand, `ready` is downloaded and can be installed. */
export type UpdateState =
  | { status: 'off' | 'idle' | 'checking' | 'latest' }
  | { status: 'available'; version: string }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready'; version: string; problem?: string }
  | { status: 'failed'; message: string };

// Running things

export interface StepResult {
  status: 'running' | 'up-to-date' | 'merged' | 'fast-forward' | 'conflict' | 'failed' | 'aborted' | 'skipped';
  /** Only for a conflict. */
  files?: string[];
}
export interface Run {
  status: 'running' | 'fetch-failed' | 'stopped' | 'conflict' | 'resolving' | 'done';
  steps: Step[]; index: number; results: StepResult[];
  /** Local branches that were merged into and are not pushed yet. */
  changed: string[];
  message: string;
  /** Conflicted files that were filled in with an earlier fix. */
  remembered?: string[];
}
export interface Status<S extends string = string> { status: S }
export type PullResult =
  | { status: 'no-upstream' | 'ahead' | 'up-to-date'; branch: string }
  | { status: 'updated'; branch: string; count: number }
  | { status: 'diverged'; branch: string; ahead: number; behind: number; upstream: string };
/** What pulling every branch did. Branches that had nothing to pull are left out. */
export interface PullAllResult { updated: { branch: string; count: number }[]; diverged: string[]; blocked: { branch: string; message: string }[] }
export type BringResult = { status: 'brought'; branch: string } | { status: 'conflict'; branch: string; files: string[] };
export type RevertResult = { status: 'reverted'; branch: string } | { status: 'conflict'; branch: string; files: string[] };
export interface MarkResult { markers: string[]; resolved: string[] }
export interface CommitSuggestion { message: string; notSent: string[]; shortened: string[] }
export interface FixRegion { line: number; ours: string; base: string | null; theirs: string; suggestion: string; note: string; sure: boolean }
export interface FixSuggestion { path: string; stamp: string; whole: boolean; regions: FixRegion[] }
export interface ActivityEntry { cwd: string; command: string; ok: boolean; ms: number; at: number; message: string }

// What the window may ask the main process

interface Repo { repoId: string }
type OnBranch = Repo & { branch: string };
type OnStash = Repo & { oid: string };
type BranchDone<S extends string> = { status: S; branch: string };
/** `asks` marks actions that may answer with a question first. The user can say no, and then there is no value. */
interface Action<Args, Value> { args: Args; value: Value }
interface Asking<Args, Value> extends Action<Args, Value> { asks: true }

export interface Api {
  getConfig: Action<{}, BoardConfig>;
  addWorkspace: Action<{ name: string }, Workspace>;
  renameWorkspace: Action<{ workspaceId: string; name: string }, void>;
  removeWorkspace: Action<{ workspaceId: string }, void>;
  selectWorkspace: Action<{ workspaceId: string }, void>;
  setPrefs: Action<{ prefs: Partial<Prefs> }, void>;
  getInfo: Action<{}, { version: string; git: string; settingsFile: string }>;
  openSettingsFolder: Action<{}, unknown>;
  getUpdate: Action<{}, UpdateState>;
  checkUpdate: Action<{}, UpdateState>;
  /** Restarts into the new version. */
  installUpdate: Action<{}, void>;
  openReleases: Action<{}, unknown>;
  pickFolder: Action<{ title: string }, string | null>;
  /** Clones a repo into a new folder inside `folder` and puts it on the board. */
  cloneRepo: Action<{ workspaceId: string; address: string; folder: string }, { name: string }>;
  /** Where the repos of a workspace can be cloned from, without sign-in details. Repos without a remote are named. */
  workspaceAddresses: Action<{ workspaceId: string }, { addresses: string[]; without: string[] }>;
  pickAndDiscover: Action<{}, { folder: string; found: string[] } | null>;
  addRepos: Action<{ workspaceId: string; paths: string[] }, void>;
  removeRepo: Action<Repo & { workspaceId: string }, void>;
  moveRepo: Action<Repo & { workspaceId: string; by: number }, void>;
  updateRepo: Action<Repo & { name: string; remote: string | null; protected: string[] }, RepoConfig>;
  locateRepo: Action<Repo, void>;
  openFolder: Action<Repo, unknown>;
  openEditor: Action<Repo & { path?: string }, void>;
  openTerminal: Action<Repo, void>;
  /** Opens the git host's page for a new pull request. Both are branch names on the repo's remote. */
  openPullRequest: Action<Repo & { from: string; into: string }, void>;
  /** Open pull requests of the local branches, with their builds and reviews. */
  pullRequests: Action<Repo, PullRequests>;
  /** Opens the page of a pull request that `pullRequests` listed. */
  showPullRequest: Action<Repo & { number: number }, void>;
  /** Opens a commit on the git host's website. */
  openCommit: Action<Repo & { oid: string }, void>;
  copyText: Action<{ text: string }, void>;
  /** Shows a system notification, if the user wants those. */
  notify: Action<{ title: string; body: string }, void>;
  saveSequences: Action<Repo & { sequences: (Omit<Sequence, 'id'> & { id?: string })[] }, RepoConfig>;
  /** Remembers which sequence the Merge tab shows. Takes its id. */
  chooseSequence: Action<Repo & { sequence: string }, RepoConfig>;
  exportSettings: Action<{}, boolean>;
  importSettings: Asking<{}, boolean>;

  readRepo: Action<Repo, RepoState>;
  fileDiff: Action<Repo & { path: string }, Diff>;
  log: Action<Repo & { ref: string; skip?: number; notIn?: string; search?: string }, Commit[]>;
  /** `ref` is a full ref, 'local' for every local branch with its remote copy, or 'all'. */
  history: Action<Repo & { ref: string; side?: Side; skip?: number; search?: string; filter?: HistoryFilter }, HistoryPage>;
  tags: Action<Repo, Tag[]>;
  /** The names of the tags the remote has now, or null when it can't be asked. */
  tagsOnRemote: Action<Repo, string[] | null>;
  forecast: Action<Repo, StepForecast[][]>;
  compare: Action<Repo & { from: string; into: string }, Comparison>;
  compareDiff: Action<Repo & { from: string; into: string; path: string; was?: string }, Diff>;
  lastCommit: Action<Repo, LastCommit>;
  pushPreview: Action<OnBranch, PushPreview>;
  fileHistory: Action<Repo & { path: string; skip?: number }, FileCommit[]>;
  listFiles: Action<Repo, string[]>;
  cleanupList: Action<Repo, CleanupBranch[]>;
  /** The user's own commits since a moment, in ISO format. */
  myWork: Action<Repo & { since: string }, WorkItem[]>;
  commitPlaces: Action<Repo & { oid: string }, Places>;
  commitDetail: Action<Repo & { oid: string }, CommitDetail>;
  commitDiff: Action<Repo & { oid: string; path: string; from?: string }, Diff>;
  stashDiff: Action<OnStash, Diff>;

  fetch: Action<Repo, Status<'fetched'>>;
  pull: Action<OnBranch, PullResult>;
  pullAll: Action<Repo, PullAllResult>;
  push: Asking<OnBranch, BranchDone<'pushed'>>;
  switchTo: Action<OnBranch & { stashFirst?: boolean }, BranchDone<'switched' | 'already-there'>>;
  switchToRemote: Action<OnBranch & { stashFirst?: boolean }, BranchDone<'switched' | 'already-there'>>;
  /** `from` is a full ref or a commit id. */
  createBranch: Action<Repo & { name: string; from: string }, BranchDone<'created'>>;
  /** Also in the saved merge sequences and the list of protected branches. */
  renameBranch: Action<OnBranch & { name: string }, BranchDone<'renamed'>>;
  createTag: Action<Repo & { name: string; from: string; message?: string }, { status: 'tagged'; tag: string }>;
  pushTag: Action<Repo & { tag: string }, { status: 'pushed'; tag: string }>;
  deleteTag: Asking<Repo & { tag: string }, { status: 'deleted'; tag: string }>;
  /** Takes an earlier commit back with a new one, on the current branch. */
  revertCommit: Asking<Repo & { oid: string }, RevertResult>;
  ignoreFile: Action<Repo & { path: string; what: IgnoreWhat }, { status: 'ignored'; line: string }>;
  deleteBranch: Asking<OnBranch, BranchDone<'deleted'> & { oid: string }>;
  /** `parts` holds the chosen blocks of files that are not committed whole, by path. */
  commit: Action<Repo & { paths: string[]; message: string; parts?: Record<string, string[]> }, Status<'committed'>>;
  fixLastCommit: Action<Repo & { oid: string; paths: string[]; message: string; parts?: Record<string, string[]> }, Status<'fixed'>>;
  deleteBranches: Action<Repo & { branches: string[] }, CleanupResult>;
  undo: Asking<Repo, { status: 'undone'; branches: string[] }>;
  /** Without `paths`, everything. */
  stashSave: Action<Repo & { message?: string; paths?: string[] }, Status<'stashed'>>;
  stashApply: Action<OnStash, Status<'restored'>>;
  stashPop: Action<OnStash, Status<'restored'>>;
  stashDrop: Asking<OnStash, Status<'dropped'>>;

  getAi: Action<{}, AiInfo>;
  setAi: Action<AiFields, void>;
  setAiKey: Action<{ provider: ProviderId; key: string }, void>;
  aiModels: Action<{ provider: ProviderId }, string[]>;
  stopAi: Action<Repo, void>;
  suggestCommit: Action<Repo & { paths: string[]; notes?: string }, CommitSuggestion>;
  releaseNotes: Action<Repo & { from: string; into: string }, { text: string }>;
  suggestFix: Action<Repo & { path: string }, FixSuggestion>;
  applyFix: Action<Repo & { path: string; stamp: string; texts: string[] }, MarkResult>;
  bringCommit: Asking<Repo & { oid: string; branch: string }, BringResult>;

  runSequence: Asking<Repo & { steps: Step[]; skipFetch?: boolean }, Run>;
  resolve: Action<Repo & { stashFirst?: boolean }, Run>;
  markResolved: Action<Repo & { paths: string[]; force?: boolean }, MarkResult>;
  /** Throws away what is filled in for one conflicted file, and the remembered fix. */
  startOver: Asking<Repo & { path: string }, Status<'started-over'>>;
  continueRun: Action<Repo, Run>;
  abortRun: Action<Repo, Run>;
  dismissRun: Action<Repo, void>;
  finishMerge: Action<Repo, Status<'nothing' | 'merged'>>;
  abortMerge: Asking<Repo, Status<'aborted'>>;
  pushMerged: Asking<Repo, { status: 'pushed'; pushed: string[] }>;
}
export type ApiName = keyof Api;
/** Actions on one repo. */
export type RepoAction = { [K in ApiName]: Api[K]['args'] extends Repo ? K : never }[ApiName];
export type ApiArgs<K extends ApiName> = Api[K]['args'];
/** What the caller gets in the end: undefined when the user said no. */
export type ApiValue<K extends ApiName> = Api[K] extends { asks: true } ? Api[K]['value'] | undefined : Api[K]['value'];

export interface Confirm { confirm: { title: string; message: string; action: string } }
type Awaitable<T> = T | Promise<T>;
export type Handlers = {
  [K in ApiName]: (args: ApiArgs<K> & { confirmed?: boolean }) => Awaitable<Api[K]['value'] | (Api[K] extends { asks: true } ? Confirm : never)>
};
export interface ApiProblem { code: string; message: string }
export type Answer<T = unknown> = { ok: true; value: T } | { ok: false; error: ApiProblem };

/** Events the main process sends to the window. */
export interface Events { progress: { repoId: string; run: Run }; activity: ActivityEntry; update: UpdateState }
export type Emit = <E extends keyof Events>(name: E, data: Events[E]) => void;
/** What the preload script puts on `window.board`. */
export interface Board {
  call(name: ApiName, args?: object): Promise<Answer>;
  onEvent(fn: (...event: { [E in keyof Events]: [name: E, data: Events[E]] }[keyof Events]) => void): void;
}
