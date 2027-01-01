import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRepo, read, readOk, sh, testApi, write } from './helpers';
import { restoreStashFiles, stashFileDiff, stashFileList } from '../src/main/git/stash-files';
import { stashSave } from '../src/main/git/actions';

const has = (repo: string, f: string) => fs.existsSync(path.join(repo, f));
/** A stash with an edited, a deleted, a renamed, a staged new and an unknown file. */
const setup = async () => {
  const repo = makeRepo(); commit(repo, 'gone', 'x\n'); commit(repo, 'old.txt', Array.from({ length: 20 }, (_, i) => `row ${i}\n`).join(''));
  write(repo, 'base.txt', 'edited\n'); fs.rmSync(path.join(repo, 'gone')); sh(repo, 'mv', 'old.txt', 'new.txt'); write(repo, 'staged', 's\n'); sh(repo, 'add', 'staged'); write(repo, 'dir/ö [1].txt', 'fresh\n');
  await stashSave(at(repo), 'Work'); return { repo, stash: (await readOk(repo)).stashes[0] };
};
test('lists the files of a stash, new ones too, each with its own diff', async () => {
  const { repo, stash } = await setup(); const files = await stashFileList(repo, stash.oid);
  assert.deepEqual(files.map((f) => [f.kind, f.path]).sort(), [['deleted', 'gone'], ['modified', 'base.txt'], ['new', 'dir/ö [1].txt'], ['new', 'staged'], ['renamed', 'new.txt']]);
  assert.match((await stashFileDiff(repo, stash.oid, 'base.txt')).text, /^\+edited/m); assert.doesNotMatch((await stashFileDiff(repo, stash.oid, 'base.txt')).text, /fresh|gone/);
  assert.match((await stashFileDiff(repo, stash.oid, 'dir/ö [1].txt')).text, /^\+fresh/m);
});
test('restores one file at a time, whatever happened to it, and keeps the stash', async () => {
  const { repo, stash } = await setup(); const one = (f: string) => restoreStashFiles(at(repo), stash, [f]);
  await one('base.txt'); assert.equal(read(repo, 'base.txt'), 'edited\n'); assert.ok(has(repo, 'gone') && !has(repo, 'staged') && !has(repo, 'dir'));
  await one('dir/ö [1].txt'); assert.equal(read(repo, 'dir/ö [1].txt'), 'fresh\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'Two back');
  await one('gone'); assert.ok(!has(repo, 'gone')); await one('new.txt'); assert.ok(has(repo, 'new.txt') && !has(repo, 'old.txt')); await one('staged'); assert.equal(read(repo, 'staged'), 's\n');
  assert.equal((await readOk(repo)).stashes.length, 1); await assert.rejects(one('nope'), code('NO_FILE'));
});
test('never overwrites: merges with newer commits, names a conflict, refuses over uncommitted work', async () => {
  const { repo, stash } = await setup(); write(repo, 'base.txt', 'mine\n'); await assert.rejects(restoreStashFiles(at(repo), stash, ['base.txt']), code('IN_THE_WAY')); assert.equal(read(repo, 'base.txt'), 'mine\n');
  sh(repo, 'commit', '-qam', 'Mine'); await assert.rejects(restoreStashFiles(at(repo), stash, ['base.txt']), code('STASH_CONFLICT')); assert.match(read(repo, 'base.txt'), /mine[\s\S]*edited/);
  sh(repo, 'reset', '-q', '--hard'); write(repo, 'dir/ö [1].txt', 'other\n'); await assert.rejects(restoreStashFiles(at(repo), stash, ['dir/ö [1].txt']), code('IN_THE_WAY')); assert.equal(read(repo, 'dir/ö [1].txt'), 'other\n');
  assert.equal((await readOk(repo)).stashes.length, 1);
});
test('discarding asks, keeps what was discarded, and only that is deleted later', async () => {
  const repo = makeRepo(); write(repo, 'base.txt', 'edited\n'); write(repo, 'new', '1'); write(repo, 'keep', '1'); const { ok, asks, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  const paths = ['base.txt', 'new']; assert.match((await asks('discard', { repoId, paths })).message, /kept under Stashes/); assert.equal(read(repo, 'base.txt'), 'edited\n');
  await ok('discard', { repoId, paths, confirmed: true }); assert.equal(read(repo, 'base.txt'), 'base\n'); assert.ok(!has(repo, 'new') && has(repo, 'keep'));
  await ok('stashSave', { repoId, message: 'Real work' }); write(repo, 'base.txt', 'again\n'); await ok('discard', { repoId, paths: ['base.txt'], confirmed: true });
  assert.match((await asks('dropDiscarded', { repoId })).title, /2/); assert.deepEqual(await ok('dropDiscarded', { repoId, confirmed: true }), { status: 'dropped', count: 2 });
  assert.deepEqual((await readOk(repo)).stashes.map((s) => s.message), ['On main: Real work']);
});
