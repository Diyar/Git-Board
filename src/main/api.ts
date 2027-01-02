import path from 'node:path';
import fs from 'node:fs';
import { git, stop, enqueue, fail, GitError, messageOf } from './git/run';
import * as read from './git/read';
import * as actions from './git/actions';
import * as sequence from './git/sequence';
import { history } from './git/history';
import { forecast } from './git/forecast';
import { places, bring } from './git/places';
import { restoreStashFiles, stashFileDiff, stashFileList } from './git/stash-files';
import { alreadyAt, fitSequences, readShared, sameAddress, shareRepo, writeShared } from './workspace-file';
import { startHere } from './git/start-here';
import { keepSide } from './git/keep-side';
import { pastOf } from './git/past';
import { commitHelp } from './git/commit-help';
import { checkOutRequest } from './git/request-branch';
import { snapshot, entryFor, loadUndos, problemWith, saveUndos, undo, type UndoEntry } from './git/undo';
import { compare, compareDiff } from './git/compare';
import { pushPreview } from './git/push-preview';
import { fileHistory, listFiles } from './git/file-history';
import { startOver } from './git/remembered';
import { finished, deleteBranches } from './git/cleanup';
import { myWork } from './git/my-work';
import { createTag, deleteTag, pushTag, readTags, tagsOnRemote } from './git/tags';
import { revert } from './git/revert';
import { clone, cloneKey, cloneSubmodules, folderFor, withoutLogin } from './git/clone';
import { ignore } from './git/ignore';
import { continueOperation, abortOperation } from './git/operations';
import { initRepo, readSetup, setIdentity, setRemote, submodules, updateSubmodules } from './git/setup';
import { addWorktree, findWorktree, removeWorktree, worktrees } from './git/worktrees';
import { blame } from './git/blame';
import { findCommits } from './git/find';
import { commitUrl, describeTogether, pullRequestUrl, requestsUrl } from './pull-request';
import { isKnownHost, loginFor, pullRequests, requestRef, type Request } from './hosts';
import { discover } from './discover';
import { noUpdates, RELEASES, type Updates } from './update';
import { PROVIDERS } from './ai/providers';
import * as assist from './ai/assist';
import type { Config } from './config';
import type { Picked, Target } from './git/actions';
import type { Generate, Providers } from './ai/providers';
import type { KeyStore } from './ai/keys';
import type { Answer, ApiName, Branch, Change, Confirm, ConfirmOption, Emit, Handlers, Prefs, ProviderId, PullRequest, Run } from '../shared/types';

export interface Dialogs {
  pickFolder(title: string): Promise<string | null>;
  openFile(): Promise<string | null>;
  saveFile(name: string): Promise<string | null>;
  openFolder(folder: string): unknown;
  openEditor(editor: Prefs['editor'], folder: string, file?: string, program?: string): Promise<void>;
  pickProgram(): Promise<string | null>;
  openTerminal(folder: string): Promise<void>;
  openLink(url: string): unknown;
  copyText(text: string): void;
  notify(title: string, body: string): void;
}
interface Parts { config: Config; emit: Emit; dialogs: Dialogs; onPrefs?: (prefs: Prefs) => void; version?: string; providers: Providers; keys: KeyStore; updates?: Updates; request?: Request; /** Where to keep what can be undone. Without it, that is forgotten when the app closes. */ undoFile?: string; /** Told which repos an action is working in, each time that changes. */ onBusy?: (names: string[]) => void }

const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];
const UNFINISHED = new Set<Run['status']>(['conflict', 'resolving']);

/**
 * Every action the window may ask for, by name. Returns `call(name, args)`, which never throws:
 * it answers { ok, value } or { ok: false, error }. A value with `confirm` means nothing was done yet.
 */
