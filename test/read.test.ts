import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, makeRemoteSetup, readOk, tempDir, sh, commit, write } from './helpers';
import * as r from '../src/main/git/read';

test('missing folder is reported, not thrown', async () => {
  assert.equal((await r.readRepo(path.join(tempDir(), 'gone'))).state, 'missing');
});
test('plain folder is reported as not a repo', async () => {
  assert.equal((await r.readRepo(tempDir())).state, 'not-a-repo');
});
test('repo with no commits and no remote', async () => {
  const repo = tempDir(); sh(repo, 'init', '-q');
  write(repo, 'a.txt', 'x');
  const s = await readOk(repo);
  assert.equal(s.state, 'ok');
  assert.deepEqual([s.head.branch, s.head.unborn, s.branches.length, s.remotes.length], ['main', true, 0, 0]);
  assert.equal(s.changes[0].path, 'a.txt');
  assert.match((await r.fileDiff(repo, s.changes[0])).text, /\+x/);
  assert.deepEqual(await r.log(repo, 'refs/heads/main'), []);
});
test('branches show ahead, behind, current and upstream', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  commit(repo, 'mine.txt', '1');
  commit(other, 'theirs.txt', '1'); commit(other, 'theirs.txt', '2');
  sh(other, 'push', '-q'); sh(repo, 'fetch', '-q');
  const s = await readOk(repo);
  const main = s.branches.find((b) => b.name === 'main') ?? assert.fail('no main');
  assert.deepEqual([main.current, main.ahead, main.behind, main.upstream], [true, 1, 2, 'origin/main']);
  assert.equal(s.branches.find((b) => b.name === 'dev')?.current, false);
  assert.ok(s.remoteBranches.some((b) => b.name === 'origin/dev'));
});
test('a branch whose remote copy was deleted is marked gone', async () => {
  const { repo } = makeRemoteSetup(['dev']);
  sh(repo, 'push', '-q', 'origin', ':dev');
  assert.equal((await readOk(repo)).branches.find((b) => b.name === 'dev')?.gone, true);
});
test('remote with another name and slashes in branch names', async () => {
  const { repo } = makeRemoteSetup(['feat/a/b'], 'company');
  sh(repo, 'remote', 'set-head', 'company', 'main');
  const s = await readOk(repo);
  assert.deepEqual(s.remotes, ['company']);
  assert.equal(s.defaultBranches.company, 'main');
  assert.ok(s.remoteBranches.some((b) => b.name === 'company/feat/a/b' && b.short === 'feat/a/b'));
  assert.ok(!s.remoteBranches.some((b) => /HEAD/.test(b.name)));
});
test('changes cover modified, new, deleted, renamed, spaces and Arabic names', async () => {
  const repo = makeRepo();
  commit(repo, 'old name.txt', 'some long enough content\nline\nline\n'); commit(repo, 'del.txt', 'd');
  write(repo, 'base.txt', 'changed\n');
  fs.unlinkSync(path.join(repo, 'del.txt'));
  sh(repo, 'mv', 'old name.txt', 'new name.txt');
  write(repo, 'ملف جديد.txt', 'سلام');
  const { changes } = await readOk(repo);
  const by = Object.fromEntries(changes.map((c) => [c.path, c]));
  assert.equal(by['base.txt'].kind, 'modified');
  assert.equal(by['del.txt'].kind, 'deleted');
  assert.deepEqual([by['new name.txt'].kind, by['new name.txt'].from], ['renamed', 'old name.txt']);
  assert.equal(by['ملف جديد.txt'].kind, 'new');
  assert.match((await r.fileDiff(repo, by['ملف جديد.txt'])).text, /سلام/);
  assert.match((await r.fileDiff(repo, by['base.txt'])).text, /\+changed/);
});
