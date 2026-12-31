import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, at, code, commit, pick, read, sh, tip, write } from './helpers';
import { lastCommit, fixLastCommit } from '../src/main/git/actions';

test('changes only the message, leaving other work uncommitted, staged or not', async () => {
  const { repo } = makeRemoteSetup(); commit(repo, 'a', '1', 'Tpyo\n\nDetails'); write(repo, 'b', 'new'); write(repo, 'a', '2'); sh(repo, 'add', 'a');
  const R = at(repo, 'origin'); const last = await lastCommit(R); assert.equal(last.message, 'Tpyo\n\nDetails');
  await fixLastCommit(R, last.oid, [], 'Typo');
  assert.equal(sh(repo, 'log', '-1', '--format=%s'), 'Typo'); assert.equal(sh(repo, 'show', 'HEAD:a'), '1'); assert.equal(sh(repo, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(sh(repo, 'status', '--porcelain'), 'M  a\n?? b');
});
test('adds forgotten files, new and edited, to the last commit', async () => {
  const { repo } = makeRemoteSetup(); commit(repo, 'a', '1', 'A'); write(repo, 'نص جديد.txt', 'n'); write(repo, 'base.txt', 'e\n'); write(repo, 'left', 'x');
  const R = at(repo, 'origin'); await fixLastCommit(R, (await lastCommit(R)).oid, await pick(repo, 'نص جديد.txt', 'base.txt'), 'A');
  assert.equal(sh(repo, '-c', 'core.quotepath=off', 'show', '--name-only', '--format=', 'HEAD').split('\n').sort().join(), ['a', 'base.txt', 'نص جديد.txt'].sort().join());
  assert.equal(sh(repo, 'status', '--porcelain'), '?? left'); assert.equal(read(repo, 'left'), 'x');
});
test('a commit that is pushed, or in another branch, or no longer the last one is left alone', async () => {
  const { repo } = makeRemoteSetup(['dev']); const R = at(repo, 'origin');
  await assert.rejects(lastCommit(R), code('PUSHED'));
  commit(repo, 'a', '1'); const { oid } = await lastCommit(R);
  sh(repo, 'branch', 'copy'); await assert.rejects(fixLastCommit(R, oid, [], 'X'), code('SHARED')); sh(repo, 'branch', '-D', 'copy');
  commit(repo, 'b', '1'); await assert.rejects(fixLastCommit(R, oid, [], 'X'), code('MOVED'));
  assert.equal(tip(repo, 'main~1'), oid);
});
