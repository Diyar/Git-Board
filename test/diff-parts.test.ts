import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, commit, makeRepo, pick, sh, write } from './helpers';
import { commit as save } from '../src/main/git/actions';
import { fileDiff } from '../src/main/git/read';
import type { PullRequest } from '../src/shared/types';

test('the lines the window offers are the lines git commits', async () => {
  const { unitsOf, toggleParts, partsOf } = await import('../src/renderer/parts.js'); const repo = makeRepo();
  const many = (edit: Record<number, string> = {}) => Array.from({ length: 30 }, (_, i) => edit[i] ?? `l${i}`).join('\n') + '\n'; commit(repo, 'f', many()); write(repo, 'f', many({ 2: 'A\nB', 25: 'Y' }));
  const [file] = await pick(repo, 'f'); const d = await fileDiff(repo, file); const units = unitsOf(d.text, d.blocks!); assert.deepEqual(units.map((u) => u.length), [3, 2]);
  const ui = { skip: new Set(['f']), left: new Map() }; toggleParts(ui, 'f', units.flat(), [units[0][2]]); assert.ok(!ui.skip.has('f'));
  await save(at(repo), [{ ...file, blocks: partsOf(ui, ['f']).f }], 'B only'); assert.match(sh(repo, 'show', '-U0', 'HEAD'), /\n\+B$/); assert.equal(sh(repo, 'show', '--numstat', '--format=', 'HEAD').split('\t')[0], '1');
});
test('a whole block is ticked and unticked together; one without a last line break is not divided', async () => {
  const { unitsOf, toggleParts, partsOf } = await import('../src/renderer/parts.js'); const all = ['a:0', 'a:1', 'b:0']; const ui = { skip: new Set<string>(), left: new Map() };
  toggleParts(ui, 'f', all, ['a:0']); toggleParts(ui, 'f', all, ['a:0', 'a:1']); assert.deepEqual(partsOf(ui, ['f']), {}); toggleParts(ui, 'f', all, ['a:0', 'a:1']); assert.deepEqual(partsOf(ui, ['f']), { f: ['b:0'] });
  const repo = makeRepo(); commit(repo, 'f', 'a\nb'); write(repo, 'f', 'a\nb\nc'); const [file] = await pick(repo, 'f'); const d = await fileDiff(repo, file); assert.deepEqual(unitsOf(d.text, d.blocks!), [d.blocks]);
});
test('side by side puts a changed line next to what it was', async () => {
  const { inPairs } = await import('../src/renderer/diff.js'); const l = (s: string) => [...s].map((c, i) => ({ id: `${c}${i}`, kind: c === '+' ? 'add' : c === '-' ? 'del' : '' }));
  assert.deepEqual(inPairs(l(' --+ +')).map((p) => p.map((x) => x?.id ?? null)), [[' 0', ' 0'], ['-1', '+3'], ['-2', null], [' 4', ' 4'], [null, '+5']]);
});
test('colours never change the text, and know the language by the file name', async () => {
  const { highlight } = await import('../src/renderer/highlight.js');
  for (const [line, path] of [['const a = "x // y"; // n 1', 'a.ts'], ['a = \'#\' # note', 'b.py'], ['"open', 'a.js'], ['<!-- x', 'a.html'], ['', 'a.ts'], ['x'.repeat(900), 'a.ts'], ['SELECT 1 -- n', 'q.sql'], ['if x', 'notes.md']]) assert.equal(highlight(line, path).map((t) => t[0]).join(''), line);
  assert.deepEqual(highlight('const a = "x // y"; // n 1', 'src/a.ts').filter((t) => t[1]), [['const', 'keyword'], ['"x // y"', 'string'], ['// n 1', 'comment']]); assert.deepEqual(highlight('if x', 'notes.md'), [['if x', '']]); assert.equal(highlight('SELECT 1', 'q.sql')[0][1], 'keyword'); assert.equal(highlight('# x', '.env')[0][1], 'comment');
});
test('a pull request is news when its checks fail, a review comes in or it waits for the user', async () => {
  const { requestNews } = await import('../src/renderer/news.js'); const pr = (x: Partial<PullRequest>): PullRequest => ({ number: 1, title: 'T', url: '', draft: false, branch: 'a', into: 'main', checks: 'none', review: 'none', ...x });
  const news = (a: Partial<PullRequest> | null, b: Partial<PullRequest>) => requestNews(a ? [pr(a)] : [], [pr(b)]);
  assert.deepEqual(requestNews(undefined, [pr({ forMe: true })]), []); assert.deepEqual(news({}, { checks: 'failing' }), ['#1 T: Checks are failing.']); assert.deepEqual(news({}, { review: 'approved', draft: true }), ['#1 T: Approved.']); assert.deepEqual(news({}, { review: 'changes' }), ['#1 T: Changes were asked for.']);
  assert.deepEqual(news(null, { forMe: true }), ['#1 T: Waiting for your review.']); for (const [a, b] of [[null, { checks: 'failing' }], [{ checks: 'failing' }, { checks: 'failing' }], [{ checks: 'failing' }, { checks: 'passing' }], [{ forMe: true }, { forMe: true }], [{ review: 'approved' }, { review: 'waiting' }]] as [Partial<PullRequest> | null, Partial<PullRequest>][]) assert.deepEqual(news(a, b), []);
});
