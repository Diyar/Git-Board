import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, testApi, sh, commit, tip, write, read, step } from './helpers';

const board = async (repo: string) => {
  const t = testApi();
  const ws = await t.ok('addWorkspace', { name: 'W' });
  await t.ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const [repoId] = Object.keys(t.config.data.repos);
  return { ...t, repoId, offered: async () => { const s = await t.ok('readRepo', { repoId }); return s.state === 'ok' ? s.undo : null; }, undo: () => t.ok('undo', { repoId, confirmed: true }) };
};
const all = (repo: string) => sh(repo, 'for-each-ref', '--format=%(refname) %(objectname) %(upstream)', 'refs/heads');

test('nothing is offered at first, and undo asks before it does anything', async () => {
  const { repo } = makeRemoteSetup(['dev']); const b = await board(repo);
  assert.equal(await b.offered(), null); assert.equal(await b.refused('undo', { repoId: b.repoId }), 'NOTHING');
  write(repo, 'a', '1'); await b.ok('commit', { repoId: b.repoId, paths: ['a'], message: 'A' });
  const made = tip(repo, 'main');
  assert.match((await b.asks('undo', { repoId: b.repoId })).message, /main/); assert.equal(tip(repo, 'main'), made);
});
test('undoing a commit brings its files back as uncommitted changes, beside other work', async () => {
  const { repo } = makeRemoteSetup(); const b = await board(repo); const before = tip(repo, 'main');
  write(repo, 'a', '1'); write(repo, 'base.txt', 'edited\n'); write(repo, 'other', 'mine');
  await b.ok('commit', { repoId: b.repoId, paths: ['a', 'base.txt'], message: 'A' });
  const { at, ...offered } = (await b.offered())!;
  assert.deepEqual(offered, { label: 'Commit', branches: ['main'], keepsFiles: true }); assert.ok(Math.abs(Date.now() - at) < 60_000);
  await b.undo();
  assert.equal(tip(repo, 'main'), before);
  assert.deepEqual([read(repo, 'a'), read(repo, 'base.txt'), read(repo, 'other')], ['1', 'edited\n', 'mine']);
  const s = await b.ok('readRepo', { repoId: b.repoId });
  assert.deepEqual(s.changes?.map((c) => c.path).sort(), ['a', 'base.txt', 'other']);
  assert.equal(await b.offered(), null);
});
test('undoing a sequence puts every branch back, checked out or not, and forgets what to push', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2', 'u3']);
  for (const n of ['dev', 'u2', 'u3']) { sh(repo, 'switch', '-q', n); commit(repo, n, n); }
  const b = await board(repo); const before = all(repo); write(repo, 'base.txt', 'wip\n');
  await b.ok('runSequence', { repoId: b.repoId, steps: [step('dev', 'u2'), step('u2', 'u3')] });
  assert.equal(read(repo, 'dev'), 'dev'); assert.deepEqual((await b.offered())?.branches.sort(), ['u2', 'u3']);
  await b.undo();
  assert.equal(all(repo), before); assert.throws(() => read(repo, 'dev')); assert.equal(read(repo, 'base.txt'), 'wip\n');
  assert.equal(b.config.data.runs[b.repoId], undefined);
});
test('undo is refused when uncommitted work is in the way, and nothing moves', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'base.txt', 'dev\n'); sh(repo, 'switch', '-q', 'main');
  const b = await board(repo);
  await b.ok('runSequence', { repoId: b.repoId, confirmed: true, steps: [step('dev', 'u2'), step('u2', 'main')] });
  write(repo, 'base.txt', 'dev\nand mine\n'); const now = all(repo);
  assert.equal(await b.refused('undo', { repoId: b.repoId, confirmed: true }), 'IN_THE_WAY');
  assert.equal(all(repo), now); assert.equal(read(repo, 'base.txt'), 'dev\nand mine\n');
});
test('a pull can be undone, several actions one after another', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  for (const n of ['main', 'dev']) { sh(other, 'switch', '-q', n); commit(other, `t-${n}`, '1'); } sh(other, 'push', '-q', '--all');
  const b = await board(repo); const start = all(repo);
  await b.ok('pullAll', { repoId: b.repoId }); const pulled = all(repo);
  write(repo, 'x', '1'); await b.ok('commit', { repoId: b.repoId, paths: ['x'], message: 'X' });
  await b.undo(); assert.equal(all(repo), pulled); assert.equal((await b.offered())?.label, 'Pull all branches');
  await b.undo(); assert.equal(all(repo), start);
});
test('it is no longer offered once the commit is pushed or the branch moved some other way', async () => {
  const { repo } = makeRemoteSetup(['dev']); const b = await board(repo);
  write(repo, 'a', '1'); await b.ok('commit', { repoId: b.repoId, paths: ['a'], message: 'A' }); assert.ok(await b.offered());
  await b.ok('push', { repoId: b.repoId, branch: 'main', confirmed: true }); assert.equal(await b.offered(), null);
  write(repo, 'b', '1'); await b.ok('commit', { repoId: b.repoId, paths: ['b'], message: 'B' }); commit(repo, 'c', '1');
  assert.equal(await b.offered(), null); assert.equal(await b.refused('undo', { repoId: b.repoId, confirmed: true }), 'NOTHING');
});
test('a deleted branch comes back with what it follows', async () => {
  const { repo } = makeRemoteSetup(['old']); const b = await board(repo); const before = all(repo);
  await b.ok('deleteBranch', { repoId: b.repoId, branch: 'old', confirmed: true }); assert.notEqual(all(repo), before);
  await b.undo(); assert.equal(all(repo), before);
});
test('undo waits until an unfinished merge is dealt with', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']);
  for (const n of ['dev', 'u2']) { sh(repo, 'switch', '-q', n); commit(repo, 'base.txt', n); }
  const b = await board(repo); await b.ok('runSequence', { repoId: b.repoId, steps: [step('dev', 'u2')] });
  assert.equal(await b.refused('undo', { repoId: b.repoId, confirmed: true }), 'UNFINISHED');
});
