/** Types that the main process and the window both use. Nothing here exists when the app runs. */

// Settings

/** One merge of a sequence. Both are full refs, such as refs/heads/dev. */
export interface Step { from: string; into: string; off?: true }
export interface Sequence { id: string; name: string; steps: Step[] }
/** `sequence` is the id of the chosen one; the first counts when it is not set. */
export interface RepoConfig { id: string; path: string; name: string; remote: string | null; protected: string[]; sequences: Sequence[]; sequence?: string }
/** A repo in a workspace file. `remote` is the name its sequences use for the remote. */
export interface SharedRepo { name: string; address: string; remote: string; protected: string[]; sequences: Omit<Sequence, 'id'>[] }
export interface SharedWorkspace { name: string; repos: SharedRepo[] }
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
  editor: 'vscode' | 'cursor' | 'custom';
  /** The program for 'custom'. Only chosen in a file dialog, and never imported. */
  editorProgram: string;
  /** Show diffs in two columns. */
  sideBySide: boolean;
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
  stashes: Stash[]; operation: Operation | null; hasSubmodules: boolean;
}
/** A folder that can't be shown. The empty fields let callers write `state.branches ?? []`. */
export interface RepoUnusable {
  state: 'missing' | 'not-a-repo' | 'error'; message?: string;
  head?: undefined; changes?: undefined; branches?: undefined; remotes?: undefined; previews?: undefined; run?: undefined; operation?: undefined;
}
export interface StepPreview { count: number; waits: boolean; missing: string | null; off?: true }
export interface RepoView extends RepoRead { previews: StepPreview[][]; run: Run | null; undo: Undoable | null }
/** The last action that can still be undone. `keepsFiles`: what it committed goes back to being uncommitted. `at` is when it was done, in milliseconds. */
export interface Undoable { label: string; branches: string[]; keepsFiles: boolean; at: number }
export type RepoState = RepoView | RepoUnusable;
/** Files expected to conflict in a step, or null when that can't be known. */
export type StepForecast = { files: string[] } | null;

