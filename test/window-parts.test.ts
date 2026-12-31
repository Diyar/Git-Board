import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PullRequest, RepoState } from '../src/shared/types';

const pr = (x: Partial<PullRequest>): PullRequest => ({ number: 1, title: 'T', url: 'https://h/1', draft: false, branch: 'a', into: 'main', checks: 'none', review: 'none', ...x });
test('a pull request says the most urgent thing first', async () => {
  const { requestText } = await import('../src/renderer/today-items.js');
  const told = (x: Partial<PullRequest>) => { const { tone, text } = requestText(pr(x)); return `${tone}: ${text}`; };
  assert.equal(told({ checks: 'failing', review: 'changes', draft: true }), 'stuck: Checks are failing. Changes were asked for'); assert.equal(told({ checks: 'failing', review: 'approved' }), 'stuck: Checks are failing');
  assert.equal(told({ checks: 'passing', review: 'approved', draft: true }), 'clear: Draft'); assert.equal(told({ checks: 'running', review: 'approved' }), 'waiting: Checks are running');
  assert.equal(told({ checks: 'passing', review: 'waiting' }), 'waiting: Waiting for a review'); assert.equal(told({ checks: 'passing', review: 'approved' }), 'done: Approved and ready to merge'); assert.equal(told({}), 'clear: Open');
});
test('Today lists each pull request with its number', async () => {
  const { todayItems } = await import('../src/renderer/today-items.js');
  const state = { state: 'ok', head: { branch: 'a' }, changes: [], branches: [], stashes: [], operation: null, run: null, previews: [] } as unknown as RepoState;
  assert.deepEqual(todayItems(state, { requests: [pr({ number: 7, checks: 'failing' })] }), [{ kind: 'request', tone: 'stuck', number: 7, text: '#7 T: Checks are failing.' }]);
});
test('shortcuts: the right keys and nothing close to them', async () => {
  const { shortcutOf } = await import('../src/renderer/shortcuts.js');
  const press = (key: string, ...held: ('ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey')[]) => shortcutOf({ key, ctrlKey: held.includes('ctrlKey'), metaKey: held.includes('metaKey'), shiftKey: held.includes('shiftKey'), altKey: held.includes('altKey') });
  assert.deepEqual([press('k', 'ctrlKey'), press('K', 'metaKey'), press('F5'), press('3', 'ctrlKey'), press('F', 'ctrlKey', 'shiftKey')], [{ name: 'search' }, { name: 'search' }, { name: 'refresh' }, { name: 'workspace', number: 3 }, { name: 'fetch' }]);
  for (const p of [press('k'), press('t', 'shiftKey'), press('r', 'ctrlKey', 'altKey'), press('F5', 'ctrlKey'), press('f', 'ctrlKey'), press('0', 'ctrlKey'), press('c', 'ctrlKey'), press('v', 'ctrlKey')]) assert.equal(p, null);
});
