import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, at, sh, commit, testApi, step } from './helpers';
import { finished } from '../src/main/git/cleanup';

test('lists merged branches and those deleted on the remote, but not current, kept or unfinished ones', async () => {
  const { repo, other } = makeRemoteSetup(['merged', 'gone', 'lost', 'kept']);
  sh(repo, 'switch', '-q', '-c', 'working'); commit(repo, 'w', '1'); sh(repo, 'switch', '-q', 'lost'); commit(repo, 'l', '1'); sh(repo, 'switch', '-q', 'main');
  sh(other, 'push', '-q', 'origin', ':gone', ':lost'); // not fetched: the list asks the remote itself
  const refs = sh(repo, 'for-each-ref');
  const list = await finished(at(repo, 'origin'), ['main', 'kept']);
  assert.deepEqual(list.map((b) => [b.name, b.gone, b.mergedInto]).sort(), [['gone', true, 'main'], ['lost', true, null], ['merged', false, 'main']]);
  assert.equal(sh(repo, 'for-each-ref'), refs);
});
test('being pushed is not the same as being merged, and an unreachable remote is no reason to call it deleted', async () => {
  const { repo } = makeRemoteSetup(); sh(repo, 'switch', '-q', '-c', 'feature'); commit(repo, 'f', '1'); sh(repo, 'push', '-q', '-u', 'origin', 'feature'); sh(repo, 'switch', '-q', 'main');
  assert.deepEqual(await finished(at(repo, 'origin'), ['main']), []);
  sh(repo, 'remote', 'set-url', 'origin', `${repo}-nowhere`);
  assert.deepEqual(await finished(at(repo, 'origin'), ['main']), []);
});
test('deletes the chosen ones, keeps what would be lost, and refuses protected or sequence branches', async () => {
  const { repo } = makeRemoteSetup(['a', 'b', 'dev', 'u2']); sh(repo, 'remote', 'set-head', 'origin', 'main'); sh(repo, 'switch', '-q', 'b'); commit(repo, 'b', '1'); sh(repo, 'switch', '-q', 'dev');
  const { ok, refused, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const [repoId] = Object.keys(config.data.repos);
  await ok('saveSequences', { repoId, sequences: [{ name: 'S', steps: [step('dev', 'u2')] }] });
  assert.deepEqual((await ok('cleanupList', { repoId })).map((x) => x.name), ['a']);
  for (const n of ['main', 'u2']) assert.equal(await refused('deleteBranches', { repoId, branches: ['a', n] }), 'NEEDED');
  const r = await ok('deleteBranches', { repoId, branches: ['a', 'b'] });
  assert.deepEqual([r.deleted, r.kept.map((k) => k.branch)], [['a'], ['b']]);
  await ok('undo', { repoId, confirmed: true }); assert.ok(sh(repo, 'branch', '--list', 'a'));
});
