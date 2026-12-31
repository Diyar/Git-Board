import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at as R, code, makeRepo, makeRemoteSetup, sh, commit, write, read, tip } from './helpers';
import type { Places } from '../src/shared/types';
import { places, bring } from '../src/main/git/places';
import { log } from '../src/main/git/read';
const status = (p: Places) => Object.fromEntries(p.local.map((b) => [b.name, b.status]));
const setup = () => { const repo = makeRepo(); for (const b of ['prod', 'u2']) sh(repo, 'branch', b); sh(repo, 'switch', '-q', '-c', 'dev'); const fix = commit(repo, 'fix.txt', 'fixed\n', 'Fix it\n\nBecause.'); return { repo, fix }; };

test('says which branches have a commit, including as a copy', async () => {
  const { repo, fix } = setup(); sh(repo, 'switch', '-q', 'u2'); commit(repo, 'x', '1'); sh(repo, 'cherry-pick', fix);
  assert.deepEqual(status(await places(R(repo), fix)), { dev: 'has', u2: 'copy', main: 'missing', prod: 'missing' });
});
test('knows when only the remote copy of a branch has it, and lists remote-only branches', async () => {
  const { repo, other } = makeRemoteSetup(['dev']); sh(other, 'switch', '-q', 'dev'); const fix = commit(other, 'f', '1'); sh(other, 'push', '-q'); sh(other, 'push', '-q', 'origin', 'dev:release'); sh(repo, 'fetch', '-q');
  const p = await places(R(repo, 'origin'), fix);
  assert.deepEqual(status(p), { dev: 'remote', main: 'missing' }); assert.deepEqual(p.remoteOnly, ['origin/release']);
});
test('brings a commit to a branch in the background, keeping author and message', async () => {
  const { repo, fix } = setup();
  process.env.GIT_COMMITTER_DATE = '2020-01-02T03:04:05Z'; // made in the same second, the copy would be the very same commit
  try { sh(repo, 'commit', '-q', '--amend', '--no-edit', '--author=Other Person <o@example.invalid>', '--date=2020-01-02T03:04:05Z'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  const c = tip(repo, 'HEAD');
  write(repo, 'base.txt', 'wip\n'); const old = tip(repo, 'prod'); const r = await bring(R(repo), c, 'prod');
  assert.equal(r.status, 'brought'); assert.equal(sh(repo, 'show', 'prod:fix.txt'), 'fixed'); assert.equal(sh(repo, 'log', '-1', '--format=%P', 'prod'), old);
  assert.equal(sh(repo, 'log', '-1', '--format=%an|%ae|%aI|%B', 'prod'), 'Other Person|o@example.invalid|2020-01-02T03:04:05Z|Fix it\n\nBecause.');
  assert.equal(sh(repo, 'log', '-1', '--format=%cn', 'prod'), 'Test User'); assert.equal(read(repo, 'base.txt'), 'wip\n'); assert.notEqual(fix, c);
  assert.equal(status(await places(R(repo), c)).prod, 'copy');
});
test('brings a commit to the checked out branch, updating its files', async () => {
  const { repo, fix } = setup(); sh(repo, 'switch', '-q', 'prod'); await bring(R(repo), fix, 'prod');
  assert.equal(read(repo, 'fix.txt'), 'fixed\n'); assert.equal(sh(repo, 'status', '--porcelain'), '');
});
test('a conflict changes nothing and names the files, checked out or not', async () => {
  const { repo } = setup(); const c = commit(repo, 'base.txt', 'dev\n'); sh(repo, 'switch', '-q', 'prod'); commit(repo, 'base.txt', 'prod\n'); const old = tip(repo, 'prod');
  for (const where of ['prod', 'main']) { sh(repo, 'switch', '-q', where); const r = await bring(R(repo), c, 'prod'); assert.deepEqual(r, { status: 'conflict', branch: 'prod', files: ['base.txt'] }); assert.equal(tip(repo, 'prod'), old); assert.equal(sh(repo, 'status', '--porcelain'), ''); }
});
test('merges, commits already there and unknown branches are refused', async () => {
  const { repo, fix } = setup(); sh(repo, 'switch', '-q', 'u2'); commit(repo, 'y', '1'); sh(repo, 'merge', '-q', '--no-edit', 'dev');
  await assert.rejects(bring(R(repo), tip(repo, 'u2'), 'prod'), code('IS_MERGE')); await assert.rejects(bring(R(repo), fix, 'u2'), code('ALREADY')); await assert.rejects(bring(R(repo), fix, 'nope'), code('NO_BRANCH'));
  await bring(R(repo), fix, 'prod'); await assert.rejects(bring(R(repo), fix, 'prod'), code('ALREADY'));
});
test('history can be searched by words or commit id, in one branch or all', async () => {
  const { repo, fix } = setup(); const find = async (ref: string, search: string) => (await log(repo, ref, { search })).map((c) => c.subject);
  assert.deepEqual(await find('refs/heads/main', 'fix it'), []); assert.deepEqual(await find('all', 'FIX it'), ['Fix it']); assert.deepEqual(await find('all', fix.slice(0, 8)), ['Fix it']);
  assert.deepEqual(await find('all', '--output=x'), []); assert.deepEqual(await find('all', 'Fix.*'), []);
});
