import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RepoState } from '../src/shared/types';
const report = () => import('../src/renderer/work-report.js');
const news = () => import('../src/renderer/news.js');
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
const item = (subject: string, date: string) => ({ oid: subject, subject, date });

test('my work is grouped by local day, newest day first, in the order it was done', async () => {
  const { byDay, asText, daysAgo } = await report(); const now = new Date(2026, 11, 30, 12);
  const days = byDay([{ repo: 'app', items: [item('late', at(30, 11)), item('early', at(30, 1)), item('earliest', at(30, 1)), item('before', at(29, 23))] }, { repo: 'api', items: [item('api', at(29, 9))] }, { repo: 'none', items: [] }], now);
  assert.equal(asText(days), 'Today, Wednesday 30 December\n  app\n  - earliest\n  - early\n  - late\n\nTuesday 29 December\n  app\n  - before\n  api\n  - api');
  assert.equal(daysAgo(6, now).getTime(), new Date(2026, 11, 24).getTime()); assert.equal(asText([]), '');
});
test('news is a remote copy that moved, not a branch that moved here', async () => {
  const { newOnRemote } = await news();
  const state = (remote: string, behind: number) => ({ state: 'ok', branches: [{ name: 'dev', upstreamRef: 'refs/remotes/origin/dev', behind }], remoteBranches: [{ ref: 'refs/remotes/origin/dev', oid: remote }] }) as unknown as RepoState;
  assert.deepEqual(newOnRemote(state('a', 0), state('b', 2)), ['dev']);
  assert.deepEqual(newOnRemote(state('a', 0), state('a', 2)), []); // undoing a pull
  assert.deepEqual(newOnRemote(state('a', 0), state('b', 0)), []); assert.deepEqual(newOnRemote(undefined, state('b', 2)), []);
});
