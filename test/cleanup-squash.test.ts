import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, at, sh, commit, tip, testApi } from './helpers';
import { finished } from '../src/main/git/cleanup';

/** `squashed` and `rebased` were merged that way, `open` has work of its own. main is checked out and has moved on. */
const setup = () => {
  const { repo } = makeRemoteSetup();
  for (const b of ['squashed', 'rebased', 'open']) { sh(repo, 'switch', '-q', '-c', b, 'main'); commit(repo, `${b}-1`, '1'); commit(repo, `${b}-2`, '1'); }
  sh(repo, 'switch', '-q', 'main'); sh(repo, 'merge', '-q', '--squash', 'squashed'); sh(repo, 'commit', '-q', '-m', 'Squashed'); sh(repo, 'cherry-pick', 'rebased~2..rebased');
  sh(repo, 'cherry-pick', 'open~1'); commit(repo, 'later', '1');
  return repo;
};
test('finds branches that were squashed or rebased into a kept branch, not half finished ones', async () => {
  const repo = setup(); const objects = sh(repo, 'count-objects');
  assert.deepEqual((await finished(at(repo, 'origin'), ['main'])).map((b) => [b.name, b.mergedInto, b.copiedInto]).sort(), [['rebased', null, 'main'], ['squashed', null, 'main']]);
  assert.equal(sh(repo, 'count-objects'), objects); assert.deepEqual(await finished(at(repo, 'origin'), []), []);
});
test('deletes a squashed branch, checks again itself, and undo brings it back', async () => {
  const repo = setup(); const was = tip(repo, 'squashed'); const { ok, refused, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  await ok('updateRepo', { repoId, name: 'R', remote: 'origin', protected: ['main'] });
  const r = await ok('deleteBranches', { repoId, branches: ['squashed', 'open'] }); assert.deepEqual([r.deleted, r.kept.map((k) => k.branch)], [['squashed'], ['open']]);
  await ok('undo', { repoId, confirmed: true }); assert.equal(tip(repo, 'squashed'), was);
  assert.equal(await refused('deleteBranch', { repoId, branch: 'squashed', confirmed: true }), 'UNMERGED');
});
