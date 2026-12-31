import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRemoteSetup, makeRepo, sh, tempDir, testApi, write, code } from './helpers';
import { clone, folderFor, withoutLogin } from '../src/main/git/clone';

test('the folder is named after the repo, and never leads somewhere else', () => {
  for (const [a, name] of [['https://github.com/o/shop.git', 'shop'], ['git@github.com:o/shop', 'shop'], ['https://dev.azure.com/o/p/_git/My%20Repo', 'My Repo'], ['C:\\repos\\shop\\', 'shop'], ['host:shop.git', 'shop']]) assert.equal(folderFor(a), name);
  for (const a of ['', '..', 'https://h/..', 'https://h/%2e%2e', 'https://h/a%2Fb', 'https://h/a%5Cb', '/']) assert.equal(folderFor(a), null, a);
});
test('addresses are shared without a user name or password', () => {
  assert.equal(withoutLogin('https://me:secret@github.com/o/r.git'), 'https://github.com/o/r.git'); assert.equal(withoutLogin('git@github.com:o/r.git'), 'git@github.com:o/r.git');
});
test('clones into the chosen folder and puts the repo on the board', async () => {
  const { bare } = makeRemoteSetup(['dev']); sh(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main'); const folder = tempDir('code'); const { ok, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' });
  const { name } = await ok('cloneRepo', { workspaceId: ws.id, address: bare, folder });
  const [repo] = Object.values(config.data.repos);
  assert.equal(path.resolve(repo.path), path.join(folder, name)); assert.deepEqual([repo.remote, repo.protected], ['origin', ['main']]); assert.ok(fs.existsSync(path.join(repo.path, 'base.txt')));
  assert.deepEqual(await ok('workspaceAddresses', { workspaceId: ws.id }), { addresses: [bare], without: [] });
  await ok('addRepos', { workspaceId: ws.id, paths: [makeRepo()] }); assert.equal((await ok('workspaceAddresses', { workspaceId: ws.id })).without.length, 1);
});
test('a folder with something in it is left alone, and a failed clone leaves nothing behind', async () => {
  const folder = tempDir('code'); write(folder, 'shop/mine', '1');
  await assert.rejects(clone('https://example.invalid/shop.git', folder), code('EXISTS')); assert.deepEqual(fs.readdirSync(path.join(folder, 'shop')), ['mine']);
  await assert.rejects(clone(path.join(folder, 'missing.git'), folder)); assert.deepEqual(fs.readdirSync(folder), ['shop']);
  for (const a of ['', '--upload-pack=x', 'a\nb']) await assert.rejects(clone(a, folder), code('BAD_ADDRESS'));
});
