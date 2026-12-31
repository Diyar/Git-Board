import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, makeRepo, at, sh, commit, tip, code, testApi } from './helpers';
import { createTag, deleteTag, pushTag, readTags, tagsOnRemote } from '../src/main/git/tags';
import { history } from '../src/main/git/history';

test('makes plain tags and tags with a message, and lists both with the commit they are on', async () => {
  const repo = makeRepo(); const first = tip(repo, 'main'); const second = commit(repo, 'a', '1');
  await createTag(at(repo), 'v1', first); await createTag(at(repo), 'v2', 'refs/heads/main', 'Second release\n\nMore');
  assert.deepEqual((await readTags(repo)).map((t) => [t.name, t.oid, t.subject, t.hasMessage]).sort(), [['v1', first, 'Base', false], ['v2', second, 'Second release', true]]);
  const { rows } = await history(repo, 'local');
  assert.deepEqual(rows.map((r) => r.tags), [['v2'], ['v1']]);
});
test('refuses bad names, taken names and commits that do not exist', async () => {
  const repo = at(makeRepo()); await createTag(repo, 'v1', 'refs/heads/main');
  for (const n of ['', ' ', '-d', 'a b', 'a..b', 'a:b']) await assert.rejects(createTag(repo, n, 'refs/heads/main'), code('BAD_NAME'));
  await assert.rejects(createTag(repo, 'v1', 'refs/heads/main'), code('EXISTS'));
  await assert.rejects(createTag(repo, 'v2', 'refs/heads/nope'), code('NO_COMMIT'));
});
test('works when git is set to sign every tag, as long as the tag has no message', async () => {
  const repo = makeRepo(); sh(repo, 'config', 'tag.gpgSign', 'true');
  await createTag(at(repo), 'v1', 'refs/heads/main'); assert.equal(tip(repo, 'v1'), tip(repo, 'main'));
});
test('pushes a tag only when its commit is on the remote, and never replaces one there', async () => {
  const { repo, bare, other } = makeRemoteSetup(); const r = at(repo, 'origin'); commit(repo, 'a', '1');
  await createTag(r, 'v1', 'refs/heads/main'); await assert.rejects(pushTag(r, 'v1'), code('NOT_PUSHED'));
  assert.deepEqual(await tagsOnRemote(r), []);
  sh(repo, 'push', '-q'); await pushTag(r, 'v1');
  assert.equal(tip(bare, 'v1'), tip(repo, 'main')); assert.deepEqual(await tagsOnRemote(r), ['v1']);
  sh(other, 'tag', 'v2', 'HEAD'); sh(other, 'push', '-q', 'origin', 'v2'); const theirs = tip(bare, 'v2');
  await createTag(r, 'v2', 'refs/heads/main'); await assert.rejects(pushTag(r, 'v2'), code('TAG_DIFFERS')); assert.equal(tip(bare, 'v2'), theirs);
  assert.equal(await tagsOnRemote(at(repo, 'nowhere')), null);
});
test('deleting a tag asks first and leaves the remote alone', async () => {
  const { repo, bare } = makeRemoteSetup(); const { ok, asks, refused, config } = testApi();
  const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  await ok('createTag', { repoId, name: 'v1', from: tip(repo, 'main') }); await ok('pushTag', { repoId, tag: 'v1' });
  await asks('deleteTag', { repoId, tag: 'v1' }); assert.equal((await ok('tags', { repoId })).length, 1);
  await ok('deleteTag', { repoId, tag: 'v1', confirmed: true });
  assert.deepEqual(await ok('tags', { repoId }), []); assert.ok(tip(bare, 'v1'));
  assert.equal(await refused('createTag', { repoId, name: 'v2', from: '--all' }), 'BAD_ID');
  await assert.rejects(deleteTag(at(repo), 'v1'), code('NO_TAG'));
});
