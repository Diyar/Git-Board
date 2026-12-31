import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, at, sh, commit, tip, code, readOk, step, testApi } from './helpers';
import { createBranch, fetch, pull, pullAll, renameBranch } from '../src/main/git/actions';

const remoteNames = async (repo: string) => (await readOk(repo)).remoteBranches.map((b) => b.short).sort();
test('fetching forgets branches that were deleted on the remote, and keeps the local ones', async () => {
  const { repo, other } = makeRemoteSetup(['old', 'older']); sh(other, 'push', '-q', 'origin', ':old'); await fetch(at(repo, 'origin'));
  assert.deepEqual(await remoteNames(repo), ['main', 'older']); const old = (await readOk(repo)).branches.find((b) => b.name === 'old'); assert.equal(old?.gone, true);
  sh(other, 'push', '-q', 'origin', ':older'); await pullAll(at(repo, 'origin')); assert.deepEqual(await remoteNames(repo), ['main']);
});
test('pulling a branch that was just deleted on the remote says so', async () => {
  const { repo, other } = makeRemoteSetup(['old']); sh(other, 'push', '-q', 'origin', ':old');
  await assert.rejects(pull(at(repo, 'origin'), 'old'), code('NO_UPSTREAM')); assert.ok(tip(repo, 'old'));
});
test('a branch can start from any commit', async () => {
  const { repo } = makeRemoteSetup(); const first = tip(repo, 'main'); commit(repo, 'a', '1');
  await createBranch(at(repo), 'from-first', first); assert.equal(tip(repo, 'from-first'), first);
  await assert.rejects(createBranch(at(repo), 'x', '0'.repeat(40)), code('NO_BRANCH'));
});
test('renaming keeps commits and what the branch follows, and refuses bad or taken names', async () => {
  const { repo, bare } = makeRemoteSetup(['a', 'b']); const r = at(repo, 'origin'); sh(repo, 'switch', '-q', 'a');
  await renameBranch(r, 'a', 'feature/a'); const s = await readOk(repo);
  assert.equal(s.head.branch, 'feature/a'); assert.equal(s.branches.find((b) => b.name === 'feature/a')?.upstream, 'origin/a'); assert.ok(tip(bare, 'a'));
  await assert.rejects(renameBranch(r, 'b', 'main'), code('EXISTS')); await assert.rejects(renameBranch(r, 'b', 'a b'), code('BAD_NAME')); await assert.rejects(renameBranch(r, 'nope', 'c'), code('NO_BRANCH'));
});
test('saved sequences, protected branches and what waits to be pushed follow the new name', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'a', '1');
  const { ok, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  await ok('updateRepo', { repoId, name: 'R', remote: 'origin', protected: ['dev'] }); await ok('saveSequences', { repoId, sequences: [{ name: 'S', steps: [step('dev', 'u2')] }] }); await ok('runSequence', { repoId, steps: [step('dev', 'u2')] });
  await ok('renameBranch', { repoId, branch: 'dev', name: 'develop' }); await ok('renameBranch', { repoId, branch: 'u2', name: 'user' });
  const saved = config.repo(repoId); assert.deepEqual([saved.protected, saved.sequences[0].steps, config.data.runs[repoId].changed], [['develop'], [step('develop', 'user')], ['user']]);
});
