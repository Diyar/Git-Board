import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRepo, pick, read, sh, write } from './helpers';
import { blame } from '../src/main/git/blame';
import { findCommits } from '../src/main/git/find';
import { history } from '../src/main/git/history';
import { commitDiff, fileDiff } from '../src/main/git/read';
import { commit as save } from '../src/main/git/actions';

test('blame names the commit of each line, and lines that are not committed', async () => {
  const repo = makeRepo(); const a = commit(repo, 'نص f', 'one\ntwo\n', 'First'); const b = commit(repo, 'نص f', 'one\n2\n', 'Second'); write(repo, 'نص f', 'one\n2\n\tnew\n');
  const r = await blame(repo, 'نص f'); assert.deepEqual(r.lines, [{ oid: a, text: 'one' }, { oid: b, text: '2' }, { oid: null, text: '\tnew' }]); assert.deepEqual([r.commits[a].subject, r.commits[b].author, r.more], ['First', 'Test User', 0]);
  await assert.rejects(blame(repo, 'gone'), code('NO_FILE')); fs.writeFileSync(path.join(repo, 'bin'), Buffer.from([1, 0, 2])); sh(repo, 'add', 'bin'); sh(repo, 'commit', '-qm', 'b'); await assert.rejects(blame(repo, 'bin'), code('BINARY'));
});
test('finds commits in every branch by message, author and changed text', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-qc', 'dev'); const x = commit(repo, 'f', 'const taxRate = 1;\n', 'Add [tax]'); sh(repo, 'switch', '-q', 'main'); commit(repo, 'g', 'other');
  const ids = async (...a: [string, 'message' | 'code' | 'author']) => (await findCommits(repo, ...a)).map((c) => c.oid);
  assert.deepEqual(await ids('[TAX]', 'message'), [x]); assert.deepEqual(await ids('taxrate', 'code'), [x]); assert.deepEqual(await ids(x.slice(0, 9), 'message'), [x]); assert.equal((await ids('test user', 'author')).length, 3); assert.deepEqual(await ids('--all', 'message'), []);
  await assert.rejects(findCommits(repo, ' ', 'code'), code('NO_TEXT')); assert.deepEqual((await history(repo, 'all', { filter: { code: 'taxRate' } })).rows.map((c) => c.oid), [x]);
});
test('pictures before and after a change, also of ones that were added or are too new', async () => {
  const repo = makeRepo(); const url = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`; const [one, two] = [Buffer.from([137, 80, 0, 255]), Buffer.from([137, 80, 0, 254])];
  fs.writeFileSync(path.join(repo, 'a.png'), one); assert.deepEqual((await fileDiff(repo, (await pick(repo, 'a.png'))[0])).images, { before: undefined, after: url(one) });
  sh(repo, 'add', '.'); sh(repo, 'commit', '-qm', 'a'); fs.writeFileSync(path.join(repo, 'a.png'), two); assert.deepEqual((await fileDiff(repo, (await pick(repo, 'a.png'))[0])).images, { before: url(one), after: url(two) });
  sh(repo, 'commit', '-qam', 'b'); assert.deepEqual((await commitDiff(repo, sh(repo, 'rev-parse', 'HEAD'), 'a.png')).images, { before: url(one), after: url(two) });
  commit(repo, 'p.png', 'version https://git-lfs.github.com/spec/v1\n'); assert.equal((await commitDiff(repo, sh(repo, 'rev-parse', 'HEAD'), 'p.png')).images, undefined); commit(repo, 'f', '1'); write(repo, 'f', '2'); assert.equal((await fileDiff(repo, (await pick(repo, 'f'))[0])).images, undefined);
});
test('commits single lines of a block and leaves the others', async () => {
  for (const eol of ['\n', '\r\n']) {
    const t = (...l: string[]) => l.join(eol) + eol; const repo = makeRepo(); commit(repo, 'f', t('a', 'b', 'c', 'd')); const now = t('a', 'B', 'new 1', 'new 2', 'c'); write(repo, 'f', now);
    const [file] = await pick(repo, 'f'); const [id] = (await fileDiff(repo, file)).blocks!; // -b +B +new 1 +new 2 -d
    await save(at(repo), [{ ...file, blocks: [`${id}:2`] }], 'One line'); assert.equal(sh(repo, 'show', 'HEAD:f'), t('a', 'b', 'new 1', 'c', 'd').trim()); assert.equal(read(repo, 'f'), now);
    const [next] = await pick(repo, 'f'); const [again] = (await fileDiff(repo, next)).blocks!; await assert.rejects(save(at(repo), [{ ...next, blocks: [`${again}:99`] }], 'x'), code('BLOCKS_CHANGED')); await assert.rejects(save(at(repo), [{ ...next, blocks: [`${id}:0`] }], 'x'), code('BLOCKS_CHANGED'));
    await save(at(repo), [{ ...next, blocks: [again] }], 'Rest'); assert.equal(sh(repo, 'show', 'HEAD:f'), now.trim());
  }
});
test('only the removed or only the added half of a changed line, and lines of several blocks', async () => {
  const many = (edit: Record<number, string> = {}) => Array.from({ length: 30 }, (_, i) => edit[i] ?? `l${i}`).join('\n') + '\n'; const repo = makeRepo(); commit(repo, 'f', many()); write(repo, 'f', many({ 2: 'X', 25: 'Y' }));
  const [file] = await pick(repo, 'f'); const [one, two] = (await fileDiff(repo, file)).blocks!; await save(at(repo), [{ ...file, blocks: [`${one}:0`, `${two}:1`] }], 'Halves');
  const shown = sh(repo, 'show', 'HEAD:f').split('\n'); assert.ok(!shown.includes('l2') && !shown.includes('X') && shown.includes('l25') && shown.includes('Y')); assert.equal(shown.length, 30);
});
