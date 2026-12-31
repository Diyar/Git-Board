import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, chainRepo, sh, commit, code } from './helpers';
import { compare, compareDiff } from '../src/main/git/compare';
const ref = (n: string) => `refs/heads/${n}`;

test('shows the commits and files one branch has and the other lacks', async () => {
  const repo = chainRepo(); const loose = () => sh(repo, 'count-objects');
  const before = loose();
  const r = await compare(repo, ref('dev'), ref('u2'));
  assert.deepEqual([r.commits.map((c) => c.subject), r.count, r.missing, r.files, r.conflicts], [['Work on dev'], 1, 1, [{ kind: 'new', path: 'dev.txt', from: undefined }], []]);
  assert.match((await compareDiff(repo, ref('dev'), ref('u2'), 'dev.txt')).text, /\+dev/);
  assert.equal(loose(), before);
});
test('a change the other branch already has under another commit is not listed as a file', async () => {
  const repo = chainRepo(); sh(repo, 'switch', '-q', 'u2'); sh(repo, 'cherry-pick', 'dev'); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'more', '1', 'More');
  const r = await compare(repo, ref('dev'), ref('u2'));
  assert.equal(r.count, 2); assert.deepEqual(r.files.map((f) => f.path), ['more']);
});
test('files that would conflict are named, and equal branches have nothing', async () => {
  const repo = makeRepo(); sh(repo, 'branch', 'b'); commit(repo, 'base.txt', 'm\n'); sh(repo, 'switch', '-q', 'b'); commit(repo, 'base.txt', 'b\n');
  assert.deepEqual((await compare(repo, ref('b'), ref('main'))).conflicts, ['base.txt']);
  const same = await compare(repo, ref('b'), ref('b')); assert.deepEqual([same.count, same.missing, same.files], [0, 0, []]);
});
test('branches without shared history and missing branches are handled', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-q', '--orphan', 'alone'); fs.writeFileSync(path.join(repo, 'z'), '1'); sh(repo, 'add', 'z'); sh(repo, 'commit', '-qm', 'Z');
  assert.deepEqual((await compare(repo, ref('alone'), ref('main'))).files.map((f) => f.path).sort(), ['base.txt', 'z']);
  await assert.rejects(compare(repo, ref('nope'), ref('main')), code('NO_BRANCH'));
});
