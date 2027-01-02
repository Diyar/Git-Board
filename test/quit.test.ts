import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQuitGuard } from '../src/main/quit';

const setup = (answer: boolean) => {
  const asked: string[][] = [];
  let quits = 0;
  const guard = createQuitGuard({ ask: async (names) => { asked.push(names); return answer; }, quit: () => { quits++; } });
  return { guard, asked, quits: () => quits };
};
const settle = () => new Promise((r) => setImmediate(r));

test('quits without a question when nothing is going on', () => {
  const { guard, asked } = setup(false);
  assert.equal(guard.mayQuit(), true); guard.busy(['web']); guard.busy([]); assert.equal(guard.mayQuit(), true);
  assert.deepEqual(asked, []);
});
test('asks once while a repo is busy, and stays open when the user says no', async () => {
  const { guard, asked, quits } = setup(false); guard.busy(['web']);
  assert.equal(guard.mayQuit(), false); assert.equal(guard.mayQuit(), false); await settle();
  assert.deepEqual(asked, [['web']]); assert.equal(quits(), 0);
  assert.equal(guard.mayQuit(), false); await settle(); assert.equal(asked.length, 2);
});
test('quits after a yes, without asking again', async () => {
  const { guard, asked, quits } = setup(true); guard.busy(['web']);
  assert.equal(guard.mayQuit(), false); await settle();
  assert.equal(quits(), 1); assert.equal(guard.mayQuit(), true); assert.equal(asked.length, 1);
});
