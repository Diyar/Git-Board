import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commit, makeRemoteSetup, sh } from './helpers';
import { history } from '../src/main/git/history';
import type { GraphRow, Node } from '../src/renderer/graph.js';
const layOut = async (text: string) => (await import('../src/renderer/graph.js')).layOut(text.split(' ').map((c): Node => { const [oid, parents = ''] = c.split(':'); return { oid, parents: parents.split(',').filter(Boolean) }; }));
const lanes = (l: { lane: number }[]) => l.map((x) => x.lane);
const told = (r: GraphRow) => `${r.lane} in[${lanes(r.into)}] past[${lanes(r.past)}] out[${lanes(r.out)}]`;

test('a straight history is one line in one colour', async () => {
  const { rows, lanes: n } = await layOut('c:b b:a a'); assert.equal(n, 1); assert.equal(new Set(rows.map((r) => r.colour)).size, 1);
  assert.deepEqual(rows.map(told), ['0 in[] past[] out[0]', '0 in[0] past[] out[0]', '0 in[0] past[] out[]']);
});
test('a merge opens a second line, which ends where the branch began', async () => {
  const { rows, lanes: n } = await layOut('m:b,x x:a b:a a'); assert.equal(n, 2);
  assert.deepEqual(rows.map(told), ['0 in[] past[] out[0,1]', '1 in[1] past[0] out[1]', '0 in[0] past[1] out[1]', '1 in[1] past[] out[]']);
  assert.notEqual(rows[0].out[0].colour, rows[0].out[1].colour); assert.equal(rows[1].colour, rows[0].out[1].colour);
});
test('separate branch tips get their own lines, and a freed place is used again', async () => {
  const { rows, lanes: n } = await layOut('x:a y:a a:r z:r r'); assert.equal(n, 2);
  assert.deepEqual(rows.map((r) => r.lane), [0, 1, 0, 1, 0]);
});
test('three parents, twice the same parent and unrelated histories don’t confuse it', async () => {
  assert.deepEqual(lanes((await layOut('o:a,b,c a b c')).rows[0].out), [0, 1, 2]); assert.deepEqual(lanes((await layOut('o:a,a a')).rows[0].out), [0]);
  assert.deepEqual((await layOut('b a')).rows.map((r) => r.lane), [0, 0]);
});
/** Follows every line through the rows: each must reach the commit it was drawn to. */
const check = (commits: Node[], rows: GraphRow[]) => {
  let open = new Map<number, string>();
  rows.forEach((r, i) => {
    const { oid, parents } = commits[i];
    assert.deepEqual([...open].filter(([, w]) => w === oid).map(([l]) => l).sort(), lanes(r.into).sort(), oid);
    assert.deepEqual([...open].filter(([, w]) => w !== oid).map(([l]) => l).sort(), lanes(r.past).sort(), oid);
    assert.ok(!lanes(r.past).includes(r.lane), `a line runs through ${oid}`);
    open = new Map([...open].filter(([, w]) => w !== oid));
    [...new Set(parents)].forEach((p, k) => { const l = r.out[k].lane; assert.ok(!open.has(l) || open.get(l) === p, oid); open.set(l, p); });
  });
  assert.equal(open.size, 0);
};
test('every line reaches its commit in a large random history', async () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const commits: Node[] = Array.from({ length: 400 }, (_, i) => ({ oid: `c${i}`, parents: [...new Set(Array.from({ length: i === 399 ? 0 : rnd(4) ? 1 : 2 }, () => `c${Math.min(399, i + 1 + rnd(12))}`))] }));
  check(commits, (await import('../src/renderer/graph.js')).layOut(commits).rows);
});
test('history lists every commit before its parents, even when clocks were wrong', async () => {
  const { repo } = makeRemoteSetup(['dev']); process.env.GIT_COMMITTER_DATE = '2001-01-01T00:00:00Z';
  try { sh(repo, 'switch', '-q', 'dev'); commit(repo, 'd', '1', 'Old clock'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  commit(repo, 'e', '1', 'Now'); sh(repo, 'switch', '-q', 'main'); commit(repo, 'm', '1'); sh(repo, 'merge', '-q', '--no-edit', 'dev');
  const { rows } = await history(repo, 'local'); const at = new Map(rows.map((c, i) => [c.oid, i]));
  for (const [i, c] of rows.entries()) for (const p of c.parents) assert.ok(at.get(p)! > i, c.subject);
  check(rows, (await import('../src/renderer/graph.js')).layOut(rows).rows);
});
