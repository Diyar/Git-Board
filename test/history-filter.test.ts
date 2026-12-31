import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRemoteSetup, makeRepo, sh, commit, code, write } from './helpers';
import { history } from '../src/main/git/history';
import type { HistoryFilter, Side } from '../src/shared/types';

const subjects = async (repo: string, filter: HistoryFilter, extra: { side?: Side; search?: string } = {}) => (await history(repo, 'local', { filter, ...extra })).rows.map((r) => r.subject);
const dated = (repo: string, file: string, day: string, author: string, message: string) => {
  write(repo, file, message); sh(repo, 'add', '--', file);
  process.env.GIT_COMMITTER_DATE = `${day}T12:00:00`; try { sh(repo, 'commit', '-q', '-m', message, `--author=${author} <a@example.invalid>`); } finally { delete process.env.GIT_COMMITTER_DATE; }
};
test('finds commits by author, days and file, together and with words', async () => {
  const repo = makeRepo();
  dated(repo, 'src/Cart/total.ts', '2026-01-10', 'Mina O.', 'Add totals'); dated(repo, 'src/cart/view.ts', '2026-01-11', 'Jonas', 'Add view'); dated(repo, 'docs/[a].md', '2026-01-12', 'Mina O.', 'Write docs');
  assert.deepEqual(await subjects(repo, { author: 'mina o.' }), ['Write docs', 'Add totals']); assert.deepEqual(await subjects(repo, { author: 'mina.o' }), []);
  assert.deepEqual(await subjects(repo, { since: '2026-01-11', until: '2026-01-11' }), ['Add view']);
  assert.deepEqual(await subjects(repo, { path: 'cart' }), ['Add view', 'Add totals']); assert.deepEqual(await subjects(repo, { path: 'src\\cart\\v' }), ['Add view']); assert.deepEqual(await subjects(repo, { path: '[a]' }), ['Write docs']);
  assert.deepEqual(await subjects(repo, { author: 'mina', path: 'src' }), ['Add totals']); assert.deepEqual(await subjects(repo, { author: 'mina' }, { search: 'docs' }), ['Write docs']);
  await assert.rejects(history(repo, 'local', { filter: { since: 'yesterday --all' } }), code('BAD_DATE'));
});
test('also filters the commits of one side', async () => {
  const { repo } = makeRemoteSetup(); commit(repo, 'a', '1', 'A'); commit(repo, 'b', '1', 'B');
  assert.deepEqual(await subjects(repo, { path: 'a' }, { side: 'local' }), ['A']); assert.deepEqual(await subjects(repo, { path: 'base' }, { side: 'local' }), []); assert.deepEqual(await subjects(repo, { author: 'nobody' }, { side: 'local' }), []);
});
