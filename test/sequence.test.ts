import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at as R, chainRepo, code, makeRepo, makeRemoteSetup, sh, commit, statuses, step, write, read, tip } from './helpers';
import type { Step } from '../src/shared/types';
import * as s from '../src/main/git/sequence';
const chain = [step('dev', 'u2'), step('u2', 'u3')];

test('merges down the chain in the background without touching HEAD, index or files', async () => {
  const repo = chainRepo();
  write(repo, 'base.txt', 'dirty\n'); write(repo, 'st.txt', 's'); sh(repo, 'add', 'st.txt');
  const before = [tip(repo, 'HEAD'), sh(repo, 'status', '--porcelain'), sh(repo, 'ls-files', '-s')];
  const run = await s.run(R(repo), chain);
  assert.equal(run.status, 'done'); assert.deepEqual(statuses(run), ['merged', 'merged']);
  assert.deepEqual([tip(repo, 'HEAD'), sh(repo, 'status', '--porcelain'), sh(repo, 'ls-files', '-s')], before);
  assert.equal(sh(repo, 'show', 'u3:dev.txt'), 'dev');
  assert.equal(sh(repo, 'log', '-1', '--format=%s', 'u3'), "Merge branch 'u2' into u3");
  assert.equal(sh(repo, 'log', '-1', '--format=%P', 'u2').split(' ').length, 2);
  assert.deepEqual(run.changed, ['u2', 'u3']);
});
test('background merge gives the same tree and parents as git merge', async () => {
  const repo = chainRepo();
  sh(repo, 'switch', '-q', '--detach', 'u2'); sh(repo, 'merge', '-q', '--no-edit', 'dev');
  const expected = sh(repo, 'log', '-1', '--format=%T %P'); sh(repo, 'switch', '-q', 'main');
  await s.run(R(repo), [chain[0]]);
  assert.equal(sh(repo, 'log', '-1', '--format=%T %P', 'u2'), expected);
});
test('up to date and fast-forward steps', async () => {
  const repo = makeRepo(); sh(repo, 'branch', 'u2'); sh(repo, 'branch', 'u3');
  sh(repo, 'switch', '-q', '-c', 'dev'); const c = commit(repo, 'x', '1'); sh(repo, 'switch', '-q', 'main');
  assert.deepEqual(statuses(await s.run(R(repo), chain)), ['fast-forward', 'fast-forward']);
  assert.equal(tip(repo, 'u3'), c);
  const again = await s.run(R(repo), chain);
  assert.deepEqual(statuses(again), ['up-to-date', 'up-to-date']); assert.deepEqual(again.changed, []);
});
test('merge.ff=false makes a merge commit in the background too', async () => {
  const repo = makeRepo(); sh(repo, 'branch', 'u2'); sh(repo, 'switch', '-q', '-c', 'dev'); commit(repo, 'x', '1');
  sh(repo, 'config', 'merge.ff', 'false');
  assert.deepEqual(statuses(await s.run(R(repo), [chain[0]])), ['merged']);
});
test('merging into the checked out branch updates its files', async () => {
  const repo = chainRepo(); sh(repo, 'switch', '-q', 'u3');
  await s.run(R(repo), chain);
  assert.equal(read(repo, 'dev.txt'), 'dev\n'); assert.equal(sh(repo, 'status', '--porcelain'), '');
});
test('checked out branch with blocking changes stops and keeps them', async () => {
  const repo = chainRepo(); sh(repo, 'switch', '-q', 'u3'); write(repo, 'dev.txt', 'mine\n');
  const old = tip(repo, 'u3');
  const run = await s.run(R(repo), chain);
  assert.equal(run.status, 'stopped'); assert.match(run.message, /overwritten/);
  assert.deepEqual(run.changed, ['u2']);
  assert.equal(tip(repo, 'u3'), old); assert.equal(read(repo, 'dev.txt'), 'mine\n');
});
const off = (s: Step): Step => ({ ...s, off: true });
test('a step that is turned off is skipped and the others still run', async () => {
  const repo = chainRepo(); const before = tip(repo, 'u2');
  const run = await s.run(R(repo), [off(chain[0]), chain[1]]);
  assert.equal(run.status, 'done'); assert.deepEqual(statuses(run), ['skipped', 'merged']); assert.deepEqual(run.changed, ['u3']);
  assert.equal(tip(repo, 'u2'), before); assert.equal(sh(repo, 'show', 'u3:u2.txt'), 'u2');
  assert.deepEqual(run.steps, [off(chain[0]), chain[1]]);
});
test('a turned-off step may name a missing branch, but not every step can be off', async () => {
  const repo = chainRepo();
  assert.deepEqual(statuses(await s.run(R(repo), [chain[0], off(step('gone', 'u3'))])), ['merged', 'skipped']);
  await assert.rejects(s.run(R(repo), chain.map(off)), /turned off/);
});
test('preview counts nothing for a turned-off step, and later steps do not wait for it', async () => {
  const [a, b] = await s.preview(chainRepo(), [off(chain[0]), chain[1]]);
  assert.deepEqual(a, { count: 0, waits: false, missing: null, off: true }); assert.deepEqual(b, { count: 1, waits: false, missing: null });
});
test('a branch used only by a turned-off step is not caught up or checked', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'u2', 'u3']);
  sh(other, 'switch', '-q', 'dev'); commit(other, 'o', '1'); sh(other, 'push', '-q');
  sh(repo, 'switch', '-q', 'dev'); const mine = commit(repo, 'm', '1'); sh(repo, 'switch', '-q', 'main');
  assert.equal((await s.run(R(repo, 'origin'), [off(chain[0]), chain[1]])).status, 'done'); assert.equal(tip(repo, 'dev'), mine);
});
