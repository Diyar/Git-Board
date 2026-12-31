import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, makeRemoteSetup, readOk, sh, commit, write } from './helpers';
import * as r from '../src/main/git/read';

test('merge in progress and conflicted files are visible', async () => {
  const repo = makeRepo();
  sh(repo, 'switch', '-q', '-c', 'b'); commit(repo, 'base.txt', 'b\n');
  sh(repo, 'switch', '-q', 'main'); commit(repo, 'base.txt', 'm\n');
  assert.throws(() => sh(repo, 'merge', 'b'));
  const s = await readOk(repo);
  assert.equal(s.operation, 'merge');
  assert.equal(s.changes[0].kind, 'conflict');
});
test('detached HEAD', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-q', '--detach');
  const s = await readOk(repo);
  assert.deepEqual([s.head.branch, s.head.detached], [null, true]);
});
test('history pages, and shows files and diff of a commit and a merge', async () => {
  const repo = makeRepo();
  sh(repo, 'switch', '-q', '-c', 'b'); commit(repo, 'b.txt', 'bee\n', 'Add b');
  sh(repo, 'switch', '-q', 'main'); commit(repo, 'm.txt', 'm\n', 'Add m');
  sh(repo, 'merge', '-q', '--no-edit', 'b');
  const all = await r.log(repo, 'refs/heads/main');
  assert.equal(all.length, 4);
  assert.equal(all[0].parents.length, 2);
  assert.equal((await r.log(repo, 'refs/heads/main', { skip: 1, limit: 1 })).length, 1);
  const detail = await r.commitDetail(repo, all[0].oid);
  assert.deepEqual(detail.files.map((f) => f.path), ['b.txt']);
  assert.match((await r.commitDiff(repo, all[0].oid, 'b.txt')).text, /\+bee/);
  assert.equal((await r.commitDetail(repo, all.at(-1)!.oid)).files[0].path, 'base.txt');
});
test('stashes are listed with their contents', async () => {
  const repo = makeRepo();
  write(repo, 'base.txt', 'wip\n'); write(repo, 'n.txt', 'new\n');
  sh(repo, 'stash', 'push', '-q', '-u', '-m', 'My work');
  const [s] = await r.stashes(repo);
  assert.equal(s.index, 0); assert.match(s.message, /My work/);
  const { text } = await r.stashDiff(repo, s);
  assert.match(text, /\+wip/); assert.match(text, /\+new/);
});
test('reading does not take the index lock', async () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo, '.git', 'index.lock'), '');
  assert.equal((await r.readRepo(repo)).state, 'ok');
  assert.ok(fs.existsSync(path.join(repo, '.git', 'index.lock')));
});
test('history can be limited to commits another branch does not have yet', async () => {
  const { repo, other } = makeRemoteSetup();
  commit(repo, 'mine', '1', 'Mine');
  commit(other, 'x', '1', 'First new'); commit(other, 'x', '2', 'Second new'); sh(other, 'push', '-q'); sh(repo, 'fetch', '-q');
  const only = (o?: { skip: number }) => r.log(repo, 'refs/remotes/origin/main', { notIn: 'refs/heads/main', ...o });
  assert.deepEqual((await only()).map((c) => c.subject), ['Second new', 'First new']);
  assert.deepEqual((await only({ skip: 1 })).map((c) => c.subject), ['First new']);
  assert.deepEqual(await r.log(repo, 'refs/remotes/origin/main', { notIn: 'refs/heads/gone' }), []);
});
