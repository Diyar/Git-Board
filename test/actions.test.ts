import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, code, makeRepo, makeRemoteSetup, sh, commit, write, read, tip } from './helpers';
import * as a from '../src/main/git/actions';
import { stashes } from '../src/main/git/read';
const R = (repo: string, remote: string | null = 'origin') => at(repo, remote);

test('pull fast-forwards a branch that is not checked out', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  sh(other, 'switch', '-q', 'dev'); const c = commit(other, 'x', '1'); sh(other, 'push', '-q');
  write(repo, 'base.txt', 'dirty\n');
  assert.equal((await a.pull(R(repo), 'dev')).status, 'updated');
  assert.equal(tip(repo, 'dev'), c);
  assert.equal(read(repo, 'base.txt'), 'dirty\n');
});
test('pull updates the files of the checked out branch', async () => {
  const { repo, other } = makeRemoteSetup();
  commit(other, 'x', '1'); sh(other, 'push', '-q');
  await a.pull(R(repo), 'main');
  assert.equal(read(repo, 'x'), '1');
});
test('pull reports diverged and changes nothing', async () => {
  const { repo, other } = makeRemoteSetup();
  commit(other, 'x', '1'); sh(other, 'push', '-q'); const mine = commit(repo, 'y', '1');
  assert.equal((await a.pull(R(repo), 'main')).status, 'diverged');
  assert.equal(tip(repo, 'main'), mine);
});
test('pull without a remote copy explains itself', async () => {
  await assert.rejects(a.pull(R(makeRepo(), null), 'main'), code('NO_UPSTREAM'));
});
test('first push sets the upstream, using a remote of any name', async () => {
  const { repo, bare } = makeRemoteSetup([], 'company');
  sh(repo, 'branch', 'new');
  await a.push(R(repo, 'company'), 'new');
  assert.equal(tip(bare, 'new'), tip(repo, 'new'));
  assert.equal(sh(repo, 'rev-parse', '--abbrev-ref', 'new@{u}'), 'company/new');
});
test('push never writes to a differently named upstream', async () => {
  const { repo, bare } = makeRemoteSetup();
  const before = tip(bare, 'main');
  sh(repo, 'switch', '-q', '-c', 'feature', '--track', 'origin/main'); commit(repo, 'f', '1');
  await a.push(R(repo), 'feature');
  assert.equal(tip(bare, 'main'), before);
  assert.equal(tip(bare, 'feature'), tip(repo, 'feature'));
});
test('rejected push asks to pull first', async () => {
  const { repo, other } = makeRemoteSetup();
  commit(other, 'x', '1'); sh(other, 'push', '-q'); commit(repo, 'y', '1');
  await assert.rejects(a.push(R(repo), 'main'), code('PUSH_REJECTED'));
});
test('switch blocked by changes keeps them, and can stash first', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-q', '-c', 'b'); commit(repo, 'base.txt', 'b\n');
  write(repo, 'base.txt', 'wip\n');
  await assert.rejects(a.switchTo(R(repo), 'main'), code('SWITCH_BLOCKED'));
  assert.equal(read(repo, 'base.txt'), 'wip\n');
  await a.switchTo(R(repo), 'main', { stashFirst: true });
  assert.equal(sh(repo, 'branch', '--show-current'), 'main');
  assert.equal((await stashes(repo)).length, 1);
});
