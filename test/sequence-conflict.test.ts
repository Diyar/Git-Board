import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at as R, chainRepo, code, sh, commit, step, write, tip } from './helpers';
import * as s from '../src/main/git/sequence';
const chain = [step('dev', 'u2'), step('u2', 'u3')];

const conflictRepo = () => {
  const repo = chainRepo();
  sh(repo, 'switch', '-q', 'dev'); commit(repo, 'base.txt', 'dev\n');
  sh(repo, 'switch', '-q', 'u3'); commit(repo, 'base.txt', 'u3\n');
  sh(repo, 'branch', 'u4', 'main'); sh(repo, 'switch', '-q', 'main');
  return repo;
};
const long = [...chain, step('u3', 'u4')];
test('conflict stops the chain before that branch changes; resolve and continue finish it', async () => {
  const repo = conflictRepo(); const old = tip(repo, 'u3'); const u4 = tip(repo, 'u4');
  let run = await s.run(R(repo), long);
  assert.equal(run.status, 'conflict'); assert.equal(run.index, 1);
  assert.deepEqual(run.results[1].files, ['base.txt']);
  assert.deepEqual([tip(repo, 'u3'), tip(repo, 'u4')], [old, u4]);
  assert.equal(sh(repo, 'branch', '--show-current'), 'main'); assert.equal(sh(repo, 'status', '--porcelain'), '');
  run = await s.resolve(R(repo), run);
  assert.equal(run.status, 'resolving'); assert.equal(sh(repo, 'branch', '--show-current'), 'u3');
  await assert.rejects(s.continueRun(R(repo), run), code('STILL_CONFLICTED'));
  assert.ok((await s.markResolved(R(repo), ['base.txt'])).markers.includes('base.txt'));
  await assert.rejects(s.continueRun(R(repo), run), code('STILL_CONFLICTED'));
  write(repo, 'base.txt', 'both\n');
  assert.deepEqual((await s.markResolved(R(repo), ['base.txt'])).markers, []);
  run = await s.continueRun(R(repo), JSON.parse(JSON.stringify(run)));
  assert.equal(run.status, 'done'); assert.deepEqual(run.changed, ['u2', 'u3', 'u4']);
  assert.equal(sh(repo, 'show', 'u4:base.txt'), 'both');
  assert.equal(sh(repo, 'log', '-1', '--format=%s', 'u3'), "Merge branch 'u2' into u3");
});
test('abort puts the branch back', async () => {
  const repo = conflictRepo(); const old = tip(repo, 'u3');
  const run = await s.abort(R(repo), await s.resolve(R(repo), await s.run(R(repo), long)));
  assert.equal(run.status, 'stopped'); assert.equal(tip(repo, 'u3'), old);
  assert.equal(sh(repo, 'status', '--porcelain'), ''); assert.deepEqual(run.changed, ['u2']);
});
test('continue refuses when the merge was abandoned outside the app', async () => {
  const repo = conflictRepo();
  const run = await s.resolve(R(repo), await s.run(R(repo), long));
  sh(repo, 'merge', '--abort');
  await assert.rejects(s.continueRun(R(repo), run), code('NOT_MERGED'));
});
