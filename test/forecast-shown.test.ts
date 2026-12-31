import { test } from 'node:test';
import assert from 'node:assert/strict';

test('an expected conflict is shown even when the repo is read again, unchanged, while it is worked out', async () => {
  const waiting: (() => void)[] = [];
  const state = { state: 'ok', previews: [[{ count: 1, waits: false, missing: null }]] };
  const call = async (name: string) => {
    if (name === 'readRepo') return { ok: true, value: structuredClone(state) };
    await new Promise<void>((resolve) => waiting.push(resolve));
    return { ok: true, value: [[{ files: ['a.txt'] }]] };
  };
  Object.assign(globalThis, { window: { board: { call } } });
  const { store, refresh } = await import('../src/renderer/store.js');
  await refresh('r'); await refresh('r');
  assert.equal(waiting.length, 1);
  waiting[0](); await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(store.forecast.r, [[{ files: ['a.txt'] }]]);
});
