import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, code, makeRepo, makeRemoteSetup, sh, commit, tip } from './helpers';
import * as a from '../src/main/git/actions';
const R = (repo: string, remote: string | null = 'origin') => at(repo, remote);

test('switching to a remote branch creates a tracking local branch', async () => {
  const { repo, other } = makeRemoteSetup();
  sh(other, 'switch', '-q', '-c', 'theirs'); commit(other, 'x', '1'); sh(other, 'push', '-q', '-u', 'origin', 'theirs');
  sh(repo, 'fetch', '-q');
  await a.switchToRemote(R(repo), 'origin/theirs');
  assert.equal(sh(repo, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/theirs');
});
test('create branch from another branch, untracked; bad and taken names refused', async () => {
  const { repo } = makeRemoteSetup(['dev']);
  await a.createBranch(R(repo), 'x/new', 'refs/remotes/origin/dev', { switchTo: true });
  assert.equal(sh(repo, 'branch', '--show-current'), 'x/new');
  assert.throws(() => sh(repo, 'rev-parse', 'x/new@{u}'));
  for (const bad of ['bad name', '-x', 'a..b', '', '@{-1}', 'x.lock'])
    await assert.rejects(a.createBranch(R(repo), bad, 'refs/heads/dev'), code('BAD_NAME'), bad);
  await assert.rejects(a.createBranch(R(repo), 'dev', 'refs/heads/main'), code('EXISTS'));
});
test('unknown branches and option-like names never reach git', async () => {
  const repo = makeRepo();
  for (const n of ['nope', '--help', '-D']) await assert.rejects(a.switchTo(R(repo), n), code('NO_BRANCH'));
});
test('delete refuses the current branch and work found nowhere else, even if pushed', async () => {
  const { repo } = makeRemoteSetup();
  sh(repo, 'switch', '-q', '-c', 'solo'); commit(repo, 's', '1'); sh(repo, 'push', '-q', '-u', 'origin', 'solo');
  await assert.rejects(a.deleteBranch(R(repo), 'solo'), code('CURRENT'));
  sh(repo, 'switch', '-q', 'main');
  await assert.rejects(a.deleteBranch(R(repo), 'solo'), code('UNMERGED'));
  sh(repo, 'merge', '-q', '--no-ff', '--no-edit', 'solo');
  await a.deleteBranch(R(repo), 'solo');
  assert.throws(() => tip(repo, 'refs/heads/solo'));
});
test('delete takes the copy on the remote along only when asked', async () => {
  const { repo, bare } = makeRemoteSetup(['one', 'two']);
  await a.deleteBranch(R(repo), 'one');
  assert.ok(tip(bare, 'refs/heads/one'));
  assert.equal((await a.deleteBranch(R(repo), 'two', { onRemote: true })).onRemote, true);
  for (const [where, ref] of [[bare, 'refs/heads/two'], [repo, 'refs/heads/two'], [repo, 'refs/remotes/origin/two']]) assert.throws(() => tip(where, ref));
});
test('delete on the remote is refused when work would be lost there, and then the local branch stays too', async () => {
  const { repo, bare, other } = makeRemoteSetup(['dev']); const both = () => [tip(repo, 'refs/heads/dev'), tip(bare, 'refs/heads/dev')];
  sh(other, 'switch', '-q', 'dev'); commit(other, 'theirs', '1'); sh(other, 'push', '-q');
  const before = both();
  await assert.rejects(a.deleteBranch(R(repo), 'dev', { onRemote: true }), code('REMOTE_MOVED')); // not fetched yet
  sh(repo, 'fetch', '-q');
  await assert.rejects(a.deleteBranch(R(repo), 'dev', { onRemote: true }), code('UNMERGED'));
  assert.deepEqual(both(), before);
});
test('a branch that follows another name never deletes that one on the remote', async () => {
  const { repo, bare } = makeRemoteSetup(['shared']);
  sh(repo, 'branch', '--track', 'mine', 'origin/shared');
  await assert.rejects(a.deleteBranch(R(repo), 'mine', { onRemote: true }), code('NO_UPSTREAM'));
  assert.ok(tip(bare, 'refs/heads/shared')); assert.ok(tip(repo, 'refs/heads/mine'));
});
