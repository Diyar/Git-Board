import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo } from './helpers';
import { git, enqueue, onActivity, GitError } from '../src/main/git/run';

test('git returns stdout', async () => {
  const { stdout } = await git(makeRepo(), ['rev-parse', '--abbrev-ref', 'HEAD']);
  assert.equal(stdout.trim(), 'main');
});
test('git failure carries code and stderr', async () => {
  await assert.rejects(git(makeRepo(), ['rev-parse', '--verify', 'nope']),
    (e) => e instanceof GitError && e.exitCode === 128 && /Needed a single revision/.test(e.message));
});
test('git accepts listed exit codes', async () => {
  const r = await git(makeRepo(), ['config', '--get', 'no.such'], { okCodes: [0, 1] });
  assert.equal(r.exitCode, 1);
});
test('logged commands reach activity listeners, quiet ones do not', async () => {
  const seen: string[] = [];
  const off = onActivity((e) => seen.push(e.command));
  const repo = makeRepo();
  await git(repo, ['status'], { quiet: true });
  await git(repo, ['branch', 'x']);
  off();
  assert.deepEqual(seen, ['git branch x']);
});
test('activity hides credentials embedded in URLs', async () => {
  const seen: string[] = [];
  const off = onActivity((e) => seen.push(JSON.stringify(e)));
  await git(makeRepo(), ['config', 'x.y', 'https://me:secret@host/x']);
  off();
  assert.ok(!seen[0].includes('secret'));
});
test('enqueue runs actions for one repo one at a time, even after a failure', async () => {
  const order: number[] = [];
  const slow = enqueue('r', async () => { await new Promise((r) => setTimeout(r, 30)); order.push(1); throw new Error('x'); });
  const next = enqueue('r', async () => { order.push(2); });
  await assert.rejects(slow);
  await next;
  assert.deepEqual(order, [1, 2]);
});
