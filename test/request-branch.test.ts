import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, code, commit, makeRemoteSetup, read, sh, tip, write } from './helpers';
import { checkOutRequest } from '../src/main/git/request-branch';
import { requestRef } from '../src/main/hosts';

const ref = 'refs/pull/7/head';
test('a colleague’s branch is fetched, checked out and followed; later commits are pulled', async () => {
  const { repo, other } = makeRemoteSetup(); sh(other, 'switch', '-qc', 'theirs'); commit(other, 'f', '1'); sh(other, 'push', '-q', '-u', 'origin', 'theirs');
  const wanted = { number: 7, branch: 'theirs', ref: null };
  assert.deepEqual(await checkOutRequest(at(repo, 'origin'), wanted), { status: 'switched', branch: 'theirs', diverged: false }); assert.equal(read(repo, 'f'), '1');
  assert.equal(sh(repo, 'rev-parse', '--abbrev-ref', 'theirs@{upstream}'), 'origin/theirs');
  commit(other, 'f', '2'); sh(other, 'push', '-q'); sh(repo, 'switch', '-q', 'main');
  await checkOutRequest(at(repo, 'origin'), wanted); assert.equal(read(repo, 'f'), '2');
  await assert.rejects(checkOutRequest(at(repo, 'origin'), { ...wanted, branch: 'gone' }), code('NO_BRANCH'));
});
test('one from a fork becomes a branch of its own, and own commits on it are kept', async () => {
  const { repo, other } = makeRemoteSetup(); commit(other, 'f', '1'); sh(other, 'push', '-q', 'origin', `HEAD:${ref}`); const wanted = { number: 7, branch: 'fork:main', ref };
  assert.deepEqual(await checkOutRequest(at(repo, 'origin'), wanted), { status: 'switched', branch: 'pr-7', diverged: false }); assert.equal(read(repo, 'f'), '1');
  commit(other, 'f', '2'); sh(other, 'push', '-q', 'origin', `HEAD:${ref}`); assert.equal((await checkOutRequest(at(repo, 'origin'), wanted)).diverged, false); assert.equal(read(repo, 'f'), '2');
  const mine = commit(repo, 'own', '1'); commit(other, 'f', '3'); sh(other, 'push', '-q', 'origin', `HEAD:${ref}`);
  assert.equal((await checkOutRequest(at(repo, 'origin'), wanted)).diverged, true); assert.equal(tip(repo, 'pr-7'), mine);
  assert.equal(sh(repo, 'for-each-ref', 'refs/git-board'), '');
  await assert.rejects(checkOutRequest(at(repo, 'origin'), { ...wanted, ref: null }), code('FORK'));
});
test('uncommitted work in the way stops it', async () => {
  const { repo, other } = makeRemoteSetup(); commit(other, 'base.txt', 'theirs\n'); sh(other, 'push', '-q', 'origin', 'HEAD:theirs'); write(repo, 'base.txt', 'mine\n');
  await assert.rejects(checkOutRequest(at(repo, 'origin'), { number: 7, branch: 'theirs', ref: null }), code('SWITCH_BLOCKED')); assert.equal(read(repo, 'base.txt'), 'mine\n');
});
test('only GitHub and GitLab keep the commits of a fork', () => {
  assert.equal(requestRef('git@github.com:o/r.git', 7), ref); assert.equal(requestRef('https://gitlab.com/g/r', 7), 'refs/merge-requests/7/head');
  assert.equal(requestRef('https://bitbucket.org/o/r', 7), null); assert.equal(requestRef('https://github.com/o/r', '7;x' as unknown as number), null);
});
