import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers';
import { discover } from '../src/main/discover';
const mk = (root: string, p: string) => fs.mkdirSync(path.join(root, p), { recursive: true });

test('finds repos below a folder and skips dependency folders', async () => {
  const root = tempDir();
  for (const p of ['A/one/.git', 'A/two/.git', 'B/.git', 'B/inner/.git', 'C/node_modules/dep/.git', 'a/b/c/d/e/f/.git']) mk(root, p);
  const found = (await discover(root)).map((p) => path.relative(root, p).replaceAll('\\', '/')).sort();
  assert.deepEqual(found, ['A/one', 'A/two', 'B']);
});
test('a repo folder returns itself', async () => {
  const root = tempDir(); mk(root, '.git');
  assert.deepEqual(await discover(root), [root]);
});
