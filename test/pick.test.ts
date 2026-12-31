import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
const [UP, DOWN, ENTER, CTRL_C] = ['\x1b[A', '\x1b[B', '\r', '\x03'];
const choose = async (keys: string, start = 0) => {
  const { pick, release } = await import('../scripts/pick.mts');
  const raw: boolean[] = [];
  const input = Object.assign(new PassThrough(), { setRawMode: (on: boolean) => { raw.push(on); } });
  const output = new PassThrough();
  const answer = pick('Title', ['a', 'b', 'c'].map((value) => ({ label: value, value })), { start, input, output });
  input.write(keys);
  const value = await answer;
  assert.deepEqual(raw, [true]); // still ours, for a list that may follow
  release(input);
  assert.deepEqual(raw, [true, false]);
  assert.ok(input.isPaused());
  return value;
};
test('the arrow keys and Enter choose, and the list goes round at both ends', async () => {
  assert.equal(await choose(ENTER), 'a');
  assert.equal(await choose(DOWN + DOWN + ENTER), 'c');
  assert.equal(await choose(DOWN + DOWN + DOWN + ENTER), 'a');
  assert.equal(await choose(UP + ENTER), 'c');
  assert.equal(await choose(ENTER, 1), 'b');
});
test('q and Ctrl+C choose nothing', async () => {
  assert.equal(await choose(DOWN + 'q'), undefined);
  assert.equal(await choose(CTRL_C), undefined);
});
