import { test } from 'node:test';
import assert from 'node:assert/strict';
const load = () => import('../scripts/release-parts.mts');

test('a release is small unless asked otherwise, and npm’s names work too', async () => {
  const { sizeOf, next } = await load();
  assert.deepEqual([undefined, 'patch', 'big', 'minor', 'major'].map((w) => sizeOf(w)), ['small', 'small', 'big', 'big', 'major']);
  for (const w of ['', 'huge', 'constructor']) assert.equal(sizeOf(w), undefined);
  assert.deepEqual((['small', 'big', 'major'] as const).map((s) => next('0.2.9', s)), ['0.2.10', '0.3.0', '1.0.0']);
});
test('the latest version is found by number, not by spelling', async () => {
  const { latest } = await load();
  assert.equal(latest(['v0.2.9', 'v0.2.10', 'v0.1.0', 'vNext', 'v1.0.0-beta']), '0.2.10');
  assert.equal(latest([]), undefined);
});
test('draft notes list the commits, keep the table of files and count as a draft until edited', async () => {
  const { draftNotes, isDraft } = await load();
  const notes = draftNotes(['Add a list', 'Release 0.2.1', "Merge branch 'x'"], 'Old news\r\n\r\n## Which file\r\n\r\n| a |\r\n');
  assert.ok(isDraft(notes));
  assert.match(notes, /-->\n\n- Add a list\n\n## Which file\n\n\| a \|\n$/);
  assert.doesNotMatch(notes, /Release 0|Merge|Old news/);
  assert.equal(isDraft(notes.split('\n').slice(1).join('\n')), false);
});
