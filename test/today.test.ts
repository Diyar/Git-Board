import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TodayItem } from '../src/renderer/today-items.js';
import type { RepoState, StepForecast } from '../src/shared/types';
const now = new Date('2026-12-30T10:00:00Z');
const base = { state: 'ok', head: { branch: 'dev' }, changes: [], branches: [], stashes: [], operation: null, run: null, previews: [] };
/** Tests give only the fields that matter to them. */
const items = async (state: object, extra: { forecast?: StepForecast[][] } = {}) => (await import('../src/renderer/today-items.js')).todayItems({ ...base, ...state } as unknown as RepoState, { sequences: [{ name: 'S' }], now, ...extra });
const kinds = (list: TodayItem[]) => list.map((i) => i.kind);
const b = (name: string, x?: object) => ({ name, ahead: 0, behind: 0, gone: false, upstream: `origin/${name}`, ...x });

test('nothing to do is an empty list', async () => assert.deepEqual(await items({ branches: [b('dev')] }), []));
test('branches to pull and push are gathered, diverged ones only under pull', async () => {
  const list = await items({ branches: [b('a', { behind: 2 }), b('c', { ahead: 1 }), b('d', { ahead: 1, behind: 1 }), b('g', { behind: 3, gone: true })] });
  assert.deepEqual(list.map((i) => [i.kind, i.branches]), [['pull', ['a', 'd']], ['push', ['c']]]);
});
test('unfinished merges come first and hide the ready-to-merge line', async () => {
  const list = await items({ changes: [{ kind: 'conflict' }], run: { status: 'resolving', changed: [], steps: [{ from: 'refs/heads/a', into: 'refs/heads/b' }], index: 0 }, previews: [[{ count: 3 }]], branches: [b('a', { behind: 1 })] });
  assert.deepEqual(kinds(list), ['unfinished', 'pull']);
});
test('waiting merges mention an expected conflict', async () => {
  const list = await items({ previews: [[{ count: 3, waits: false }, { count: 0, waits: true }]] }, { forecast: [[{ files: [] }, { files: ['x', 'y'] }]] });
  assert.equal(list[0].kind, 'merge'); assert.match(list[0].text, /conflict in 2 files/); assert.equal(list[0].tone, 'stuck');
});
test('uncommitted files, merged branches to push and week-old stashes are listed', async () => {
  const list = await items({ changes: [{ kind: 'new' }, { kind: 'modified' }], run: { status: 'done', changed: ['u2'], steps: [], index: 0 }, branches: [b('u2', { ahead: 2 })],
    stashes: [{ date: '2026-12-01T00:00:00Z', message: 'old' }, { date: '2026-12-29T00:00:00Z', message: 'new' }] });
  assert.deepEqual(kinds(list), ['push', 'changes', 'stashes']); assert.match(list[1].text, /2 uncommitted files/); assert.match(list[2].text, /1 stash/);
});
test('a missing folder or another operation is reported', async () => {
  assert.deepEqual(kinds(await items({ state: 'missing' })), ['missing']); assert.deepEqual(kinds(await items({ operation: 'rebase' })), ['operation']);
});
