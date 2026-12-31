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
