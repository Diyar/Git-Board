import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRepo, read, readOk, sh, testApi, tip, write } from './helpers';
import { bring } from '../src/main/git/places';
import { startHere } from '../src/main/git/start-here';
import { keepSide } from '../src/main/git/keep-side';

/** `dev` has three commits that `prod` lacks. */
const three = () => { const repo = makeRepo(); sh(repo, 'branch', 'prod'); sh(repo, 'switch', '-qc', 'dev'); const ids = ['a', 'b', 'c'].map((f) => commit(repo, 'list', `${f}\n`, `Write ${f}`)); return { repo, ids }; };
/** A commit on `dev` that conflicts on `prod`. */
const clash = () => { const repo = makeRepo(); sh(repo, 'branch', 'prod'); sh(repo, 'switch', '-qc', 'dev'); const id = commit(repo, 'base.txt', 'dev\n', 'Dev'); sh(repo, 'switch', '-q', 'prod'); commit(repo, 'base.txt', 'prod\n', 'Prod'); return { repo, id }; };
const subjects = (repo: string, ref: string) => sh(repo, 'log', '--reverse', '--format=%s', `main..${ref}`).split('\n');
const board = async (repo: string) => { const t = testApi(); const ws = await t.ok('addWorkspace', { name: 'W' }); await t.ok('addRepos', { workspaceId: ws.id, paths: [repo] }); return { ...t, repoId: Object.keys(t.config.data.repos)[0] }; };

