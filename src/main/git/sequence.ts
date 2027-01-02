import fs from 'node:fs';
import path from 'node:path';
import { git, fail, messageOf, outputOf } from './run';
import { filledIn, remembering } from './remembered';
import { readRefs, readRepo, gitDirOf, readOperation } from './read';
import { fetch, catchUp, moveBranch, runCommit, switchTo, type Target } from './actions';
import type { Ref, Run, Status, Step, StepPreview, StepResult } from '../../shared/types';

type Progress = (run: Run) => void | Promise<void>;

const short = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '');
const isLocal = (ref: string) => ref.startsWith('refs/heads/');
const mergeMessage = ({ from, into }: Step) =>
  `Merge ${isLocal(from) ? 'branch' : 'remote-tracking branch'} '${short(from)}' into ${short(into)}`;

const findRef = (refs: Ref[], ref: string) => refs.find((r) => r.ref === ref) ?? fail('NO_BRANCH', `The branch “${short(ref)}” does not exist in this repo.`);
const contains = async (repo: Target, into: string, from: string) =>
  (await git(repo.path, ['merge-base', '--is-ancestor', from, into], { quiet: true, okCodes: [0, 1] })).exitCode === 0;
const configValue = async (repo: Target, key: string, ...type: string[]) =>
  (await git(repo.path, ['config', ...type, '--get', key], { quiet: true, okCodes: [0, 1] })).stdout.trim();

