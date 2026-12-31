import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Step, StepForecast, StepPreview } from '../src/shared/types';
const load = () => import('../src/renderer/sequence-choice.js');
const step: Step = { from: 'refs/heads/a', into: 'refs/heads/b' };
const p = (x: Partial<StepPreview> = {}): StepPreview => ({ count: 0, waits: false, missing: null, ...x });

test('the first sequence is chosen until another is, or when the chosen one is gone', async () => {
  const { chosenIndex } = await load();
  const sequences = ['x', 'y'].map((id) => ({ id, name: id, steps: [] }));
  assert.equal(chosenIndex({ sequences }), 0);
  assert.equal(chosenIndex({ sequences, sequence: 'y' }), 1);
  assert.equal(chosenIndex({ sequences, sequence: 'gone' }), 0);
  assert.equal(chosenIndex({ sequences: [] }), 0);
});
test('each sequence says what running it would do', async () => {
  const { summary } = await load();
  const told = (previews?: StepPreview[], forecast?: StepForecast[], steps = [step, step]) => summary(steps, previews, forecast);
  assert.deepEqual(told(), ['clear', '']);
  assert.deepEqual(told([p(), p()]), ['clear', 'Up to date']);
  assert.deepEqual(told([p({ count: 1 }), p({ waits: true })]), ['waiting', '1 commit to merge']);
  assert.deepEqual(told([p({ count: 3 }), p({ waits: true })], [{ files: [] }, { files: ['x', 'y'] }]), ['stuck', '3 commits to merge, conflict expected in 2 files']);
  assert.deepEqual(told([p({ count: 3 }), p({ missing: 'old' })]), ['stuck', 'No branch “old”']);
  assert.deepEqual(told([p(), p()], [], [{ ...step, off: true }]), ['off', 'Every step is turned off']);
});
test('an old forecast is not shown once there is nothing left to merge', async () => {
  const { summary } = await load();
  assert.deepEqual(summary([step], [p()], [{ files: ['x'] }]), ['clear', 'Up to date']);
});
test('a new sequence gets a name that is not taken', async () => {
  const { freeName } = await load();
  assert.equal(freeName(['Daily']), 'Sequence 2');
  assert.equal(freeName(['Daily', 'Sequence 3']), 'Sequence 4');
});