test('brings several commits oldest first, however they were chosen, checked out or not', async () => {
  for (const on of ['dev', 'prod']) {
    const { repo, ids } = three(); sh(repo, 'switch', '-q', on);
    assert.deepEqual(await bring(at(repo), [ids[2], ids[0], ids[1]], 'prod'), { status: 'brought', branch: 'prod', count: 3 });
    assert.deepEqual(subjects(repo, 'prod'), ['Write a', 'Write b', 'Write c']); assert.equal(sh(repo, 'show', 'prod:list'), 'c'); assert.equal(sh(repo, 'status', '--porcelain'), '');
  }
});
test('leaves out commits the branch has already, and brings all or none', async () => {
  const { repo, ids } = three(); await bring(at(repo), ids[0], 'prod');
  assert.deepEqual(await bring(at(repo), ids.slice(0, 2), 'prod'), { status: 'brought', branch: 'prod', count: 1 });
  sh(repo, 'switch', '-q', '--detach', 'prod'); sh(repo, 'branch', 'old', 'main'); sh(repo, 'switch', '-q', 'dev');
  const fine = commit(repo, 'fine', '1'); const old = tip(repo, 'old');
  assert.equal((await bring(at(repo), [ids[1], fine], 'old')).status, 'conflict'); assert.equal(tip(repo, 'old'), old);
  await assert.rejects(bring(at(repo), [], 'old'), code('NO_COMMIT'));
});
test('a commit that conflicts can be resolved on the spot, and the whole thing undone', async () => {
  const { repo, id } = clash(); sh(repo, 'switch', '-q', 'dev'); const old = tip(repo, 'prod'); const { ok, repoId } = await board(repo);
  assert.equal((await ok('bringCommits', { repoId, oids: [id], branch: 'prod' })).status, 'conflict');
  assert.deepEqual(await ok('startHere', { repoId, what: 'bring', oids: [id], branch: 'prod' }), { status: 'resolving', branch: 'prod', files: ['base.txt'] });
  const state = await readOk(repo); assert.deepEqual([state.operation, state.head.branch], ['cherry-pick', 'prod']);
  write(repo, 'base.txt', 'both\n'); await ok('markResolved', { repoId, paths: ['base.txt'] }); assert.equal((await ok('continueOperation', { repoId })).status, 'finished');
  assert.deepEqual(subjects(repo, 'prod'), ['Prod', 'Dev']); await ok('undo', { repoId, confirmed: true }); assert.equal(tip(repo, 'prod'), old);
});
test('a revert that conflicts can be resolved on the spot, or stopped', async () => {
  const repo = makeRepo(); const one = commit(repo, 'base.txt', 'one\n'); const now = commit(repo, 'base.txt', 'two\n');
  assert.equal((await startHere(at(repo), 'revert', [one], 'main')).status, 'resolving'); assert.equal((await readOk(repo)).operation, 'revert');
  await assert.rejects(startHere(at(repo), 'revert', [one], 'main'), code('BUSY'));
  const { ok, repoId } = await board(repo); await ok('abortOperation', { repoId, confirmed: true }); assert.equal(tip(repo, 'main'), now); assert.equal(read(repo, 'base.txt'), 'two\n');
});
test('uncommitted changes in the way are never overwritten, and can be stashed first', async () => {
  const { repo, id } = clash(); write(repo, 'base.txt', 'mine\n'); const old = tip(repo, 'prod');
  await assert.rejects(startHere(at(repo), 'bring', [id], 'prod'), code('SWITCH_BLOCKED'));
  assert.equal(read(repo, 'base.txt'), 'mine\n'); assert.equal(tip(repo, 'prod'), old); assert.equal((await readOk(repo)).operation, null);
  assert.equal((await startHere(at(repo), 'bring', [id], 'prod', { stashFirst: true })).status, 'resolving'); assert.equal((await readOk(repo)).stashes.length, 1);
});
test('several commits: a later one refused by local changes leaves nothing behind', async () => {
  const { repo, ids } = three(); const extra = commit(repo, 'base.txt', 'new\n'); sh(repo, 'switch', '-q', 'prod'); write(repo, 'base.txt', 'mine\n'); const old = tip(repo, 'prod');
  await assert.rejects(startHere(at(repo), 'bring', [ids[0], extra], 'prod'), code('SWITCH_BLOCKED'));
  assert.equal(tip(repo, 'prod'), old); assert.equal(read(repo, 'base.txt'), 'mine\n'); assert.equal(fs.existsSync(path.join(repo, '.git/sequencer')), false);
  await assert.rejects(bring(at(repo), [ids[0], extra], 'prod')); assert.equal(tip(repo, 'prod'), old); assert.equal(read(repo, 'base.txt'), 'mine\n');
});
test('keeps one side of a whole file, after asking', async () => {
  for (const [side, text] of [['ours', 'prod\n'], ['theirs', 'dev\n']] as const) {
    const { repo } = clash(); assert.throws(() => sh(repo, 'merge', 'dev')); const { ok, asks, refused, repoId } = await board(repo);
    await asks('keepSide', { repoId, path: 'base.txt', side }); assert.match(read(repo, 'base.txt'), /<<<<<<</);
    await ok('keepSide', { repoId, path: 'base.txt', side, confirmed: true }); assert.equal(read(repo, 'base.txt'), text); assert.ok(!(await readOk(repo)).changes.some((c) => c.kind === 'conflict'));
    assert.equal(await refused('keepSide', { repoId, path: 'base.txt', side, confirmed: true }), side === 'ours' ? 'NO_FILE' : 'NO_FILE');
  }
});
test('keeps the side that deleted the file, or the one that changed it', async () => {
  for (const side of ['ours', 'theirs'] as const) {
    const repo = makeRepo(); sh(repo, 'switch', '-qc', 'dev'); commit(repo, 'base.txt', 'dev\n'); sh(repo, 'switch', '-q', 'main'); sh(repo, 'rm', '-q', 'base.txt'); sh(repo, 'commit', '-qm', 'Gone');
    assert.throws(() => sh(repo, 'merge', 'dev')); await keepSide(at(repo), 'base.txt', side);
    assert.equal(fs.existsSync(path.join(repo, 'base.txt')), side === 'theirs'); assert.ok(!(await readOk(repo)).changes.some((c) => c.kind === 'conflict'));
  }
});