/** Merges one step. A conflict is found before the branch or any file changes. */
const mergeStep = async (repo: Target, step: Step): Promise<StepResult> => {
  const refs = await readRefs(repo.path);
  const from = findRef(refs, step.from);
  const into = { ...findRef(refs, step.into), name: short(step.into) };
  if (await contains(repo, into.oid, from.oid)) return { status: 'up-to-date' };
  if (into.worktree && !into.current) fail('WORKTREE', `“${into.name}” is open in another worktree (${into.worktree}).`);
  const ff = await configValue(repo, 'merge.ff');
  const canForward = await contains(repo, from.oid, into.oid);
  const forward = canForward && ff !== 'false' && ff !== 'no';
  if (ff === 'only' && !canForward) fail('FF_ONLY', 'This repo only allows fast-forward merges (merge.ff is “only”), and this step needs a real merge.');

  let tree = '';
  if (!forward) {
    const result = await git(repo.path, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', into.oid, from.oid], { okCodes: [0, 1] });
    const [oid, ...files] = result.stdout.split('\0').filter(Boolean);
    if (result.exitCode === 1) return { status: 'conflict', files: [...new Set(files)] };
    tree = oid;
  }
  const status = forward ? 'fast-forward' : 'merged';
  if (into.current) {
    await git(repo.path, ['merge', '--no-edit', '-m', mergeMessage(step), step.from]);
    return { status };
  }
  let target = from.oid;
  if (!forward) {
    const sign = (await configValue(repo, 'commit.gpgsign', '--bool')) === 'true' ? ['-S'] : [];
    target = (await git(repo.path, ['commit-tree', ...sign, '-p', into.oid, '-p', from.oid, '-m', mergeMessage(step), tree])).stdout.trim();
  }
  await moveBranch(repo, into, target, `merge ${short(step.from)}: ${forward ? 'Fast-forward' : 'Merge made in the background'}`);
  return { status };
};

const checkSteps = async (repo: Target, steps: Step[]) => {
  if (!steps?.length) fail('BAD_STEP', 'Add at least one step to the sequence.');
  const active = steps.filter((s) => !s.off);
  if (!active.length) fail('BAD_STEP', 'Every step in this sequence is turned off. Turn one on to run it.');
  const refs = await readRefs(repo.path);
  for (const step of active) {
    if (!isLocal(step.into)) fail('BAD_STEP', 'Each step must merge into a local branch.');
    if (step.from === step.into) fail('BAD_STEP', `A step can't merge “${short(step.from)}” into itself.`);
    findRef(refs, step.from);
    findRef(refs, step.into);
  }
};
const addChanged = (run: Run, name: string) => { if (!run.changed.includes(name)) run.changed.push(name); };

const runFrom = async (repo: Target, run: Run, start: number, onProgress: Progress): Promise<Run> => {
  for (let i = start; i < run.steps.length; i++) {
    if (run.steps[i].off) { run.results[i] = { status: 'skipped' }; continue; }
    run.index = i;
    run.results[i] = { status: 'running' };
    await onProgress(run);
    try { run.results[i] = await mergeStep(repo, run.steps[i]); } catch (e) {
      run.results[i] = { status: 'failed' };
      return Object.assign(run, { status: 'stopped', message: messageOf(e) });
    }
    if (run.results[i].status === 'conflict') return Object.assign(run, { status: 'conflict', message: '' });
    if (run.results[i].status !== 'up-to-date') addChanged(run, short(run.steps[i].into));
    await onProgress(run);
  }
  return Object.assign(run, { status: 'done', message: '' });
};

const run = async (repo: Target, steps: Step[], { skipFetch = false, onProgress = () => {} }: { skipFetch?: boolean; onProgress?: Progress } = {}): Promise<Run> => {
  await checkSteps(repo, steps);
  const state: Run = { status: 'running', steps: steps.map(({ from, into, off }) => ({ from, into, ...(off && { off }) })), index: 0, results: [], changed: [], message: '' };
  await onProgress(state);
  if (repo.remote && !skipFetch) {
    try { await fetch(repo); } catch (e) { return Object.assign(state, { status: 'fetch-failed', message: messageOf(e) }); }
  }
  const active = steps.filter((s) => !s.off);
  const locals = [...new Set(active.flatMap((s) => [s.from, s.into]).filter(isLocal))];
  const refs = await readRefs(repo.path);
  for (const ref of locals) {
    // Merging a branch with its own remote copy is how a diverged branch gets fixed.
    const upstream = findRef(refs, ref).upstreamRef;
    if (upstream && active.some((s) => s.into === ref && s.from === upstream)) continue;
    try {
      const r = await catchUp(repo, short(ref));
      if (r.status === 'diverged') {
        return Object.assign(state, { status: 'stopped',
          message: `“${r.branch}” and its remote copy both have new commits (${r.ahead} here, ${r.behind} there). Bring them together first, then run the sequence again.` });
      }
    } catch (e) { return Object.assign(state, { status: 'stopped', message: messageOf(e) }); }
  }
  return runFrom(repo, state, 0, onProgress);
};

/** Starts the conflicted merge for real, so the user can fix it in their editor. */
const resolve = async (repo: Target, state: Run, { stashFirst = false }: { stashFirst?: boolean } = {}): Promise<Run> => {
  const step = state.steps[state.index];
  if (readOperation(await gitDirOf(repo.path))) fail('BUSY', 'Another merge or rebase is in progress in this repo. Finish it first.');
  await switchTo(repo, short(step.into), { stashFirst });
  let remembered: string[] = [];
  try { await git(repo.path, ['merge', '--no-edit', '-m', mergeMessage(step), step.from], { env: { ...await remembering(repo), LC_ALL: 'C' } }); } catch (e) {
    if (readOperation(await gitDirOf(repo.path)) !== 'merge') throw e;
    const { stdout, stderr } = outputOf(e);
    remembered = filledIn(`${stdout}\n${stderr}`);
  }
  return { ...state, status: 'resolving', message: '', remembered };
};

const markResolved = async (repo: Target, files: string[], { force = false }: { force?: boolean } = {}) => {
  const known = ((await readRepo(repo.path)).changes ?? []).filter((c) => c.kind === 'conflict').map((c) => c.path);
  const targets = files.filter((f) => known.includes(f));
  const hasMarkers = (f: string) => {
    const file = path.join(repo.path, f);
    return fs.existsSync(file) && fs.statSync(file).isFile() && /^(<{7}|>{7}) /m.test(fs.readFileSync(file, 'utf8'));
  };
  const markers = force ? [] : targets.filter(hasMarkers);
  const ready = targets.filter((f) => !markers.includes(f));
  if (ready.length) await git(repo.path, ['--literal-pathspecs', 'add', '-A', '--', ...ready]);
  return { markers, resolved: ready };
};

/** Commits the merge in progress. */
const finishMerge = async (repo: Target): Promise<Status<'nothing' | 'merged'>> => {
  const state = await readRepo(repo.path);
  if (state.state !== 'ok') return fail('NO_REPO', state.message ?? 'The folder was not found.');
  if (state.changes.some((c) => c.kind === 'conflict')) fail('STILL_CONFLICTED', 'Some files still have conflicts. Fix them and mark them resolved first.');
  if (state.operation !== 'merge') return { status: 'nothing' };
  await runCommit(repo, ['commit', '--no-edit'], { env: await remembering(repo) });
  return { status: 'merged' };
};
const continueRun = async (repo: Target, state: Run, { onProgress = () => {} }: { onProgress?: Progress } = {}) => {
  await finishMerge(repo);
  const step = state.steps[state.index];
  const refs = await readRefs(repo.path);
  if (!(await contains(repo, findRef(refs, step.into).oid, findRef(refs, step.from).oid)))
    fail('NOT_MERGED', `“${short(step.from)}” is not merged into “${short(step.into)}” yet, so the sequence can't continue. Run it again from the start.`);
  state.results[state.index] = { status: 'merged' };
  addChanged(state, short(step.into));
  return runFrom(repo, state, state.index + 1, onProgress);
};
const abortMerge = async (repo: Target): Promise<Status<'aborted'>> => {
  if (readOperation(await gitDirOf(repo.path)) === 'merge') await git(repo.path, ['merge', '--abort']);
  return { status: 'aborted' };
};
const abort = async (repo: Target, state: Run): Promise<Run> => {
  if (state.status === 'resolving') await abortMerge(repo);
  state.results[state.index] = { status: 'aborted' };
  return { ...state, status: 'stopped', message: 'You stopped this sequence. Earlier merges were kept.' };
};

/** How much each step would merge right now. A step fed by an earlier unfinished one is marked as waiting. */
const preview = async (repoPath: string, steps: Step[]): Promise<StepPreview[]> => {
  const refs = await readRefs(repoPath);
  const pending = new Set<string>();
  const result: StepPreview[] = [];
  for (const { from, into, off } of steps) {
    if (off) { result.push({ count: 0, waits: false, missing: null, off }); continue; }
    const a = refs.find((r) => r.ref === from);
    const b = refs.find((r) => r.ref === into);
    if (!a || !b) { result.push({ count: 0, waits: false, missing: short(a ? into : from) }); continue; }
    const count = Number((await git(repoPath, ['rev-list', '--count', `${b.oid}..${a.oid}`], { quiet: true })).stdout);
    const waits = pending.has(from);
    if (count || waits) pending.add(into);
    result.push({ count, waits, missing: null });
  }
  return result;
};

export { configValue, run, resolve, markResolved, finishMerge, continueRun, abort, abortMerge, preview, short };
