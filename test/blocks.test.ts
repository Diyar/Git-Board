import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRepo, pick, read, sh, write } from './helpers';
import { commit as save, fixLastCommit, lastCommit } from '../src/main/git/actions';
import { fileDiff } from '../src/main/git/read';

const lines = (n: number, edit: Record<number, string | null> = {}, eol = '\n') => Array.from({ length: n }, (_, i) => (i + 1 in edit ? edit[i + 1] : `line ${i + 1}`)).filter((l) => l !== null).join(eol) + eol;
const blocksOf = async (repo: string, file: string) => (await fileDiff(repo, (await pick(repo, file))[0])).blocks ?? [];
const part = async (repo: string, file: string, ...wanted: number[]) => { const all = await blocksOf(repo, file); return { ...(await pick(repo, file))[0], blocks: wanted.map((i) => all[i]) }; };

test('commits only the chosen blocks and leaves the rest uncommitted', async () => {
  const repo = makeRepo(); commit(repo, 'f', lines(60)); const now = lines(60, { 5: 'A\nA2\nA3', 30: null, 55: 'C' }); write(repo, 'f', now);
  assert.equal((await blocksOf(repo, 'f')).length, 3);
  await save(at(repo), [await part(repo, 'f', 1, 2)], 'Part');
  assert.equal(sh(repo, 'show', 'HEAD:f'), lines(60, { 30: null, 55: 'C' }).trim()); assert.equal(read(repo, 'f'), now);
  assert.equal(sh(repo, 'status', '--porcelain'), 'M f'); assert.match(sh(repo, 'diff'), /\+A3/);
  await save(at(repo), await pick(repo, 'f'), 'Rest'); assert.equal(sh(repo, 'show', 'HEAD:f'), now.trim());
});
test('identical surroundings do not make a block land in the wrong place', async () => {
  const same = `${'x\nx\nx\ny\nx\nx\nx\n'.repeat(12)}`; const repo = makeRepo(); commit(repo, 'f', same);
  const l = same.split('\n'); l.splice(80, 0, 'LAST'); l.splice(3, 0, 'EXTRA', 'EXTRA', 'EXTRA', 'EXTRA', 'EXTRA', 'EXTRA', 'EXTRA'); write(repo, 'f', l.join('\n'));
  await save(at(repo), [await part(repo, 'f', 1)], 'Last only');
  const want = same.split('\n'); want.splice(80, 0, 'LAST'); assert.equal(sh(repo, 'show', 'HEAD:f'), want.join('\n').trim());
});
test('works beside whole, new, deleted and renamed-looking files, keeping other staged work staged', async () => {
  const repo = makeRepo(); commit(repo, 'f', lines(40)); commit(repo, 'gone', '1'); commit(repo, 'staged', '1');
  write(repo, 'f', lines(40, { 2: 'A', 38: 'B' })); write(repo, 'نص.txt', 'n'); fs.rmSync(path.join(repo, 'gone')); write(repo, 'staged', '2'); sh(repo, 'add', 'staged');
  await save(at(repo), [await part(repo, 'f', 0), ...await pick(repo, 'نص.txt', 'gone')], 'Mix');
  assert.equal(sh(repo, 'show', 'HEAD:f'), lines(40, { 2: 'A' }).trim()); assert.equal(sh(repo, 'ls-tree', '--name-only', '-z', 'HEAD').split('\0').includes('نص.txt'), true);
  assert.throws(() => sh(repo, 'show', 'HEAD:gone')); assert.equal(sh(repo, 'show', 'HEAD:staged'), '1'); assert.equal(sh(repo, 'diff', '--cached', '--name-only'), 'staged');
});
test('Windows line endings and a missing last newline survive, converted or not', async () => {
  for (const convert of ['true', 'false']) {
    const repo = makeRepo(); sh(repo, 'config', 'core.autocrlf', convert); write(repo, 'f', lines(40, {}, '\r\n')); sh(repo, 'add', 'f'); sh(repo, 'commit', '-qm', 'f');
    write(repo, 'f', lines(40, { 2: 'A', 40: 'end' }, '\r\n').replace(/\r\n$/, ''));
    await save(at(repo), [await part(repo, 'f', 1)], 'End');
    assert.equal(sh(repo, 'show', 'HEAD:f').replaceAll('\r', ''), lines(40, { 40: 'end' }).trim(), convert);
    assert.deepEqual(sh(repo, 'diff', '--numstat', '--ignore-cr-at-eol').split('\t').slice(0, 2), ['1', '1'], convert);
  }
});
test('a file that changed meanwhile is refused and nothing is committed; the user’s diff settings don’t matter', async () => {
  const repo = makeRepo(); sh(repo, 'config', 'diff.noprefix', 'true'); sh(repo, 'config', 'color.ui', 'always'); sh(repo, 'config', 'diff.context', '0');
  commit(repo, 'f', lines(40)); write(repo, 'f', lines(40, { 2: 'A', 38: 'B' })); const chosen = await part(repo, 'f', 0); const head = sh(repo, 'rev-parse', 'HEAD');
  write(repo, 'f', lines(40, { 2: 'other', 38: 'B' })); await assert.rejects(save(at(repo), [chosen], 'X'), code('BLOCKS_CHANGED')); assert.equal(sh(repo, 'rev-parse', 'HEAD'), head);
  await save(at(repo), [await part(repo, 'f', 0)], 'X'); assert.equal(sh(repo, 'show', 'HEAD:f'), lines(40, { 2: 'other' }).trim());
});
test('blocks can be added to the last commit; one block, new and non-UTF-8 files are only committed whole', async () => {
  const repo = makeRepo(); commit(repo, 'f', lines(40)); write(repo, 'f', lines(40, { 2: 'A', 38: 'B' })); const R = at(repo);
  await fixLastCommit(R, (await lastCommit(R)).oid, [await part(repo, 'f', 0)], 'Fixed'); assert.equal(sh(repo, 'show', 'HEAD:f'), lines(40, { 2: 'A' }).trim()); assert.equal(sh(repo, 'rev-list', '--count', 'HEAD'), '2');
  write(repo, 'new', lines(40)); assert.deepEqual([(await blocksOf(repo, 'f')).length, (await blocksOf(repo, 'new')).length], [0, 0]);
  fs.writeFileSync(path.join(repo, 'old'), Buffer.from(lines(40, { 2: 'caf\u00e9', 38: '\u00e9' }), 'latin1')); sh(repo, 'add', 'old'); sh(repo, 'commit', '-qm', 'o');
  fs.writeFileSync(path.join(repo, 'old'), Buffer.from(lines(40, { 2: '\u00e8', 38: '\u00e8' }), 'latin1')); assert.equal((await blocksOf(repo, 'old')).length, 0);
});
