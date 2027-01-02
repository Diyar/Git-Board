import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AiConfig, AiFields, BoardConfig, Prefs, ProviderId, RepoConfig, Run, Sequence, Workspace } from '../shared/types';

type Raw = Record<string, unknown>;

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isObject = (v: unknown): v is Raw => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const samePath = (a: string, b: string) => {
  const norm = (p: string) => { const n = path.resolve(p).replace(/[\\/]+$/, ''); return process.platform === 'win32' ? n.toLowerCase() : n; };
  return norm(a) === norm(b);
};

type Choices = Omit<Prefs, 'editorProgram'>;
const PREFS: { [K in keyof Choices]: Choices[K][] } = {
  autoFetch: [true, false],
  fetchMinutes: [5, 15, 30, 60],
  theme: ['system', 'light', 'dark'],
  accent: ['blue', 'teal', 'violet', 'graphite'],
  darkAccent: ['yellow', 'blue', 'teal', 'violet', 'graphite'],
  dark: ['black', 'grey', 'blue'],
  density: ['comfortable', 'compact'],
  text: ['normal', 'small', 'large'],
  graph: [true, false],
  notify: [true, false],
  tray: [true, false],
  startup: [false, true],
  updates: [true, false],
  pushReview: ['always', 'problems'],
  pullRequests: [false, true],
  editor: ['vscode', 'cursor', 'custom'],
  sideBySide: [false, true],
};
/** Takes over the values that are allowed. The rest keep what `current` has, or the first choice. */
const cleanPrefs = (raw: unknown, current: Partial<Prefs> = {}) => {
  const given: Raw = isObject(raw) ? raw : {};
  const chosen = Object.fromEntries((Object.keys(PREFS) as (keyof Choices)[]).map((key) => {
    const allowed: unknown[] = PREFS[key];
    return [key, allowed.includes(given[key]) ? given[key] : current[key] ?? allowed[0]];
  })) as unknown as Choices;
  const editorProgram = typeof given.editorProgram === 'string' ? given.editorProgram : current.editorProgram ?? '';
  // Without a program there is nothing to open files in.
  return { ...chosen, editorProgram, ...(chosen.editor === 'custom' && !editorProgram && { editor: 'vscode' as const }) };
};

const AI: ProviderId[] = ['claude', 'openai', 'google', 'compatible'];
/** The chosen AI provider and models. Keys are stored elsewhere, encrypted. */
const cleanAi = (raw: unknown, current: Partial<AiConfig> = {}): AiConfig => {
  const given: Raw = isObject(raw) ? raw : {};
  const models: Raw = isObject(given.models) ? given.models : {};
  const model = (id: ProviderId) => { const m = models[id]; return typeof m === 'string' ? m.trim() : current.models?.[id] ?? ''; };
  return {
    provider: (['none', ...AI] as const).find((p) => p === given.provider) ?? current.provider ?? 'none',
    models: { claude: model('claude'), openai: model('openai'), google: model('google'), compatible: model('compatible') },
    baseURL: typeof given.baseURL === 'string' ? given.baseURL.trim() : current.baseURL ?? 'http://localhost:11434/v1',
  };
};

const cleanSequence = (s: Raw): Sequence => ({
  id: isText(s.id) ? s.id : randomUUID(),
  name: isText(s.name) ? s.name : 'Sequence',
  steps: listOf(s.steps).filter(isObject).flatMap(({ from, into, off }) => (isText(from) && isText(into) ? [{ from, into, ...(off === true && { off }) }] : [])),
});
type RepoFields = { path: string } & Partial<Record<Exclude<keyof RepoConfig, 'path'>, unknown>>;
const cleanRepo = (id: string, r: RepoFields): RepoConfig => {
  const sequences = listOf(r.sequences).filter(isObject).map(cleanSequence);
  const chosen = sequences.find((s) => s.id === r.sequence)?.id;
  return {
    id, path: r.path, name: isText(r.name) ? r.name : path.basename(r.path),
    remote: isText(r.remote) ? r.remote : null,
    protected: listOf(r.protected).filter(isText),
    sequences, ...(chosen && { sequence: chosen }),
  };
};
/** A sequence that was still going when the app closed. What it merged until then can still be pushed. */
const reopened = (run: Run): Run => (run.status === 'running' ? { ...run, status: 'stopped', message: 'Git Board was closed before this sequence finished. Run it again to do the rest.' } : run);
/** Keeps only what the app understands, so a hand-edited or imported file can't break it. */
const normalize = (raw: Raw): BoardConfig => {
  const repos: Record<string, RepoConfig> = {};
  for (const [id, r] of Object.entries(isObject(raw.repos) ? raw.repos : {})) if (isObject(r) && isText(r.path)) repos[id] = cleanRepo(id, { ...r, path: r.path });
  const workspaces: Workspace[] = listOf(raw.workspaces).filter(isObject).flatMap((w) => (isText(w.name) ? [{
    id: isText(w.id) ? w.id : randomUUID(), name: w.name, repoIds: [...new Set(listOf(w.repoIds).filter(isText))].filter((id) => repos[id]),
  }] : []));
  const runs: Record<string, Run> = {};
  for (const [id, run] of Object.entries(isObject(raw.runs) ? raw.runs : {})) if (repos[id] && isObject(run)) runs[id] = reopened(run as unknown as Run); // only this app writes these
  return {
    version: 1, workspaces, repos, runs,
    activeWorkspace: workspaces.find((w) => w.id === raw.activeWorkspace)?.id ?? workspaces[0]?.id ?? null,
    prefs: cleanPrefs(raw.prefs),
    ai: cleanAi(raw.ai),
  };
};

