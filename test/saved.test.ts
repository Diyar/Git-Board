import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers';
import { packRepo, unpackView } from '../src/renderer/saved.js';
import { withCoAuthors } from '../src/renderer/co-authors.js';
import { likeNewest } from '../src/renderer/alike.js';
import { readPlace } from '../src/main/window-place';

const ui = { tab: 'history' as const, message: 'Draft', skip: new Set(['a']), left: new Map([['b', { all: ['1', '2'], off: new Set(['2']) }]]) };
test('a typed message and what is ticked come back as they were', () => {
  assert.deepEqual(unpackView(JSON.stringify({ repos: { r: packRepo(ui) }, collapsed: ['r'], unselected: [] })), { repos: { r: ui }, collapsed: ['r'], unselected: [] });
  const fixing = { oid: 'x', message: 'Mine', skip: new Set<string>(), left: new Map() };
  assert.equal(packRepo({ ...ui, fixing }).message, 'Mine');
});
test('damaged notes about the view are left out', () => {
  for (const text of [null, '{', '[]', 'null', '{"repos":{"r":null},"collapsed":5}']) assert.deepEqual(unpackView(text), { repos: {}, collapsed: [], unselected: [] });
  assert.deepEqual(unpackView('{"repos":{"r":{"tab":"x","left":[1,["p"]]}}}').repos.r, { tab: 'changes', message: '', skip: new Set(), left: new Map([['p', { all: [], off: new Set() }]]) });
});
test('co-authors go at the end, once each, beside other notes there', () => {
  const ana = { name: 'Ana', email: 'ana@example.invalid' }; const line = 'Co-authored-by: Ana <ana@example.invalid>';
  assert.equal(withCoAuthors('Fix it', [ana]), `Fix it\n\n${line}`); assert.equal(withCoAuthors(`Fix it\n\n${line}`, [ana]), `Fix it\n\n${line}`);
  assert.equal(withCoAuthors('Fix it\n\nRefs: 12\n', [ana]), `Fix it\n\nRefs: 12\n${line}`); assert.equal(withCoAuthors('fix: it', [ana]), `fix: it\n\n${line}`);
});
test('finds what was done together with the newest', () => {
  const x = (id: string, at: number, name: string | null) => ({ id, at, name });
  const ids = (list: { id: string; at: number }[]) => list.map((l) => `${l.id}${l.at}`);
  assert.deepEqual(ids(likeNewest([x('a', 100, 'N'), x('b', 10, 'N'), x('b', 5, 'N'), x('c', 99, 'O')], 20)), ['a100', 'b10']);
  assert.deepEqual(ids(likeNewest([x('a', 100, null), x('b', 90, null), x('c', 10, null), x('d', 95, 'N')], 20)), ['a100', 'b90']);
  assert.deepEqual(ids(likeNewest([x('a', 100, 'N'), x('b', 10, 'N'), x('c', 95, 'N')], 20, true)), ['a100', 'c95']); assert.deepEqual(likeNewest([], 1), []);
});
test('the window opens where it was, unless that place is on no screen', () => {
  const file = path.join(tempDir(), 'window.json'); const screen = { x: 0, y: 0, width: 1920, height: 1040 }; const at = { x: 50, y: 20, width: 900, height: 700, maximized: true };
  assert.equal(readPlace(file, [screen]), null);
  const check = (place: object) => { fs.writeFileSync(file, JSON.stringify(place)); return readPlace(file, [screen]); };
  assert.deepEqual(check(at), at); assert.equal(check({ ...at, x: 2500 }), null); assert.equal(check({ ...at, y: -500 }), null); assert.equal(check({ ...at, width: 'x' }), null); assert.equal(check([]), null);
});
