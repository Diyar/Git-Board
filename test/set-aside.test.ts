import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, at, sh, commit, pick, read, write, code, readOk, testApi } from './helpers';
import { stashSave, stashPop } from '../src/main/git/actions';
import { ignore, ignoreLine } from '../src/main/git/ignore';

const pop = async (repo: string) => stashPop(at(repo), (await readOk(repo)).stashes[0]);
const status = (repo: string) => sh(repo, 'status', '--porcelain').split('\n').map((l) => l.trim()).sort();

test('stashes only the chosen files: edited, new, deleted and in folders', async () => {
  const repo = makeRepo(); commit(repo, 'gone', '1'); commit(repo, 'stay', '1');
  write(repo, 'base.txt', 'edited\n'); write(repo, 'dir/new [1].txt', 'new'); fs.rmSync(path.join(repo, 'gone')); write(repo, 'stay', '2'); write(repo, 'other', '1');
  await stashSave(at(repo), 'Some', await pick(repo, 'base.txt', 'dir/new [1].txt', 'gone'));
  assert.deepEqual(status(repo), ['?? other', 'M stay']); assert.equal(read(repo, 'base.txt'), 'base\n'); assert.equal(read(repo, 'gone'), '1');
  await pop(repo);
  assert.equal(read(repo, 'base.txt'), 'edited\n'); assert.equal(read(repo, 'dir/new [1].txt'), 'new'); assert.ok(!fs.existsSync(path.join(repo, 'gone'))); assert.equal(read(repo, 'stay'), '2');
});
test('what is staged in the files that stay is neither saved nor lost', async () => {
  const repo = makeRepo(); commit(repo, 'stay', '1');
  write(repo, 'stay', '2'); sh(repo, 'add', 'stay'); write(repo, 'fresh', '1'); sh(repo, 'add', 'fresh'); write(repo, 'base.txt', 'edited\n'); sh(repo, 'add', 'base.txt');
  await stashSave(at(repo), '', await pick(repo, 'base.txt'));
  assert.deepEqual(status(repo), ['A  fresh', 'M  stay']); assert.deepEqual(sh(repo, 'stash', 'show', '--include-untracked', '--name-only').split('\n'), ['base.txt']);
});
test('stashes a staged new file and a rename', async () => {
  const repo = makeRepo(); write(repo, 'fresh', '1'); sh(repo, 'add', 'fresh'); sh(repo, 'mv', 'base.txt', 'moved.txt'); write(repo, 'other', '1');
  await stashSave(at(repo), '', await pick(repo, 'fresh', 'moved.txt'));
  assert.deepEqual(status(repo), ['?? other']); assert.equal(read(repo, 'base.txt'), 'base\n');
  await pop(repo); assert.equal(read(repo, 'fresh'), '1'); assert.equal(read(repo, 'moved.txt'), 'base\n'); assert.ok(!fs.existsSync(path.join(repo, 'base.txt')));
  await assert.rejects(stashSave(at(repo), '', []), code('NO_FILES'));
});
test('ignore lines match only what was meant, also with special characters', async () => {
  const repo = makeRepo(); const names = ['a[1]*.txt'.replace('*', '+'), '#x', '!y', 'logs/one.log', 'logs/deep/two.log', 'keep.txt']; for (const n of names) write(repo, n, '1');
  assert.deepEqual([ignoreLine('a', 'folder'), ignoreLine('a', 'ending'), ignoreLine('.env', 'ending'), ignoreLine('d/a.b.log', 'ending')], [null, null, null, '*.log']);
  for (const n of names.slice(0, 3)) await ignore(at(repo), n, 'file');
  await ignore(at(repo), 'logs/one.log', 'folder'); await ignore(at(repo), 'logs/one.log', 'folder');
  assert.deepEqual(status(repo), ['?? .gitignore', '?? keep.txt']); assert.equal(read(repo, '.gitignore').match(/logs/g)?.length, 1);
});
test('the .gitignore keeps its line endings and its last line, and a tracked file is refused', async () => {
  const repo = makeRepo(); write(repo, '.gitignore', 'x\r\ny'); write(repo, 'a.tmp', '1'); write(repo, 'base.txt', 'edited\n');
  const { ok, refused, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  await ok('ignoreFile', { repoId, path: 'a.tmp', what: 'ending' }); assert.equal(read(repo, '.gitignore'), 'x\r\ny\r\n*.tmp\r\n');
  assert.equal(await refused('ignoreFile', { repoId, path: 'base.txt', what: 'file' }), 'TRACKED');
  await ok('stashSave', { repoId, paths: ['base.txt'] }); assert.equal(read(repo, 'base.txt'), 'base\n'); assert.ok(read(repo, '.gitignore').includes('*.tmp'));
});
