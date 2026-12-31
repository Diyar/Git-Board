import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, pick, makeRepo, sh, commit, write, tempDir } from './helpers';
import * as a from '../src/main/git/actions';
const R = (repo: string, remote: string | null = 'origin') => at(repo, remote);

test('commit takes only ticked files and keeps other staged files staged', async () => {
  const repo = makeRepo();
  commit(repo, 'staged.txt', 'a');
  write(repo, 'staged.txt', 'b'); sh(repo, 'add', 'staged.txt');
  write(repo, 'base.txt', 'c\n'); write(repo, 'ملف [1].txt', 'n'); write(repo, 'left.txt', 'l');
  await a.commit(R(repo), await pick(repo, 'base.txt', 'ملف [1].txt'), 'First line\n\n#kept');
  assert.deepEqual(sh(repo, '-c', 'core.quotepath=off', 'show', '--name-only', '--format=').split('\n').sort(), ['base.txt', 'ملف [1].txt'].sort());
  assert.equal(sh(repo, 'log', '-1', '--format=%B'), 'First line\n\n#kept');
  assert.equal(sh(repo, 'diff', '--cached', '--name-only'), 'staged.txt');
  assert.match(sh(repo, 'status', '--porcelain'), /\?\? left\.txt/);
});
test('commit handles renames and both kinds of deletion', async () => {
  const repo = makeRepo();
  commit(repo, 'a b.txt', 'long content here\nand more\n'); commit(repo, 'd1', '1'); commit(repo, 'd2', '2');
  sh(repo, 'mv', 'a b.txt', 'c d.txt'); fs.unlinkSync(path.join(repo, 'd1')); sh(repo, 'rm', '-q', 'd2');
  await a.commit(R(repo), await pick(repo, 'c d.txt', 'd1', 'd2'), 'Tidy');
  assert.equal(sh(repo, 'status', '--porcelain'), '');
});
test('first commit in an empty repo', async () => {
  const repo = tempDir(); sh(repo, 'init', '-q'); write(repo, 'a', '1');
  await a.commit(R(repo), await pick(repo, 'a'), 'Start');
  assert.equal(sh(repo, 'log', '--format=%s'), 'Start');
});
test('a commit stopped by a hook leaves new files unstaged', async () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\necho no >&2\nexit 1\n', { mode: 0o755 });
  write(repo, 'n', '1');
  await assert.rejects(a.commit(R(repo), await pick(repo, 'n'), 'x'), /no/);
  assert.equal(sh(repo, 'status', '--porcelain'), '?? n');
});
test('commit needs a message and files', async () => {
  const repo = makeRepo(); write(repo, 'n', '1');
  await assert.rejects(a.commit(R(repo), await pick(repo, 'n'), '  '), code('NO_MESSAGE'));
  await assert.rejects(a.commit(R(repo), [], 'x'), code('NO_FILES'));
});
