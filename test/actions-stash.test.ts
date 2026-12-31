import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, pick, makeRepo, write, read } from './helpers';
import * as a from '../src/main/git/actions';
import { stashes } from '../src/main/git/read';
const R = (repo: string, remote: string | null = 'origin') => at(repo, remote);

test('stash save, apply, pop and drop; a changed list is refused', async () => {
  const repo = makeRepo(); write(repo, 'n', '1');
  await a.stashSave(R(repo), 'One');
  let [s] = await stashes(repo);
  await a.stashApply(R(repo), s); assert.equal(read(repo, 'n'), '1');
  fs.unlinkSync(path.join(repo, 'n'));
  await a.stashPop(R(repo), s); assert.equal((await stashes(repo)).length, 0);
  await a.stashSave(R(repo), 'Two'); [s] = await stashes(repo);
  write(repo, 'm', '1'); await a.stashSave(R(repo), 'Three');
  await assert.rejects(a.stashDrop(R(repo), s), code('STASH_MOVED'));
  await a.stashDrop(R(repo), (await stashes(repo))[0]);
  assert.match((await stashes(repo))[0].message, /Two/);
});
test('stash with nothing to save says so', async () => {
  await assert.rejects(a.stashSave(R(makeRepo()), 'x'), code('NOTHING'));
});
test('a busy index lock is reported and left alone', async () => {
  const repo = makeRepo(); write(repo, 'n', '1'); const files = await pick(repo, 'n');
  const lock = path.join(repo, '.git/index.lock'); fs.writeFileSync(lock, '');
  await assert.rejects(a.commit(R(repo), files, 'x'), code('LOCKED'));
  assert.ok(fs.existsSync(lock));
});