class Config {
  readonly file: string;
  data: BoardConfig;
  constructor(file: string) {
    this.file = file;
    let raw: Raw = {};
    if (fs.existsSync(file)) {
      try {
        const saved: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!isObject(saved)) throw new Error('not an object');
        raw = saved;
      } catch {
        raw = {};
        fs.renameSync(file, `${file}.damaged-${Date.now()}`);
      }
    }
    this.data = normalize(raw);
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
  workspace(id: string): Workspace { return this.data.workspaces.find((w) => w.id === id) ?? (() => { throw new Error('That workspace no longer exists.'); })(); }
  repo(id: string): RepoConfig { return this.data.repos[id] ?? (() => { throw new Error('That repo is no longer on the board.'); })(); }
  addWorkspace(name: string) {
    if (!String(name ?? '').trim()) throw new Error('Give the workspace a name.');
    const w = { id: randomUUID(), name: name.trim(), repoIds: [] };
    this.data.workspaces.push(w);
    this.data.activeWorkspace = w.id;
    this.save();
    return w;
  }
  renameWorkspace(id: string, name: string) {
    if (!String(name ?? '').trim()) throw new Error('Give the workspace a name.');
    this.workspace(id).name = name.trim();
    this.save();
  }
  removeWorkspace(id: string) {
    this.data.workspaces = this.data.workspaces.filter((w) => w.id !== id);
    if (this.data.activeWorkspace === id) this.data.activeWorkspace = this.data.workspaces[0]?.id ?? null;
    this.dropUnused();
    this.save();
  }
  moveWorkspace(id: string, by: number) {
    const list = this.data.workspaces;
    const at = list.indexOf(this.workspace(id));
    const to = at + by;
    if (!Number.isInteger(to) || to < 0 || to >= list.length) return;
    list.splice(to, 0, ...list.splice(at, 1));
    this.save();
  }
  selectWorkspace(id: string) { this.data.activeWorkspace = this.workspace(id).id; this.save(); }
  addRepo(workspaceId: string, fields: { path: string } & Partial<RepoConfig>) {
    const w = this.workspace(workspaceId);
    let repo = Object.values(this.data.repos).find((r) => samePath(r.path, fields.path));
    if (!repo) { const id = randomUUID(); repo = this.data.repos[id] = cleanRepo(id, fields); }
    if (!w.repoIds.includes(repo.id)) w.repoIds.push(repo.id);
    this.save();
    return repo;
  }
  removeRepo(workspaceId: string, id: string) {
    const w = this.workspace(workspaceId);
    w.repoIds = w.repoIds.filter((x) => x !== id);
    this.dropUnused();
    this.save();
  }
  /** Takes a folder that no longer exists off every workspace. */
  forgetFolder(place: string) {
    for (const w of this.data.workspaces) w.repoIds = w.repoIds.filter((id) => !samePath(this.data.repos[id].path, place));
    this.dropUnused();
    this.save();
  }
  moveRepo(workspaceId: string, id: string, by: number) {
    const ids = this.workspace(workspaceId).repoIds;
    const at = ids.indexOf(id);
    const to = at + by;
    if (at < 0 || !Number.isInteger(to) || to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(at, 1));
    this.save();
  }
  updateRepo(id: string, fields: Partial<Record<keyof RepoConfig, unknown>> & { path?: string }) { this.data.repos[id] = cleanRepo(id, { ...this.repo(id), ...fields }); this.save(); return this.data.repos[id]; }
  /** Follows a renamed branch in everything that is saved about its repo. */
  renameBranch(id: string, from: string, to: string) {
    const repo = this.repo(id);
    const [old, now] = [`refs/heads/${from}`, `refs/heads/${to}`];
    const run = this.data.runs[id];
    if (run) this.data.runs[id] = { ...run, changed: run.changed.map((n) => (n === from ? to : n)) };
    this.updateRepo(id, {
      protected: repo.protected.map((n) => (n === from ? to : n)),
      sequences: repo.sequences.map((s) => ({ ...s, steps: s.steps.map((x) => ({ ...x, from: x.from === old ? now : x.from, into: x.into === old ? now : x.into })) })),
    });
  }
  setPrefs(prefs: Partial<Prefs>) { this.data.prefs = cleanPrefs(prefs, this.data.prefs); this.save(); }
  setAi(fields: AiFields) { this.data.ai = cleanAi(fields, this.data.ai); this.save(); }
  setRun(id: string, run: Run | null) { if (run) this.data.runs[id] = run; else delete this.data.runs[id]; this.save(); }
  dropUnused() {
    const used = new Set(this.data.workspaces.flatMap((w) => w.repoIds));
    for (const id of Object.keys(this.data.repos)) if (!used.has(id)) { delete this.data.repos[id]; delete this.data.runs[id]; }
  }
  exportText() { const { runs, ...rest } = this.data; return JSON.stringify(rest, null, 2); }
  importText(text: string) {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { /* reported below */ }
    if (!isObject(raw) || !Array.isArray(raw.workspaces) || !isObject(raw.repos)) throw new Error('This is not a Git Board settings file.');
    // Which program to start is never taken from a file that someone else may have made.
    const { editorProgram } = this.data.prefs;
    this.data = normalize({ ...raw, runs: {}, prefs: { ...(isObject(raw.prefs) ? raw.prefs : {}), editorProgram } });
    this.save();
  }
}
export { Config, samePath };
