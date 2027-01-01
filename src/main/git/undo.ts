import fs from 'node:fs';
import { git, fail } from './run';
import { gitDirOf, readOperation } from './read';
import type { Target } from './actions';

const quiet = { quiet: true };
/** A local branch at one moment. `remote` and `merge` are what it follows, kept to bring back a deleted branch. */
interface Spot { name: string; oid: string; current: boolean; worktree: string; remote: string; merge: string }
interface Change { name: string; before: Spot; after: string | null; shared: boolean }
/** `at` is when it was done, in milliseconds. */
export interface UndoEntry { label: string; keepFiles: boolean; changes: Change[]; at: number }

/** Git may throw away commits that no branch has after two weeks. */
const KEPT = 14 * 86_400_000;
const isOid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v);
const isEntry = (e: UndoEntry) => typeof e?.label === 'string' && Number.isFinite(e.at) && Array.isArray(e.changes) && e.changes.length > 0
  && e.changes.every((c) => typeof c?.name === 'string' && c.before?.name === c.name && isOid(c.before.oid) && (c.after === null || isOid(c.after)));
/** What could be undone when the app closed, by repo id. Whether it still fits is checked before it is offered. */
export const loadUndos = (file?: string, now = Date.now()) => {
  const kept = new Map<string, UndoEntry[]>();
  if (!file) return kept;
  try {
    for (const [id, list] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, UndoEntry[]>)) {
      // An older entry only fits after the newer ones, so the list starts after the last one that is too old or damaged.
      const good = list.slice(list.findLastIndex((e) => !isEntry(e) || now - e.at > KEPT) + 1);
      if (good.length) kept.set(id, good);
    }
  } catch { /* none yet, or not readable: then there is nothing to undo */ }
  return kept;
};
export const saveUndos = (file: string | undefined, undos: Map<string, UndoEntry[]>) => {
  if (!file) return;
  try { fs.writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(undos))); fs.renameSync(`${file}.tmp`, file); } catch { /* it still works until the app closes */ }
};

export const snapshot = async (repo: string): Promise<Spot[]> => {
  const fields = ['refname', 'objectname', 'HEAD', 'worktreepath', 'upstream:remotename', 'upstream:remoteref'];
  const { stdout } = await git(repo, ['for-each-ref', `--format=${fields.map((f) => `%(${f})`).join('%00')}`, 'refs/heads'], quiet);
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [ref, oid, head, worktree, remote, merge] = line.split('\0');
    return { name: ref.slice(11), oid, current: head === '*', worktree, remote, merge };
  });
};
const onRemote = async (repo: string, oid: string) =>
  !!(await git(repo, ['for-each-ref', '--count=1', `--contains=${oid}`, '--format=%(refname)', 'refs/remotes'], quiet)).stdout.trim();

/** What an action did to the local branches, or null when none moved or was deleted. New branches are left out: deleting one is its undo. */
export const entryFor = async (repo: string, label: string, before: Spot[], keepFiles = false): Promise<UndoEntry | null> => {
  const now = new Map((await snapshot(repo)).map((s) => [s.name, s.oid]));
  const moved = before.filter((s) => now.get(s.name) !== s.oid);
  const changes = await Promise.all(moved.map(async (s) => {
    const after = now.get(s.name) ?? null;
    return { name: s.name, before: s, after, shared: !!after && await onRemote(repo, after) };
  }));
  return changes.length ? { label, keepFiles, changes, at: Date.now() } : null;
};

/** Why this can't be undone any more, or null when it can. */
export const problemWith = async (repo: string, entry: UndoEntry): Promise<{ code: string; message: string } | null> => {
  const now = new Map((await snapshot(repo)).map((s) => [s.name, s.oid]));
  for (const c of entry.changes) {
    if ((now.get(c.name) ?? null) !== c.after) return { code: 'MOVED', message: `“${c.name}” has changed since then, so this can't be undone.` };
    if (c.after && !c.shared && await onRemote(repo, c.after)) return { code: 'PUSHED', message: `“${c.name}” was pushed since then, so this can't be undone.` };
  }
  return null;
};

/** Puts the branches back where they were. Uncommitted work is kept; if it is in the way, nothing changes. */
export const undo = async (repo: Target, entry: UndoEntry) => {
  if (readOperation(await gitDirOf(repo.path))) fail('BUSY', 'A merge or rebase is in progress in this repo. Finish or stop it first.');
  const problem = await problemWith(repo.path, entry);
  if (problem) fail(problem.code, problem.message);
  const there = (await git(repo.path, ['cat-file', '--batch-check'], { ...quiet, input: entry.changes.map((c) => `${c.before.oid}\n`).join('') })).stdout;
  if (/ missing$/m.test(there)) fail('GONE', 'Git has cleaned up the commits this would go back to, so it can’t be undone any more.');
  const spots = new Map((await snapshot(repo.path)).map((s) => [s.name, s]));
  const current = entry.changes.find((c) => spots.get(c.name)?.current);
  for (const { name } of entry.changes) {
    const spot = spots.get(name);
    if (spot?.worktree && !spot.current) fail('WORKTREE', `“${name}” is open in another worktree (${spot.worktree}).`);
  }
  // The checked out branch goes first, because it is the only one that can be refused.
  if (current) {
    try { await git(repo.path, ['reset', entry.keepFiles ? '--soft' : '--keep', current.before.oid]); } catch (e) {
      if (entry.keepFiles) throw e;
      fail('IN_THE_WAY', `Undoing this would overwrite uncommitted changes on “${current.name}”. Commit or stash them first. Nothing was changed.`);
    }
  }
  for (const { name, before, after } of entry.changes) {
    if (name === current?.name) continue;
    if (after) { await git(repo.path, ['update-ref', '-m', `undo: ${entry.label}`, `refs/heads/${name}`, before.oid, after]); continue; }
    await git(repo.path, ['branch', '--no-track', name, before.oid]);
    if (before.remote && before.merge) {
      await git(repo.path, ['config', `branch.${name}.remote`, before.remote]);
      await git(repo.path, ['config', `branch.${name}.merge`, before.merge]);
    }
  }
  return { status: 'undone' as const, branches: entry.changes.map((c) => c.name) };
};