/** A picture before and after a change, as addresses that hold the picture itself. */
export interface Images { before?: string; after?: string }
/** `blocks` names each changed part, in order, when parts of the file can be committed separately. */
export interface Diff { text: string; truncated?: boolean; blocks?: string[]; images?: Images }
/** Ways to look at a diff: without changes in spaces, and with more lines around each change. */
export interface DiffHow { noSpace?: boolean; more?: boolean }
/** `ours` is the version of the branch the files are on, `theirs` the one coming in. */
export type ConflictSide = 'ours' | 'theirs';
/** Where a branch was before. `what` is git's note about what moved it; `lost` means no branch or tag has the commit now. */
export interface PastSpot { oid: string; date: string; what: string; subject: string; lost: boolean }
/** What helps with writing a commit: the repo's template, and who else commits here. */
export interface CommitHelp { template: string | null; people: { name: string; email: string }[] }
export interface Commit { oid: string; parents: string[]; author: string; date: string; subject: string }
export type Side = 'remote' | 'local';
/** The commit is only on this side of the branch. No branch: a remote commit that none of the local branches has. */
export interface CommitMark { side: Side; branch?: string }
export interface MarkedCommit extends Commit { marks: CommitMark[]; tags?: string[] }
/** Narrows down history. Days are written as 2026-12-31 and count whole; `path` is any part of a file name, `code` is text a commit added or removed. */
export interface HistoryFilter { author?: string; since?: string; until?: string; path?: string; code?: string }
export type FindWhere = 'message' | 'code' | 'author';
export interface BlameCommit { author: string; date: string; subject: string }
/** Every line of a file with the commit that last changed it, or null when it isn't committed. `more` lines are left out. */
export interface Blame { lines: { oid: string | null; text: string }[]; commits: Record<string, BlameCommit>; more: number }
/** `main` is the repo's first folder, `here` the one on the board. */
export interface Worktree { path: string; branch: string | null; main: boolean; here: boolean; locked: boolean; missing: boolean }
/** `moved`: at another commit than this repo asks for. */
export interface Submodule { path: string; oid: string; state: 'ok' | 'missing' | 'moved' | 'conflict' }
/** Who commits are made as. `own` holds what the repo sets itself, empty where it uses the computer's setting. */
export interface RepoSetup { name: string; email: string; own: { name: string; email: string }; remotes: { name: string; address: string }[] }
/** `paused`: git stopped where the user asked it to, without a conflict. */
export interface OperationResult { status: 'finished' | 'conflict' | 'paused'; files: string[] }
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
  /** Someone asked the user to review it. Then `branch` may be one they don't have. */
  forMe?: true;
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
export type BringResult = { status: 'brought'; branch: string; count: number } | { status: 'conflict'; branch: string; files: string[] };
export type RevertResult = { status: 'reverted'; branch: string } | { status: 'conflict'; branch: string; files: string[] };
/** `resolving`: the conflicts are in the files now, to be resolved under Changes. */
export interface StartedHere { status: 'resolving' | 'finished'; branch: string; files: string[] }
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
  /** Moves a workspace in the list, by so many places. */
  moveWorkspace: Action<{ workspaceId: string; by: number }, void>;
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
  cloneRepo: Action<{ workspaceId: string; address: string; folder: string }, { name: string; problem: string | null }>;
  /** Saves a file from which someone else can set up this workspace. Repos without a remote are named, because they can't be in it. */
  saveWorkspaceFile: Action<{ workspaceId: string }, { saved: boolean; without: string[] }>;
  openWorkspaceFile: Action<{}, SharedWorkspace | null>;
  /** Puts one repo of a workspace file on the board: the one that is there already, or a new clone. */
  setUpRepo: Action<{ workspaceId: string; folder: string; repo: SharedRepo }, { name: string; problem: string | null; isNew: boolean }>;
  /** Ends a clone that is still going. */
  stopClone: Action<{ address: string; folder: string }, boolean>;
  /** Makes a new repo and puts it on the board. Without `name`, the folder itself becomes one. */
  initRepo: Action<{ workspaceId: string; folder: string; name?: string }, { name: string }>;
  /** Lets the user choose the program for the 'custom' editor. */
  pickEditor: Action<{}, string | null>;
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
  openPullRequest: Action<Repo & { from: string; into: string; title?: string; body?: string; /** Pull requests in other repos to link to. */ together?: OnBranch[] }, void>;
  /** Open pull requests of the local branches, with their builds and reviews. */
  pullRequests: Action<Repo, PullRequests>;
  /** Opens the page of a pull request that `pullRequests` listed. */
  showPullRequest: Action<Repo & { number: number }, void>;
  /** Gets the branch of a pull request that `pullRequests` listed, and switches to it. */
  checkOutRequest: Action<Repo & { number: number; stashFirst?: boolean }, BranchDone<'switched' | 'already-there'> & { diverged: boolean }>;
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
  fileDiff: Action<Repo & { path: string; how?: DiffHow }, Diff>;
  log: Action<Repo & { ref: string; skip?: number; notIn?: string; search?: string }, Commit[]>;
  /** `ref` is a full ref, 'local' for every local branch with its remote copy, or 'all'. */
  history: Action<Repo & { ref: string; side?: Side; skip?: number; search?: string; filter?: HistoryFilter }, HistoryPage>;
  tags: Action<Repo, Tag[]>;
  /** The names of the tags the remote has now, or null when it can't be asked. */
  tagsOnRemote: Action<Repo, string[] | null>;
  forecast: Action<Repo, StepForecast[][]>;
  compare: Action<Repo & { from: string; into: string }, Comparison>;
  compareDiff: Action<Repo & { from: string; into: string; path: string; was?: string; how?: DiffHow }, Diff>;
  /** Commits in any branch, by words, author or changed text. */
  findCommits: Action<Repo & { text: string; where: FindWhere }, Commit[]>;
  blame: Action<Repo & { path: string }, Blame>;
  worktrees: Action<Repo, Worktree[]>;
  submodules: Action<Repo, Submodule[]>;
  repoSetup: Action<Repo, RepoSetup>;
  lastCommit: Action<Repo, LastCommit>;
  pushPreview: Action<OnBranch, PushPreview>;
  fileHistory: Action<Repo & { path: string; skip?: number }, FileCommit[]>;
  listFiles: Action<Repo, string[]>;
  cleanupList: Action<Repo, CleanupBranch[]>;
  /** The user's own commits since a moment, in ISO format. */
  myWork: Action<Repo & { since: string }, WorkItem[]>;
  commitPlaces: Action<Repo & { oid: string }, Places>;
  commitDetail: Action<Repo & { oid: string }, CommitDetail>;
  commitDiff: Action<Repo & { oid: string; path: string; from?: string; how?: DiffHow }, Diff>;
  stashDiff: Action<OnStash & { how?: DiffHow }, Diff>;
  stashFiles: Action<OnStash, CommitFile[]>;
  stashFileDiff: Action<OnStash & { path: string; from?: string; how?: DiffHow }, Diff>;
  /** Where a branch was before, or with null where the user was, on any branch. */
  past: Action<Repo & { branch: string | null }, PastSpot[]>;
  commitHelp: Action<Repo, CommitHelp>;

  /** Ends what is waiting for a remote, or a commit whose hooks take long, in this repo. False when nothing was. */
  stopAction: Action<Repo, boolean>;
  setIdentity: Action<Repo & { name: string; email: string }, void>;
  setRemote: Action<Repo & { name: string; address: string }, { status: 'added' | 'changed'; name: string }>;
  updateSubmodules: Action<Repo, Status<'updated'>>;
  addWorktree: Action<Repo & { branch: string; parent: string; name: string }, { path: string }>;
  removeWorktree: Asking<Repo & { path: string }, Status<'removed'>>;
  openWorktree: Action<Repo & { path: string; with: 'folder' | 'editor' | 'terminal' }, void>;
  /** A rebase, cherry-pick or revert that was started outside Git Board. */
  continueOperation: Action<Repo, OperationResult>;
  abortOperation: Asking<Repo, Status<'aborted'>>;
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
  /** `onRemote` deletes its copy on the remote too. */
  deleteBranch: Asking<OnBranch & { onRemote?: boolean }, BranchDone<'deleted'> & { oid: string; onRemote: boolean }>;
  /** `parts` holds the chosen blocks of files that are not committed whole, by path. */
  commit: Action<Repo & { paths: string[]; message: string; parts?: Record<string, string[]> }, Status<'committed'>>;
  fixLastCommit: Action<Repo & { oid: string; paths: string[]; message: string; parts?: Record<string, string[]> }, Status<'fixed'>>;
  deleteBranches: Action<Repo & { branches: string[] }, CleanupResult>;
  /** `confirmed` is for when the user already said yes to this one. */
  undo: Asking<Repo & { confirmed?: boolean }, { status: 'undone'; branches: string[] }>;
  /** Without `paths`, everything. */
  stashSave: Action<Repo & { message?: string; paths?: string[] }, Status<'stashed'>>;
  stashApply: Action<OnStash, Status<'restored'>>;
  stashPop: Action<OnStash, Status<'restored'>>;
  /** Brings back some files and keeps the stash. */
  stashRestoreFiles: Action<OnStash & { paths: string[] }, Status<'restored'>>;
  /** Sets changes aside in a stash that is marked as discarded. */
  discard: Asking<Repo & { paths: string[] }, Status<'discarded'>>;
  /** Deletes the stashes with discarded changes. */
  dropDiscarded: Asking<Repo, Status<'dropped'> & { count: number }>;
  stashDrop: Asking<OnStash, Status<'dropped'>>;

  getAi: Action<{}, AiInfo>;
  setAi: Action<AiFields, void>;
  setAiKey: Action<{ provider: ProviderId; key: string }, void>;
  aiModels: Action<{ provider: ProviderId }, string[]>;
  stopAi: Action<Repo, void>;
  suggestCommit: Action<Repo & { paths: string[]; notes?: string }, CommitSuggestion>;
  /** One message for several repos. `stopAi` with the first repo ends it. */
  suggestJoint: Action<{ repos: { repoId: string; paths: string[] }[]; notes?: string }, CommitSuggestion>;
  releaseNotes: Action<Repo & { from: string; into: string }, { text: string }>;
  suggestFix: Action<Repo & { path: string }, FixSuggestion>;
  applyFix: Action<Repo & { path: string; stamp: string; texts: string[] }, MarkResult>;
  /** Copies commits to another branch, all of them or none. */
  bringCommits: Asking<Repo & { oids: string[]; branch: string }, BringResult>;
  /** Does what `bringCommits` or `revertCommit` found a conflict in, in the files themselves. */
  startHere: Action<Repo & { what: 'bring' | 'revert'; oids: string[]; branch: string; stashFirst?: boolean }, StartedHere>;
  /** Settles a conflicted file with one of its two versions. */
  keepSide: Asking<Repo & { path: string; side: ConflictSide }, MarkResult>;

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

/** A checkbox in a question. When ticked, the action is called again with `name` set to true. */
export interface ConfirmOption { name: string; label: string; hint: string }
export interface Confirm { confirm: { title: string; message: string; action: string; option?: ConfirmOption } }
type Awaitable<T> = T | Promise<T>;
export type Handlers = {
  [K in ApiName]: (args: ApiArgs<K> & { confirmed?: boolean }) => Awaitable<Api[K]['value'] | (Api[K] extends { asks: true } ? Confirm : never)>
};
export interface ApiProblem { code: string; message: string }
export type Answer<T = unknown> = { ok: true; value: T } | { ok: false; error: ApiProblem };

/** Events the main process sends to the window. */
export interface Events { progress: { repoId: string; run: Run }; activity: ActivityEntry; update: UpdateState; cloning: { address: string; text: string } }
export type Emit = <E extends keyof Events>(name: E, data: Events[E]) => void;
/** What the preload script puts on `window.board`. */
export interface Board {
  call(name: ApiName, args?: object): Promise<Answer>;
  onEvent(fn: (...event: { [E in keyof Events]: [name: E, data: Events[E]] }[keyof Events]) => void): void;
}