const createApi = ({ config, emit, dialogs, onPrefs = () => {}, version = '', providers, keys, updates = noUpdates, request, undoFile, onBusy = () => {} }: Parts) => {
  const target = (id: string): Target => { const r = config.repo(id); return { path: r.path, remote: r.remote }; };
  /** What is being worked in, by folder, with its name. */
  const busyRepos = new Map<string, string>();
  const whileBusy = async <T>(key: string, name: string, work: () => Promise<T>) => {
    const tell = () => onBusy([...busyRepos.values()]);
    busyRepos.set(key, name);
    tell();
    try { return await work(); } finally { busyRepos.delete(key); tell(); }
  };
  const act = <T>(id: string, action: (repo: Target) => Promise<T>) => enqueue(config.repo(id).path, () => {
    const { path: repoPath, name } = config.repo(id);
    return whileBusy(repoPath, name, () => action(target(id)));
  });
  /** Clones with its submodules. `problem` is why those failed. */
  const getClone = (address: string, folder: string) => whileBusy(cloneKey(address, folder), folderFor(address) ?? withoutLogin(address), async () => {
    const place = await clone(address, folder, (text) => emit('cloning', { address, text }));
    return { place, problem: await cloneSubmodules(place) };
  });
  /** What can be undone per repo, newest last. */
  const undos = loadUndos(undoFile);
  const keepUndos = () => { for (const id of undos.keys()) if (!config.data.repos[id]) undos.delete(id); saveUndos(undoFile, undos); };
  /** Like `act`, and remembers where the branches were, also when the action fails halfway. A long action can call `keep` to save that on the way. */
  const undoable = <T>(id: string, label: string, action: (repo: Target, keep: () => Promise<void>) => Promise<T>, keepFiles = false) => act(id, async (r) => {
    const before = await snapshot(r.path);
    let kept: UndoEntry | null = null;
    const keep = async () => {
      const entry = await entryFor(r.path, label, before, keepFiles);
      if (!entry && !kept) return;
      undos.set(id, [...(undos.get(id) ?? []).filter((e) => e !== kept), ...(entry ? [entry] : [])].slice(-20));
      kept = entry;
      keepUndos();
    };
    try { return await action(r, keep); } finally { await keep(); }
  });
  /** The newest entry that still fits. When it no longer does, neither do the older ones. */
  const lastUndo = async (id: string) => {
    const entry = undos.get(id)?.at(-1);
    if (!entry) return null;
    if (await problemWith(config.repo(id).path, entry)) { if (undos.get(id)?.at(-1) === entry) { undos.delete(id); keepUndos(); } return null; }
    return entry;
  };
  const confirm = (title: string, message: string, action: string, option?: ConfirmOption): Confirm => ({ confirm: { title, message, action, option } });
  const protectedIn = (id: string, names: string[]) => [...new Set(names)].filter((n) => config.repo(id).protected.includes(n));
  /** Branches that cleaning up must leave alone: protected ones and those a merge sequence uses. */
  const needed = (id: string) => [...new Set([...config.repo(id).protected, ...config.repo(id).sequences.flatMap((s) => s.steps.flatMap((x) => [x.from, x.into])).filter((r) => r.startsWith('refs/heads/')).map((r) => r.slice(11))])];
  const listNames = (names: string[]) => names.map((n) => `“${n}”`).join(', ');

  const askPush = (id: string, names: string[]) => {
    const found = protectedIn(id, names);
    return found.length ? confirm('Push to a protected branch?', `This sends your commits on ${listNames(found)} in ${config.repo(id).name} to the remote, where others will get them.`, 'Push') : null;
  };
  const showUndo = async (id: string) => {
    if (busyRepos.has(config.repo(id).path)) return null; // an action is moving branches right now
    const entry = await lastUndo(id);
    return entry && { label: entry.label, branches: entry.changes.map((c) => c.name), keepsFiles: entry.keepFiles, at: entry.at };
  };
  const unfinished = (id: string) => config.data.runs[id] && UNFINISHED.has(config.data.runs[id].status);
  const activeRun = (id: string) => config.data.runs[id] ?? fail('NO_RUN', 'There is no unfinished sequence in this repo.');
  /** Tells the window how a sequence is going, and saves it after each merge, in case the app is closed before the end. */
  const progress = (repoId: string, keep: () => Promise<void>, earlier: string[] = []) => {
    let saved = 0;
    return async (run: Run) => {
      const merged = run.results.filter((r) => r.status === 'merged' || r.status === 'fast-forward').length;
      if (merged > saved) {
        saved = merged;
        // Without this the sequence itself still works, so a problem here doesn't end it.
        try { config.setRun(repoId, { ...structuredClone(run), status: 'running', changed: [...new Set([...earlier, ...run.changed])] }); await keep(); } catch { /* saved at the end */ }
      }
      emit('progress', { repoId, run });
    };
  };
  /** Keeps a run only while it still needs the user: to resolve, to read, or to push. */
  const keepRun = (id: string, run: Run) => {
    config.setRun(id, run.status === 'done' && !run.changed.length ? null : structuredClone(run));
    return run;
  };

  /** Drops branches from a run once they are on the remote, however they got there. */
  const forgetPushed = (id: string, branches: Branch[]) => {
    const run = config.data.runs[id];
    if (!run?.changed.length) return;
    const waiting = run.changed.filter((n) => branches.some((b) => b.name === n && (b.ahead || !b.upstream || b.gone)));
    if (waiting.length < run.changed.length) keepRun(id, { ...run, changed: waiting });
  };

  const addressOf = async (repo: Target) => (repo.remote ? (await git(repo.path, ['remote', 'get-url', repo.remote], { quiet: true })).stdout.trim() : fail('NO_REMOTE', 'This repo has no remote.'));
  /** The last pull requests read per repo, so the window can only open pages that came from the git host. */
  const listed = new Map<string, PullRequest[]>();

  const asking = new Map<string, AbortController>();
  const aiOptions = async (provider: ProviderId | 'none' = config.data.ai.provider) => {
    const { models, baseURL } = config.data.ai;
    if (provider === 'none' || !Object.hasOwn(PROVIDERS, provider)) return fail('AI_OFF', 'Choose an AI provider under Settings, AI first.');
    return { provider, model: models[provider] || PROVIDERS[provider].model, baseURL, key: await keys.get(provider, provider === 'compatible' ? baseURL : undefined) };
  };
  /** Runs one AI request for a repo. A newer request, or Stop, ends the one before it. Reading only, so it doesn't hold up git actions. */
  const withAi = async <T>(repoId: string, work: (generate: Generate) => Promise<T>) => {
    asking.get(repoId)?.abort();
    const stop = new AbortController();
    asking.set(repoId, stop);
    try {
      const options = await aiOptions();
      return await work((request) => providers.generate({ ...options, ...request, signal: stop.signal }));
    } finally { if (asking.get(repoId) === stop) asking.delete(repoId); }
  };

  const toEntry = async (folder: string) => {
    const top = path.normalize((await git(folder, ['rev-parse', '--show-toplevel'], { quiet: true })).stdout.trim());
    const state = await read.readRepo(top);
    if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
    const remote = state.remotes.includes('origin') ? 'origin' : state.remotes[0] ?? null;
    const main = (remote && state.defaultBranches[remote]) || state.branches.find((b) => ['main', 'master'].includes(b.name))?.name;
    return { path: top, name: path.basename(top), remote, protected: main ? [main] : [] };
  };
  const findChange = async (repoPath: string, file: string) =>
    (await read.readRepo(repoPath)).changes?.find((c) => c.path === file) ?? fail('NO_FILE', 'That file no longer has changes.');
  const choose = (changes: Change[], paths: string[], parts: Record<string, string[]> = {}): Picked[] => changes.filter((c) => paths.includes(c.path))
    .map((c) => (Object.hasOwn(parts, c.path) ? { ...c, blocks: parts[c.path] } : c));
  const findStash = async (repoPath: string, oid: string) =>
    (await read.stashes(repoPath)).find((s) => s.oid === oid) ?? fail('STASH_MOVED', 'That stash no longer exists.');

  const handlers: Handlers = {
    // Board and settings
    getConfig: () => config.data,
    addWorkspace: ({ name }) => config.addWorkspace(name),
    renameWorkspace: ({ workspaceId, name }) => config.renameWorkspace(workspaceId, name),
    removeWorkspace: ({ workspaceId }) => config.removeWorkspace(workspaceId),
    moveWorkspace: ({ workspaceId, by }) => config.moveWorkspace(workspaceId, by),
    selectWorkspace: ({ workspaceId }) => config.selectWorkspace(workspaceId),
    setPrefs: ({ prefs: { editorProgram: _chosenElsewhere, ...prefs } }) => { config.setPrefs(prefs); onPrefs(config.data.prefs); },
    getInfo: async () => ({ version, git: (await git('.', ['--version'], { quiet: true })).stdout.replace('git version', '').trim(), settingsFile: config.file }),
    openSettingsFolder: () => dialogs.openFolder(path.dirname(config.file)),
    getUpdate: () => updates.state,
    checkUpdate: () => updates.check(),
    installUpdate: () => {
      if (busyRepos.size) fail('BUSY', 'Git Board is still working in a repo. Try again when it is done.');
      updates.install();
    },
    openReleases: () => dialogs.openLink(RELEASES),
    pickAndDiscover: async () => {
      const folder = await dialogs.pickFolder('Choose a repo, or a folder that contains repos');
      return folder ? { folder, found: await discover(folder) } : null;
    },
    pickFolder: ({ title }) => dialogs.pickFolder(String(title)),
    cloneRepo: async ({ workspaceId, address, folder }) => {
      config.workspace(workspaceId); // before the long wait, not after it
      const { place, problem } = await getClone(address, folder);
      const repo = await toEntry(place);
      config.addRepo(workspaceId, repo);
      return { name: repo.name, problem };
    },
    saveWorkspaceFile: async ({ workspaceId }) => {
      const ws = config.workspace(workspaceId);
      const without: string[] = [];
      const repos = (await Promise.all(ws.repoIds.map(async (id) => { try { return shareRepo(config.repo(id), await addressOf(target(id))); } catch { without.push(config.repo(id).name); return null; } }))).filter((x) => x !== null);
      if (!repos.length) fail('NO_REMOTE', 'None of these repos has a remote, so nobody else could get them.');
      const file = await dialogs.saveFile(`${ws.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')}.git-board.json`);
      if (file) writeShared(file, { name: ws.name, repos });
      return { saved: !!file, without };
    },
    openWorkspaceFile: async () => { const file = await dialogs.openFile(); return file ? readShared(file) : null; },
    setUpRepo: async ({ workspaceId, folder, repo: shared }) => {
      config.workspace(workspaceId);
      for (const known of Object.values(config.data.repos)) {
        const address = await addressOf(target(known.id)).catch(() => null);
        if (address && sameAddress(address, shared.address)) { config.addRepo(workspaceId, known); return { name: known.name, problem: null, isNew: false }; }
      }
      const there = await alreadyAt(folder, shared.address);
      const { place, problem } = there ? { place: there, problem: null } : await getClone(shared.address, folder);
      const entry = await toEntry(place);
      const sequences = await fitSequences(place, entry.remote, shared);
      const repo = config.addRepo(workspaceId, { ...entry, name: shared.name, protected: [...new Set([...entry.protected, ...shared.protected])] });
      config.updateRepo(repo.id, { sequences });
      return { name: repo.name, problem, isNew: !there };
    },
    stopClone: ({ address, folder }) => stop(cloneKey(address, folder)),
    initRepo: async ({ workspaceId, folder, name }) => {
      config.workspace(workspaceId);
      const repo = await toEntry(await initRepo(folder, name));
      config.addRepo(workspaceId, repo);
      return { name: repo.name };
    },
    pickEditor: async () => {
      const program = await dialogs.pickProgram();
      if (program) config.setPrefs({ editor: 'custom', editorProgram: program });
      return program;
    },
    workspaceAddresses: async ({ workspaceId }) => {
      const addresses: string[] = [];
      const without: string[] = [];
      for (const id of config.workspace(workspaceId).repoIds) {
        try { addresses.push(withoutLogin(await addressOf(target(id)))); } catch { without.push(config.repo(id).name); }
      }
      return { addresses, without };
    },
    addRepos: async ({ workspaceId, paths }) => {
      for (const p of paths) config.addRepo(workspaceId, await toEntry(p));
    },
    removeRepo: ({ workspaceId, repoId }) => config.removeRepo(workspaceId, repoId),
    moveRepo: ({ workspaceId, repoId, by }) => config.moveRepo(workspaceId, repoId, by),
    updateRepo: ({ repoId, name, remote, protected: names }) => config.updateRepo(repoId, { name, remote, protected: names }),
    locateRepo: async ({ repoId }) => {
      const folder = await dialogs.pickFolder(`Where is ${config.repo(repoId).name} now?`);
      if (folder) config.updateRepo(repoId, { path: (await toEntry(folder)).path });
    },
    openFolder: ({ repoId }) => dialogs.openFolder(config.repo(repoId).path),
    openEditor: async ({ repoId, path: file }) => {
      const repo = config.repo(repoId).path;
      if (file !== undefined && (await findChange(repo, file)).kind === 'deleted') fail('NO_FILE', 'That file was deleted, so there is nothing to open.');
      await dialogs.openEditor(config.data.prefs.editor, repo, file, config.data.prefs.editorProgram);
    },
    openTerminal: ({ repoId }) => dialogs.openTerminal(config.repo(repoId).path),
    openPullRequest: async ({ repoId, from, into, title, body = '', together = [] }) => {
      const { path: repoPath, remote } = config.repo(repoId);
      if (!remote) return fail('NO_REMOTE', 'This repo has no remote.');
      if (from === into) fail('SAME', 'Choose two different branches.');
      const refs = await read.readRefs(repoPath);
      for (const name of [from, into]) if (!refs.some((r) => r.ref === `refs/remotes/${remote}/${name}`)) fail('NO_BRANCH', `“${name}” is not on the remote yet. Push it first.`);
      const address = (await git(repoPath, ['remote', 'get-url', remote], { quiet: true })).stdout.trim();
      const others = await Promise.all(together.filter((x) => x.repoId !== repoId).map(async (x) => { const url = requestsUrl(await addressOf(target(x.repoId)), x.branch); return url ? [{ name: config.repo(x.repoId).name, url }] : []; }));
      await dialogs.openLink(pullRequestUrl(address, from, into, title?.trim(), describeTogether(String(body).slice(0, 3000), others.flat())) ?? fail('NO_HOST', 'Git Board knows the pull request pages of Azure DevOps, GitHub, GitLab and Bitbucket. This remote is somewhere else.'));
    },
    pullRequests: async ({ repoId }) => {
      const repo = target(repoId);
      if (!config.data.prefs.pullRequests || !repo.remote) return { status: 'off' };
      try {
        const address = await addressOf(repo);
        if (!isKnownHost(address)) return { status: 'off' };
        const branches = (await read.readRefs(repo.path)).filter((r) => r.ref.startsWith('refs/heads/')).map((r) => r.ref.slice(11));
        const login = await loginFor(repo.path, address) ?? fail('NO_LOGIN', 'Git has no saved sign-in for this remote that Git Board can use. Fetching over https once usually saves one.');
        const list = await pullRequests({ address, login, branches, request });
        listed.set(repoId, list);
        return { status: 'ok', list };
      } catch (e) { return { status: 'problem', message: messageOf(e) }; }
    },
    showPullRequest: async ({ repoId, number }) => { await dialogs.openLink((listed.get(repoId)?.find((p) => p.number === number) ?? fail('NO_PAGE', 'That pull request is no longer open.')).url); },
    checkOutRequest: async ({ repoId, number, stashFirst }) => {
      const found = listed.get(repoId)?.find((p) => p.number === number) ?? fail('NO_PAGE', 'That pull request is no longer open.');
      const ref = requestRef(await addressOf(target(repoId)), found.number);
      return undoable(repoId, 'Check out pull request', (r) => checkOutRequest(r, { number: found.number, branch: found.branch, ref }, { stashFirst }));
    },
    openCommit: async ({ repoId, oid }) => {
      const repo = target(repoId);
      const page = commitUrl(await addressOf(repo), checkOid(oid)) ?? fail('NO_HOST', 'Git Board knows the commit pages of Azure DevOps, GitHub, GitLab and Bitbucket. This remote is somewhere else.');
      const { stdout } = await git(repo.path, ['for-each-ref', '--count=1', `--contains=${oid}`, '--format=%(refname)', `refs/remotes/${repo.remote}/`], { quiet: true });
      if (!stdout.trim()) fail('NOT_PUSHED', 'This commit is not on the remote yet, so it has no page there.');
      await dialogs.openLink(page);
    },
    copyText: ({ text }) => dialogs.copyText(String(text)),
    notify: ({ title, body }) => { if (config.data.prefs.notify) dialogs.notify(String(title), String(body)); },
    saveSequences: ({ repoId, sequences }) => config.updateRepo(repoId, { sequences }),
    chooseSequence: ({ repoId, sequence }) => config.updateRepo(repoId, { sequence }),
    exportSettings: async () => {
      const file = await dialogs.saveFile('git-board-settings.json');
      if (file) fs.writeFileSync(file, config.exportText());
      return !!file;
    },
    importSettings: async ({ confirmed }) => {
      if (!confirmed && config.data.workspaces.length)
        return confirm('Replace your settings?', 'Importing replaces all workspaces, repos and sequences on this board. Your repos on disk are not touched.', 'Choose file');
      const file = await dialogs.openFile();
      if (file) { config.importText(fs.readFileSync(file, 'utf8')); onPrefs(config.data.prefs); }
      return !!file;
    },

    // Reading
    readRepo: async ({ repoId }) => {
      const repo = config.repo(repoId);
      const state = await read.readRepo(repo.path);
      if (state.state !== 'ok') return state;
      forgetPushed(repoId, state.branches);
      const previews = await Promise.all(repo.sequences.map((s) => sequence.preview(repo.path, s.steps)));
      const run = config.data.runs[repoId];
      return { ...state, previews, run: run && run.status !== 'running' ? run : null, undo: await showUndo(repoId) };
    },
    fileDiff: async ({ repoId, path: file, how }) => { const p = config.repo(repoId).path; return read.fileDiff(p, await findChange(p, file), how); },
    log: ({ repoId, ref, skip, notIn, search }) => read.log(config.repo(repoId).path, ref, { skip, notIn, search }),
    history: ({ repoId, ref, side, skip, search, filter }) => history(config.repo(repoId).path, ref, { side, skip, search, filter }),
    tags: ({ repoId }) => readTags(config.repo(repoId).path),
    tagsOnRemote: ({ repoId }) => tagsOnRemote(target(repoId)),
    compare: ({ repoId, from, into }) => compare(config.repo(repoId).path, from, into),
    compareDiff: ({ repoId, from, into, path: file, was, how }) => compareDiff(config.repo(repoId).path, from, into, file, was, how),
    findCommits: ({ repoId, text, where }) => findCommits(config.repo(repoId).path, text, where),
    blame: ({ repoId, path: file }) => blame(config.repo(repoId).path, file),
    worktrees: ({ repoId }) => worktrees(target(repoId)),
    submodules: ({ repoId }) => submodules(target(repoId)),
    repoSetup: ({ repoId }) => readSetup(target(repoId)),
    lastCommit: ({ repoId }) => actions.lastCommit(target(repoId)),
    pushPreview: ({ repoId, branch }) => pushPreview(target(repoId), branch),
    fileHistory: ({ repoId, path: file, skip }) => fileHistory(config.repo(repoId).path, file, skip),
    listFiles: ({ repoId }) => listFiles(config.repo(repoId).path),
    cleanupList: ({ repoId }) => finished(target(repoId), needed(repoId)),
    myWork: ({ repoId, since }) => myWork(config.repo(repoId).path, since),
    forecast: ({ repoId }) => { const r = config.repo(repoId); return Promise.all(r.sequences.map((s) => forecast(r.path, s.steps))); },
    commitPlaces: ({ repoId, oid }) => places(target(repoId), checkOid(oid)),
    commitDetail: ({ repoId, oid }) => read.commitDetail(config.repo(repoId).path, checkOid(oid)),
    commitDiff: ({ repoId, oid, path: file, from, how }) => read.commitDiff(config.repo(repoId).path, checkOid(oid), file, from, how),
    stashDiff: ({ repoId, oid, how }) => read.stashDiff(config.repo(repoId).path, { oid: checkOid(oid) }, how),
    stashFiles: ({ repoId, oid }) => stashFileList(config.repo(repoId).path, checkOid(oid)),
    stashFileDiff: ({ repoId, oid, path: file, from, how }) => stashFileDiff(config.repo(repoId).path, checkOid(oid), file, from, how),
    past: ({ repoId, branch }) => pastOf(config.repo(repoId).path, branch),
    commitHelp: ({ repoId }) => commitHelp(config.repo(repoId).path),

    // Everyday actions
    stopAction: ({ repoId }) => stop(config.repo(repoId).path),
    setIdentity: ({ repoId, name, email }) => act(repoId, (r) => setIdentity(r, { name, email })),
    setRemote: async ({ repoId, name, address }) => {
      const done = await act(repoId, (r) => setRemote(r, name, address));
      if (!config.repo(repoId).remote) config.updateRepo(repoId, { remote: done.name });
      return done;
    },
    updateSubmodules: ({ repoId }) => act(repoId, updateSubmodules),
    addWorktree: ({ repoId, branch, parent, name }) => act(repoId, (r) => addWorktree(r, branch, parent, name)),
    removeWorktree: async ({ repoId, path: place, confirmed }) => confirmed ? act(repoId, async (r) => { const done = await removeWorktree(r, place); config.forgetFolder(place); return done; })
      : confirm('Remove this worktree?', `This deletes the folder ${(await findWorktree(target(repoId), place)).path}, also files in it that git ignores. Its branch and commits stay. With uncommitted changes in it, nothing is deleted.`, 'Delete folder'),
    openWorktree: async ({ repoId, path: place, with: program }) => {
      const found = await findWorktree(target(repoId), place);
      if (found.missing) fail('NO_FOLDER', 'The folder of this worktree was not found.');
      if (program === 'terminal') await dialogs.openTerminal(found.path);
      else if (program === 'editor') await dialogs.openEditor(config.data.prefs.editor, found.path, undefined, config.data.prefs.editorProgram);
      else await dialogs.openFolder(found.path);
    },
    continueOperation: ({ repoId }) => undoable(repoId, 'Continue', continueOperation),
    abortOperation: async ({ repoId, confirmed }) => {
      if (confirmed) return act(repoId, abortOperation);
      const { operation } = await read.readRepo(config.repo(repoId).path);
      return confirm(`Stop this ${operation ?? 'operation'}?`, 'The branch goes back to how it was before. Conflict fixes made so far are lost.', `Stop ${operation ?? 'operation'}`);
    },
    fetch: ({ repoId }) => act(repoId, actions.fetch),
    pull: ({ repoId, branch }) => undoable(repoId, 'Pull', (r) => actions.pull(r, branch)),
    pullAll: ({ repoId }) => undoable(repoId, 'Pull all branches', actions.pullAll),
    push: ({ repoId, branch, confirmed }) => (!confirmed && askPush(repoId, [branch])) || act(repoId, (r) => actions.push(r, branch)),
    switchTo: ({ repoId, branch, stashFirst }) => act(repoId, (r) => actions.switchTo(r, branch, { stashFirst })),
    switchToRemote: ({ repoId, branch, stashFirst }) => act(repoId, (r) => actions.switchToRemote(r, branch, { stashFirst })),
    createBranch: ({ repoId, name, from }) => act(repoId, (r) => actions.createBranch(r, name, from)),
    renameBranch: ({ repoId, branch, name }) => {
      if (unfinished(repoId)) fail('UNFINISHED', 'A merge is still unfinished in this repo. Finish or stop it first.');
      return act(repoId, async (r) => {
        const done = await actions.renameBranch(r, branch, name);
        config.renameBranch(repoId, branch, done.branch);
        return done;
      });
    },
    createTag: ({ repoId, name, from, message }) => {
      if (!/^refs\/(heads|remotes)\//.test(from)) checkOid(from);
      return act(repoId, (r) => createTag(r, name, from, message));
    },
    pushTag: ({ repoId, tag }) => act(repoId, (r) => pushTag(r, tag)),
    deleteTag: ({ repoId, tag, confirmed }) => confirmed ? act(repoId, (r) => deleteTag(r, tag))
      : confirm(`Delete the tag “${tag}”?`, 'This deletes the tag on this computer only. If the remote has it too, a later fetch can bring it back.', 'Delete tag'),
    revertCommit: async ({ repoId, oid, confirmed }) => {
      if (confirmed) return undoable(repoId, 'Revert', (r) => revert(r, checkOid(oid)));
      const { path: repoPath } = config.repo(repoId);
      const [state, isMerge] = await Promise.all([read.readRepo(repoPath), git(repoPath, ['show', '-s', '--format=%P', checkOid(oid)], { quiet: true }).then((r) => r.stdout.trim().includes(' '))]);
      return confirm('Revert this commit?', `This adds a new commit to “${state.head?.branch ?? 'the current branch'}” that takes these changes back. The old commit stays in the history, and nothing is pushed.${
        isMerge ? ' This is a merge: merging the same branch again later won’t bring its changes back, unless you revert the revert.' : ''}`, 'Revert');
    },
    ignoreFile: ({ repoId, path: file, what }) => act(repoId, async (r) => {
      if (!(await findChange(r.path, file)).untracked) fail('TRACKED', 'Git already keeps track of that file, so ignoring it has no effect.');
      return ignore(r, file, what);
    }),
    deleteBranch: async ({ repoId, branch, onRemote, confirmed }) => {
      const isProtected = protectedIn(repoId, [branch]).length > 0;
      if (confirmed) {
        if (onRemote && isProtected) fail('PROTECTED', `“${branch}” is protected, so its copy on the remote stays. Nothing was deleted.`);
        return undoable(repoId, 'Delete branch', (r) => actions.deleteBranch(r, branch, { onRemote: onRemote === true }));
      }
      const title = `Delete “${branch}”?`;
      if (isProtected || !(await actions.remoteCopy(target(repoId), branch))) return confirm(title, 'This deletes the local branch only. Its copy on the remote stays.', 'Delete branch');
      return confirm(title, 'This deletes the local branch. Its copy on the remote stays, unless you tick the box.', 'Delete branch',
        { name: 'onRemote', label: `Also delete it on the remote (${config.repo(repoId).remote})`, hint: 'It is then gone there for everyone. Undo brings back only the local branch, which you can push again.' });
    },
    deleteBranches: ({ repoId, branches }) => {
      const keep = branches.filter((b) => needed(repoId).includes(b));
      if (keep.length) fail('NEEDED', `${listNames(keep)} is protected or used in a merge sequence, so nothing was deleted.`);
      return undoable(repoId, 'Clean up branches', (r) => deleteBranches(r, branches, needed(repoId)));
    },
    undo: async ({ repoId, confirmed }) => {
      if (unfinished(repoId)) fail('UNFINISHED', 'A merge is still unfinished in this repo. Finish or stop it first.');
      const entry = await lastUndo(repoId) ?? fail('NOTHING', 'There is nothing to undo any more. The branches have changed or were pushed since.');
      const names = entry.changes.map((c) => c.name);
      if (!confirmed) {
        const deleted = entry.changes.every((c) => !c.after);
        return confirm(`Undo “${entry.label}”?`, deleted ? `This brings back ${listNames(names)}.`
          : entry.keepFiles ? `The commit is taken back from ${listNames(names)}. Its changes stay in your files as uncommitted changes.`
            : `${listNames(names)} ${names.length > 1 ? 'go' : 'goes'} back to where ${names.length > 1 ? 'they were' : 'it was'}. Uncommitted changes are kept.`, 'Undo');
      }
      return act(repoId, async (r) => {
        const done = await undo(r, entry);
        undos.set(repoId, (undos.get(repoId) ?? []).filter((e) => e !== entry));
        keepUndos();
        const run = config.data.runs[repoId];
        if (run) { const changed = run.changed.filter((n) => !names.includes(n)); config.setRun(repoId, changed.length ? { ...run, changed } : null); }
        return done;
      });
    },
    fixLastCommit: ({ repoId, oid, paths, message, parts }) => undoable(repoId, 'Fix last commit', async (r) =>
      actions.fixLastCommit(r, oid, choose((await read.readRepo(r.path)).changes ?? [], paths, parts), message), true),
    commit: ({ repoId, paths, message, parts }) => undoable(repoId, 'Commit', async (r) => {
      const { changes = [], operation } = await read.readRepo(r.path);
      if (operation === 'merge') fail('BUSY', 'A merge is in progress. Finish or stop it before committing.');
      return actions.commit(r, choose(changes, paths, parts), message);
    }, true),
    stashSave: ({ repoId, message, paths }) => act(repoId, async (r) => actions.stashSave(r, message, paths && ((await read.readRepo(r.path)).changes ?? []).filter((c) => paths.includes(c.path)))),
    stashApply: ({ repoId, oid }) => act(repoId, async (r) => actions.stashApply(r, await findStash(r.path, oid))),
    stashPop: ({ repoId, oid }) => act(repoId, async (r) => actions.stashPop(r, await findStash(r.path, oid))),
    stashRestoreFiles: ({ repoId, oid, paths }) => act(repoId, async (r) => restoreStashFiles(r, await findStash(r.path, oid), paths)),
    discard: ({ repoId, paths, confirmed }) => confirmed ? act(repoId, async (r) => actions.discard(r, ((await read.readRepo(r.path)).changes ?? []).filter((c) => paths.includes(c.path))))
      : confirm(paths.length > 1 ? `Discard the changes in ${paths.length} files?` : 'Discard the changes in this file?', `${paths.slice(0, 6).join(', ')}${paths.length > 6 ? ` and ${paths.length - 6} more` : ''} ${paths.length > 1 ? 'go' : 'goes'} back to the last commit, and new files are taken away. What you discard is kept under Stashes until you delete it there.`, 'Discard'),
    dropDiscarded: async ({ repoId, confirmed }) => confirmed ? act(repoId, actions.dropDiscarded)
      : confirm(`Delete ${(await read.stashes(config.repo(repoId).path)).filter(actions.isDiscarded).length} discarded changes for good?`, 'Only what you discarded is deleted. Your other stashes stay. This can’t be undone.', 'Delete discarded'),
    stashDrop: ({ repoId, oid, confirmed }) => confirmed ? act(repoId, async (r) => actions.stashDrop(r, await findStash(r.path, oid)))
      : confirm('Delete this stash?', 'The changes saved in it will be lost.', 'Delete stash'),

    // AI. Suggestions never change anything; only applyFix writes, and only what the user approved.
    getAi: () => ({
      ...config.data.ai,
      providers: PROVIDER_IDS.map((id) => ({ id, name: PROVIDERS[id].name, model: PROVIDERS[id].model })),
      hasKey: { claude: keys.has('claude'), openai: keys.has('openai'), google: keys.has('google'), compatible: keys.has('compatible', config.data.ai.baseURL) },
    }),
    setAi: (fields) => { config.setAi(fields); },
    setAiKey: ({ provider, key }) => {
      if (!Object.hasOwn(PROVIDERS, provider)) fail('AI_OFF', 'Unknown AI provider.');
      return keys.set(provider, key, provider === 'compatible' ? config.data.ai.baseURL : undefined);
    },
    aiModels: async ({ provider }) => providers.listModels(await aiOptions(provider)),
    stopAi: ({ repoId }) => { asking.get(repoId)?.abort(); },
    suggestCommit: ({ repoId, paths, notes }) => withAi(repoId, async (generate) => {
      const { path: repoPath } = config.repo(repoId);
      const changes = ((await read.readRepo(repoPath)).changes ?? []).filter((c) => paths.includes(c.path));
      return assist.commitMessage({ repoPath, changes, notes, generate });
    }),
    suggestJoint: ({ repos, notes }) => withAi(repos[0]?.repoId ?? fail('NO_FILES', 'Tick at least one file first.'), async (generate) => assist.jointMessage({ notes, generate, repos: await Promise.all(repos.map(async ({ repoId, paths }) => {
      const { path: repoPath, name } = config.repo(repoId);
      return { name, repoPath, changes: ((await read.readRepo(repoPath)).changes ?? []).filter((c) => paths.includes(c.path)) };
    })) })),
    releaseNotes: ({ repoId, from, into }) => withAi(repoId, (generate) => assist.releaseNotes({ repoPath: config.repo(repoId).path, from, into, generate })),
    suggestFix: ({ repoId, path: file }) => withAi(repoId, (generate) => assist.suggestFix({ repoPath: config.repo(repoId).path, file, generate })),
    applyFix: ({ repoId, path: file, stamp, texts }) => act(repoId, async (r) => {
      await assist.applyFix({ repoPath: r.path, file, stamp, texts });
      return sequence.markResolved(r, [file]);
    }),

    bringCommits: ({ repoId, oids, branch, confirmed }) => {
      oids.forEach(checkOid);
      if (!confirmed && protectedIn(repoId, [branch]).length) return confirm('Change a protected branch?', `This adds ${oids.length > 1 ? `${oids.length} commits` : 'the commit'} to “${branch}” in ${config.repo(repoId).name}. Nothing is pushed.`, 'Bring it here');
      return undoable(repoId, oids.length > 1 ? 'Bring commits' : 'Bring commit', (r) => bring(r, oids, branch));
    },
    startHere: ({ repoId, what, oids, branch, stashFirst }) => {
      oids.forEach(checkOid);
      if (unfinished(repoId)) fail('UNFINISHED', 'A merge is still unfinished in this repo. Finish or stop it first.');
      return undoable(repoId, what === 'revert' ? 'Revert' : 'Bring commits', (r) => startHere(r, what === 'revert' ? 'revert' : 'bring', oids, branch, { stashFirst }));
    },
    keepSide: ({ repoId, path: file, side, confirmed }) => confirmed ? act(repoId, async (r) => {
      if ((await findChange(r.path, file)).kind !== 'conflict') fail('NO_FILE', 'That file has no conflict any more.');
      return keepSide(r, file, side);
    }) : confirm('Use one version of the whole file?', `“${file}” becomes exactly ${side === 'ours' ? 'the version that was here' : 'the version coming in'}, and is marked resolved. Everything the other version changed in it is left out, and so is what you changed in it since.`, 'Use this version'),

    // Merging
    runSequence: ({ repoId, steps, skipFetch, confirmed }) => {
      const blocked = () => { if (unfinished(repoId)) fail('UNFINISHED', 'A merge is still unfinished in this repo. Finish or stop it first.'); };
      blocked();
      const found = protectedIn(repoId, (steps ?? []).filter((s) => !s.off).map((s) => sequence.short(s.into)));
      if (!confirmed && found.length) return confirm('Merge into a protected branch?', `This merges into ${listNames(found)} in ${config.repo(repoId).name}. Nothing is pushed.`, 'Merge');
      return undoable(repoId, 'Merge', async (r, keep) => {
        blocked();
        const earlier = config.data.runs[repoId]?.changed ?? [];
        const run = await sequence.run(r, steps, { skipFetch, onProgress: progress(repoId, keep, earlier) });
        run.changed = [...new Set([...earlier, ...run.changed])];
        return keepRun(repoId, run);
      });
    },
    resolve: ({ repoId, stashFirst }) => undoable(repoId, 'Merge', async (r) => keepRun(repoId, await sequence.resolve(r, activeRun(repoId), { stashFirst }))),
    markResolved: ({ repoId, paths, force }) => act(repoId, (r) => sequence.markResolved(r, paths, { force })),
    startOver: ({ repoId, path: file, confirmed }) => confirmed ? act(repoId, async (r) => {
      if ((await findChange(r.path, file)).kind !== 'conflict') fail('NO_FILE', 'That file has no conflict any more.');
      const done = await startOver(r, file);
      const run = config.data.runs[repoId];
      if (run?.remembered) config.setRun(repoId, { ...run, remembered: run.remembered.filter((f) => f !== file) });
      return done;
    }) : confirm('Start this file over?', `The conflict in “${file}” comes back, and the remembered fix is forgotten. Anything you changed in the file since is lost.`, 'Start over'),
    continueRun: ({ repoId }) => undoable(repoId, 'Merge', async (r, keep) =>
      keepRun(repoId, await sequence.continueRun(r, structuredClone(activeRun(repoId)), { onProgress: progress(repoId, keep) }))),
    abortRun: ({ repoId }) => act(repoId, async (r) => keepRun(repoId, await sequence.abort(r, structuredClone(activeRun(repoId))))),
    dismissRun: ({ repoId }) => { if (unfinished(repoId)) fail('UNFINISHED', 'Finish or stop the merge first.'); config.setRun(repoId, null); },
    finishMerge: ({ repoId }) => undoable(repoId, 'Merge', sequence.finishMerge),
    abortMerge: ({ repoId, confirmed }) => confirmed ? act(repoId, sequence.abortMerge)
      : confirm('Stop this merge?', 'The branch goes back to how it was before the merge. Conflict fixes made so far are lost.', 'Stop merge'),
    pushMerged: ({ repoId, confirmed }) => {
      const names = activeRun(repoId).changed;
      return (!confirmed && askPush(repoId, names)) || act(repoId, async (r) => {
        const pushed = [];
        for (const name of [...names]) {
          await actions.push(r, name);
          pushed.push(name);
          const run = structuredClone(activeRun(repoId));
          run.changed = run.changed.filter((n) => n !== name);
          keepRun(repoId, run);
        }
        return { status: 'pushed', pushed };
      });
    },
  };

  return async (name: string, args?: object): Promise<Answer> => {
    try {
      if (!Object.hasOwn(handlers, name)) fail('UNKNOWN', `Unknown action: ${name}`);
      // The window's own calls are checked when compiling. What arrives here is only checked by each action.
      const handler = handlers[name as ApiName] as (args: object) => unknown;
      return { ok: true, value: await handler(args ?? {}) };
    } catch (e) {
      return { ok: false, error: { code: e instanceof GitError ? e.code : 'ERROR', message: messageOf(e) } };
    }
  };
};
const checkOid = (oid: string) => (/^[0-9a-f]{40,64}$/.test(oid) ? oid : fail('BAD_ID', 'That is not a commit.'));

export { createApi };
