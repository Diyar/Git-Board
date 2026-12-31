import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, makeRemoteSetup, sh, commit, step, write } from './helpers';
import { run } from '../src/main/git/sequence';
import { forecast } from '../src/main/git/forecast';
const chain = [step('dev', 'u2'), step('u2', 'u3'), step('u3', 'u4')];
const repoWith = (edits: [branch: string, file: string, text: string][]) => {
  const repo = makeRepo(); for (const b of ['dev', 'u2', 'u3', 'u4']) sh(repo, 'branch', b);
  for (const [b, file, text] of edits) { sh(repo, 'switch', '-q', b); commit(repo, file, text); }
  sh(repo, 'switch', '-q', 'main'); return repo;
};
const snapshot = (repo: string) => [sh(repo, 'for-each-ref'), sh(repo, 'status', '--porcelain'), sh(repo, 'count-objects', '-v')].join('\n');

test('a clean chain has no conflicts, and nothing is written to the repo', async () => {
  const repo = repoWith([['dev', 'a', '1'], ['u2', 'b', '1'], ['u3', 'c', '1']]); write(repo, 'wip', 'x'); const before = snapshot(repo);
  assert.deepEqual(await forecast(repo, chain), [{ files: [] }, { files: [] }, { files: [] }]);
  assert.equal(snapshot(repo), before);
});
test('a conflict that only appears after an earlier step is found; later steps are unknown', async () => {
  const repo = repoWith([['dev', 'base.txt', 'dev\n'], ['u2', 'b', '1'], ['u3', 'base.txt', 'u3\n']]);
  assert.deepEqual(await forecast(repo, chain), [{ files: [] }, { files: ['base.txt'] }, null]);
});
test('a conflict does not hide an unrelated later step', async () => {
  const repo = repoWith([['dev', 'base.txt', 'dev\n'], ['u2', 'base.txt', 'u2\n'], ['u3', 'c', '1']]);
  assert.deepEqual(await forecast(repo, [step('dev', 'u2'), step('u3', 'u4')]), [{ files: ['base.txt'] }, { files: [] }]);
});
test('missing branches are unknown, not an error', async () => assert.deepEqual(await forecast(makeRepo(), [step('x', 'y')]), [null]));
test('branches that are only behind are judged as they will be after the fetch step', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'u2']);
  sh(other, 'switch', '-q', 'dev'); commit(other, 'base.txt', 'theirs\n'); sh(other, 'push', '-q'); sh(repo, 'fetch', '-q');
  sh(repo, 'switch', '-q', 'u2'); commit(repo, 'base.txt', 'mine\n'); sh(repo, 'switch', '-q', 'main');
  assert.deepEqual(await forecast(repo, [step('dev', 'u2')]), [{ files: ['base.txt'] }]);
});
test('the forecast agrees with a real run', async () => {
  const repo = repoWith([['dev', 'base.txt', 'dev\n'], ['u3', 'base.txt', 'u3\n']]);
  const expected = await forecast(repo, chain); const real = await run({ path: repo, remote: null }, chain);
  assert.equal(real.index, expected.findIndex((f) => f?.files.length)); assert.deepEqual(real.results[real.index].files, expected[real.index]?.files);
});
test('a turned-off step is left out of the forecast', async () => {
  const repo = repoWith([['dev', 'base.txt', 'dev\n'], ['u2', 'b', '1'], ['u3', 'base.txt', 'u3\n']]);
  assert.deepEqual((await forecast(repo, chain))[1], { files: ['base.txt'] });
  assert.deepEqual(await forecast(repo, [{ ...chain[0], off: true }, ...chain.slice(1)]), [{ files: [] }, { files: [] }, { files: [] }]);
});
