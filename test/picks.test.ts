import { test } from 'node:test';
import assert from 'node:assert/strict';
const parts = () => import('../src/renderer/parts.js');
const search = () => import('../src/renderer/search.js');

test('blocks can be left out one by one, and the file follows', async () => {
  const { toggleBlock, blockIsOn, partsOf } = await parts(); const ui = { skip: new Set<string>(), left: new Map() }; const all = ['a', 'b', 'c'];
  toggleBlock(ui, 'f', all, 'b'); assert.deepEqual(partsOf(ui, ['f', 'g']), { f: ['a', 'c'] }); assert.equal(blockIsOn(ui, 'f', 'b'), false);
  toggleBlock(ui, 'f', all, 'a'); toggleBlock(ui, 'f', all, 'c'); assert.ok(ui.skip.has('f')); assert.deepEqual(partsOf(ui, ['f']), {});
  toggleBlock(ui, 'f', all, 'c'); assert.ok(!ui.skip.has('f')); assert.deepEqual(partsOf(ui, ['f']), { f: ['c'] }); // from an unticked file only that block
  toggleBlock(ui, 'f', all, 'a'); toggleBlock(ui, 'f', all, 'b'); assert.deepEqual(partsOf(ui, ['f']), {}); assert.ok(!ui.skip.has('f')); // whole again
});
test('search needs every word, in any order, and puts the closest name first', async () => {
  const { findItems } = await search();
  const items = [{ label: 'Switch to Team-Dev', hint: 'shop' }, { label: 'Team-Dev-Update-2', hint: 'Branch in shop' }, { label: 'Team-Dev', hint: 'Branch in shop-api' }, { label: 'Settings' }];
  const labels = (q: string) => findItems(items, q).map((i) => i.label);
  assert.equal(labels('team-dev')[0], 'Team-Dev'); assert.deepEqual(labels('dev switch'), ['Switch to Team-Dev']); assert.deepEqual(labels('api dev'), ['Team-Dev']); assert.deepEqual(labels('zzz'), []); assert.equal(labels('').length, 4); assert.deepEqual(labels('(['), []);
});
