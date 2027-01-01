import { test } from 'node:test';
import assert from 'node:assert/strict';
import { code, commit, makeRepo, read, readOk, sh, testApi, tip, write } from './helpers';

const board = async (repo: string) => { const t = testApi(); const ws = await t.ok('addWorkspace', { name: 'W' }); await t.ok('addRepos', { workspaceId: ws.id, paths: [repo] }); return { ...t, repoId: Object.keys(t.config.data.repos)[0] }; };
/** `work` and `main` change the same file, in as many commits as asked. */
const clash = (commits = 1) => {
  const repo = makeRepo(); sh(repo, 'switch', '-qc', 'work');
  for (let i = 0; i < commits; i++) commit(repo, `f${i}`, 'work', `Work ${i}`);
  sh(repo, 'switch', '-q', 'main'); for (let i = 0; i < commits; i++) commit(repo, `f${i}`, 'main', `Main ${i}`);
  return repo;
};
const fails = (repo: string, ...args: string[]) => assert.throws(() => sh(repo, ...args));

test('a rebase goes on through several conflicts, and can be undone', async () => {
  const repo = clash(2); sh(repo, 'switch', '-q', 'work'); const old = tip(repo, 'work'); fails(repo, 'rebase', 'main');
  const { ok, asks, refused, repoId } = await board(repo); assert.equal((await readOk(repo)).operation, 'rebase');
  assert.equal(await refused('continueOperation', { repoId }), 'STILL_CONFLICTED');
  write(repo, 'f0', 'both'); await ok('markResolved', { repoId, paths: ['f0'] }); assert.deepEqual(await ok('continueOperation', { repoId }), { status: 'conflict', files: ['f1'] });
  write(repo, 'f1', 'both'); await ok('markResolved', { repoId, paths: ['f1'] }); assert.equal((await ok('continueOperation', { repoId })).status, 'finished');
  assert.equal((await readOk(repo)).head.branch, 'work'); assert.equal(read(repo, 'f1'), 'both'); sh(repo, 'merge-base', '--is-ancestor', 'main', 'work');
  await asks('undo', { repoId }); await ok('undo', { repoId, confirmed: true }); assert.equal(tip(repo, 'work'), old);
});
test('stopping puts the branch back, after asking', async () => {
  for (const command of ['rebase', 'cherry-pick'] as const) {
    const repo = clash(); sh(repo, 'switch', '-q', 'work'); const old = tip(repo, 'work'); fails(repo, command, 'main');
    const { ok, asks, refused, repoId } = await board(repo); assert.match((await asks('abortOperation', { repoId })).title, new RegExp(command)); assert.equal((await readOk(repo)).operation, command);
    await ok('abortOperation', { repoId, confirmed: true }); const now = await readOk(repo); assert.deepEqual([now.operation, now.head.branch, tip(repo, 'work')], [null, 'work', old]);
    assert.equal(await refused('continueOperation', { repoId }), 'NOTHING');
  }
});
test('a cherry-pick and a revert can be finished, also when nothing is left of them', async () => {
  const repo = clash(); fails(repo, 'cherry-pick', 'work'); const { ok, repoId } = await board(repo);
  write(repo, 'f0', 'both'); await ok('markResolved', { repoId, paths: ['f0'] }); assert.equal((await ok('continueOperation', { repoId })).status, 'finished'); assert.equal(sh(repo, 'log', '-1', '--format=%s'), 'Work 0');
  const head = tip(repo, 'main'); fails(repo, 'revert', '--no-edit', 'HEAD~1'); write(repo, 'f0', 'both'); await ok('markResolved', { repoId, paths: ['f0'] });
  assert.equal((await ok('continueOperation', { repoId })).status, 'finished'); assert.equal(tip(repo, 'main'), head); assert.equal((await readOk(repo)).operation, null);
});
test('a merge is not stopped this way', async () => {
  const repo = clash(); fails(repo, 'merge', 'work'); const { continueOperation } = await import('../src/main/git/operations.js');
  await assert.rejects(continueOperation({ path: repo, remote: null }), code('NOTHING')); assert.equal((await readOk(repo)).operation, 'merge');
});
