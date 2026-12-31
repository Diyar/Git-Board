import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, makeRepo, at, sh, commit, tip, code, read, write, testApi } from './helpers';
import { revert } from '../src/main/git/revert';

test('takes back an older commit with a new one, and keeps later work and uncommitted files', async () => {
  const repo = makeRepo(); const bad = commit(repo, 'bad', '1'); commit(repo, 'good', 'other work'); const before = tip(repo, 'main'); write(repo, 'mine', 'wip');
  assert.deepEqual(await revert(at(repo), bad), { status: 'reverted', branch: 'main' });
  assert.equal(tip(repo, 'main~1'), before); assert.throws(() => read(repo, 'bad')); assert.equal(read(repo, 'good'), 'other work'); assert.equal(read(repo, 'mine'), 'wip');
  await assert.rejects(revert(at(repo), bad), code('ALREADY'));
});
test('names the files when it would conflict, and changes nothing', async () => {
  const repo = makeRepo(); const one = commit(repo, 'base.txt', 'one\n'); commit(repo, 'base.txt', 'two\n'); const before = tip(repo, 'main');
  assert.deepEqual(await revert(at(repo), one), { status: 'conflict', branch: 'main', files: ['base.txt'] });
  assert.equal(tip(repo, 'main'), before); assert.equal(sh(repo, 'status', '--porcelain'), '');
});
test('takes back a whole merge', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-q', '-c', 'dev'); commit(repo, 'a', '1'); commit(repo, 'b', '1'); sh(repo, 'switch', '-q', 'main'); commit(repo, 'c', '1'); sh(repo, 'merge', '-q', '--no-edit', 'dev');
  await revert(at(repo), tip(repo, 'main'));
  assert.throws(() => read(repo, 'a')); assert.throws(() => read(repo, 'b')); assert.equal(read(repo, 'c'), '1');
});
test('refuses the first commit, a commit of another branch, and files that are in the way', async () => {
  const repo = makeRepo(); const first = tip(repo, 'main'); sh(repo, 'switch', '-q', '-c', 'dev'); const theirs = commit(repo, 'a', '1'); sh(repo, 'switch', '-q', 'main');
  await assert.rejects(revert(at(repo), first), code('IS_FIRST')); await assert.rejects(revert(at(repo), theirs), code('NOT_HERE'));
  const bad = commit(repo, 'base.txt', 'bad\n'); write(repo, 'base.txt', 'mine\n');
  await assert.rejects(revert(at(repo), bad)); assert.equal(read(repo, 'base.txt'), 'mine\n'); assert.equal(tip(repo, 'main'), bad);
});
test('asks first, explains merges, works on a pushed commit and can be undone', async () => {
  const { repo } = makeRemoteSetup(); const bad = commit(repo, 'bad', '1'); sh(repo, 'push', '-q');
  sh(repo, 'switch', '-q', '-c', 'dev', 'HEAD~1'); commit(repo, 'd', '1'); sh(repo, 'switch', '-q', 'main'); sh(repo, 'merge', '-q', '--no-edit', 'dev'); const merge = tip(repo, 'main');
  const { ok, asks, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  assert.doesNotMatch((await asks('revertCommit', { repoId, oid: bad })).message, /This is a merge/); assert.match((await asks('revertCommit', { repoId, oid: merge })).message, /This is a merge/);
  assert.equal(tip(repo, 'main'), merge);
  await ok('revertCommit', { repoId, oid: bad, confirmed: true }); assert.throws(() => read(repo, 'bad'));
  await ok('undo', { repoId, confirmed: true }); assert.equal(tip(repo, 'main'), merge); assert.equal(read(repo, 'bad'), '1');
});
