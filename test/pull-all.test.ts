import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, code, makeRepo, makeRemoteSetup, sh, commit, write, read, tip, tempDir } from './helpers';
import { pullAll } from '../src/main/git/actions';

/** Adds a commit to each branch as a colleague and pushes. Nothing is fetched yet. */
const theirs = (other: string, ...branches: string[]) => {
  for (const b of branches) { sh(other, 'switch', '-q', b); commit(other, `t-${b}`, '1', `Theirs ${b}`); }
  sh(other, 'push', '-q', '--all');
};

test('fetches, then updates every branch that is only behind, and leaves uncommitted work alone', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'same']);
  theirs(other, 'main', 'dev'); write(repo, 'base.txt', 'wip\n');
  const r = await pullAll(at(repo, 'origin'));
  assert.deepEqual(r.updated.map((u) => [u.branch, u.count]).sort(), [['dev', 1], ['main', 1]]);
  assert.deepEqual([r.diverged, r.blocked], [[], []]);
  for (const b of ['main', 'dev']) assert.equal(tip(repo, b), tip(other, b));
  assert.equal(read(repo, 't-main'), '1');
  assert.equal(read(repo, 'base.txt'), 'wip\n');
  assert.equal(sh(repo, 'branch', '--show-current'), 'main');
});
test('skips branches with commits on both sides, and only-ahead ones, without changing them', async () => {
  const { repo, other } = makeRemoteSetup(['dev', 'ahead']);
  theirs(other, 'main', 'dev');
  for (const b of ['dev', 'ahead']) { sh(repo, 'switch', '-q', b); commit(repo, `m-${b}`, '1'); }
  const before = [tip(repo, 'dev'), tip(repo, 'ahead')];
  const r = await pullAll(at(repo, 'origin'));
  assert.deepEqual([r.updated.map((u) => u.branch), r.diverged, r.blocked], [['main'], ['dev'], []]);
  assert.deepEqual([tip(repo, 'dev'), tip(repo, 'ahead')], before);
});
test('a branch git refuses to update is reported and the others still are', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  theirs(other, 'main', 'dev'); write(repo, 't-main', 'my own file');
  const before = tip(repo, 'main');
  const r = await pullAll(at(repo, 'origin'));
  assert.deepEqual([r.updated.map((u) => u.branch), r.blocked.map((b) => b.branch)], [['dev'], ['main']]);
  assert.match(r.blocked[0].message, /t-main/);
  assert.equal(tip(repo, 'main'), before); assert.equal(read(repo, 't-main'), 'my own file');
});
test('ignores branches that follow a local branch or whose remote copy is gone', async () => {
  const { repo, other } = makeRemoteSetup(['old']);
  sh(repo, 'branch', '-q', '--track', 'follows', 'main'); const before = tip(repo, 'follows');
  theirs(other, 'main'); sh(other, 'push', '-q', 'origin', ':old'); sh(repo, 'fetch', '-q', '--prune');
  const r = await pullAll(at(repo, 'origin'));
  assert.deepEqual([r.updated.map((u) => u.branch), r.diverged, r.blocked], [['main'], [], []]);
  assert.equal(tip(repo, 'follows'), before);
});
test('fetches every remote its branches follow, not only the chosen one', async () => {
  const { repo } = makeRemoteSetup();
  const second = tempDir('second'); sh(second, 'init', '-q', '--bare');
  sh(repo, 'remote', 'add', 'second', second); sh(repo, 'branch', 'b'); sh(repo, 'push', '-q', '-u', 'second', 'b');
  const mate = tempDir('mate'); sh(mate, 'clone', '-q', '-b', 'b', second, '.'); const c = commit(mate, 'x', '1'); sh(mate, 'push', '-q');
  assert.deepEqual((await pullAll(at(repo, 'origin'))).updated.map((u) => u.branch), ['b']);
  assert.equal(tip(repo, 'b'), c);
});
test('says so when no branch is on a remote', async () => {
  await assert.rejects(pullAll(at(makeRepo(), null)), code('NO_UPSTREAM'));
});
