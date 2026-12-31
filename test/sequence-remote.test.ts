import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at as R, chainRepo, code, makeRemoteSetup, sh, commit, step, read, tempDir, tip } from './helpers';
import * as s from '../src/main/git/sequence';
const chain = [step('dev', 'u2'), step('u2', 'u3')];

test('run fetches and fast-forwards branches that are only behind', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'u2']);
  sh(other, 'switch', '-q', 'dev'); commit(other, 'new', '1'); sh(other, 'push', '-q');
  const run = await s.run(R(repo, 'origin'), [step('dev', 'u2')]);
  assert.equal(run.status, 'done'); assert.equal(sh(repo, 'show', 'u2:new'), '1');
});
test('run stops before merging when a branch diverged from its remote', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'u2']);
  sh(other, 'switch', '-q', 'dev'); commit(other, 'new', '1'); sh(other, 'push', '-q');
  sh(repo, 'switch', '-q', 'dev'); commit(repo, 'mine', '1'); sh(repo, 'switch', '-q', 'main');
  const old = tip(repo, 'u2'); const run = await s.run(R(repo, 'origin'), [step('dev', 'u2')]);
  assert.equal(run.status, 'stopped'); assert.match(run.message, /dev/); assert.equal(tip(repo, 'u2'), old);
});
test('failed fetch is reported and can be skipped', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); sh(repo, 'remote', 'set-url', 'origin', '/no/such/place');
  assert.equal((await s.run(R(repo, 'origin'), [step('dev', 'u2')])).status, 'fetch-failed');
  assert.equal((await s.run(R(repo, 'origin'), [step('dev', 'u2')], { skipFetch: true })).status, 'done');
});
test('a remote branch can be the source', async () => {
  const { repo, other } = makeRemoteSetup(['u2']);
  commit(other, 'new', '1'); sh(other, 'push', '-q');
  await s.run(R(repo, 'origin'), [step('refs/remotes/origin/main', 'u2')], {});
  assert.equal(sh(repo, 'show', 'u2:new'), '1');
});
test('missing branch and same-branch steps are refused before anything runs', async () => {
  const repo = chainRepo(); const old = tip(repo, 'u2');
  await assert.rejects(s.run(R(repo), [chain[0], step('nope', 'u3')]), code('NO_BRANCH'));
  await assert.rejects(s.run(R(repo), [step('u2', 'u2')]), code('BAD_STEP'));
  await assert.rejects(s.run(R(repo), []), code('BAD_STEP'));
  assert.equal(tip(repo, 'u2'), old);
});
test('a branch open in another worktree is not moved underneath it', async () => {
  const repo = chainRepo();
  sh(repo, 'worktree', 'add', '-q', tempDir('wt') + '/w', 'u2'); const old = tip(repo, 'u2');
  const run = await s.run(R(repo), chain);
  assert.equal(run.status, 'stopped'); assert.match(run.message, /worktree/); assert.equal(tip(repo, 'u2'), old);
});
test('preview counts commits and marks steps that wait on an earlier one', async () => {
  const repo = chainRepo();
  const p = await s.preview(repo, [...chain, step('nope', 'u3')]);
  assert.deepEqual(p.map((x) => [x.count, x.waits, x.missing]), [[1, false, null], [1, true, null], [0, false, 'nope']]);
});
test('merging a diverged branch with its own remote copy is allowed', async () => {
  const { repo, other } = makeRemoteSetup();
  commit(other, 'theirs', '1'); sh(other, 'push', '-q'); commit(repo, 'mine', '1');
  const run = await s.run(R(repo, 'origin'), [step('refs/remotes/origin/main', 'main')]);
  assert.equal(run.status, 'done', run.message);
  assert.equal(read(repo, 'theirs'), '1');
});
