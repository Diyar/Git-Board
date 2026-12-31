import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, makeRemoteSetup, sh, commit, tempDir, testApi } from './helpers';
import { history } from '../src/main/git/history';
import type { HistoryPage } from '../src/shared/types';

/** Each commit as "subject" followed by its marks, such as "Theirs <dev" (remote only) or "Mine >dev" (local only). */
const marked = (page: HistoryPage) => page.rows.map((c) => [c.subject, ...c.marks.map((m) => `${m.side === 'remote' ? '<' : '>'}${m.branch ?? ''}`)].join(' ')).sort();
/** main and dev each have a commit here and a different one on the remote, already fetched. main is checked out. */
const twoSided = () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  for (const b of ['dev', 'main']) {
    sh(repo, 'switch', '-q', b); commit(repo, `mine-${b}`, '1', `Mine ${b}`);
    sh(other, 'switch', '-q', b); commit(other, `theirs-${b}`, '1', `Theirs ${b}`);
  }
  sh(other, 'push', '-q', '--all');
  sh(repo, 'fetch', '-q');
  return { repo, other };
};

test('a branch shows both sides, marked, and shared commits without a mark', async () => {
  const { repo } = twoSided();
  const page = await history(repo, 'refs/heads/dev');
  assert.deepEqual(marked(page), ['Base', 'Mine dev >dev', 'Theirs dev <dev']);
  assert.deepEqual(page.counts, { remote: 1, local: 1 });
});
test('all local branches are shown together, each commit naming its branch', async () => {
  const { repo } = twoSided();
  const page = await history(repo, 'local');
  assert.deepEqual(marked(page), ['Base', 'Mine dev >dev', 'Mine main >main', 'Theirs dev <dev', 'Theirs main <main']);
  assert.deepEqual(page.counts, { remote: 2, local: 2 });
});
test('one side can be shown alone, with search and paging', async () => {
  const { repo } = twoSided();
  assert.deepEqual(marked(await history(repo, 'local', { side: 'remote' })), ['Theirs dev <dev', 'Theirs main <main']);
  assert.deepEqual(marked(await history(repo, 'local', { side: 'local' })), ['Mine dev >dev', 'Mine main >main']);
  assert.deepEqual(marked(await history(repo, 'local', { side: 'remote', search: 'DEV' })), ['Theirs dev <dev']);
  const [first, second, third] = await Promise.all([0, 1, 2].map((skip) => history(repo, 'local', { side: 'remote', skip, limit: 1 })));
  assert.deepEqual([first.rows.length, second.rows.length, third.rows.length], [1, 1, 0]);
  assert.notEqual(first.rows[0].oid, second.rows[0].oid);
  assert.deepEqual(third.counts, { remote: 2, local: 2 });
});
test('a commit id is found only inside what is shown', async () => {
  const { repo } = twoSided();
  const theirs = sh(repo, 'rev-parse', 'origin/dev');
  const find = async (ref: string, side?: 'remote' | 'local') => (await history(repo, ref, { side, search: theirs.slice(0, 9) })).rows.map((c) => c.oid);
  assert.deepEqual(await find('local'), [theirs]);
  assert.deepEqual(await find('refs/heads/dev', 'remote'), [theirs]);
  assert.deepEqual(await find('refs/heads/dev', 'local'), []);
  assert.deepEqual(await find('refs/heads/main'), []);
});
test('a commit missing from two branches names both, and one side empty shows nothing', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  commit(other, 'x', '1', 'Shared'); sh(other, 'push', '-q', 'origin', 'main', 'main:dev'); sh(repo, 'fetch', '-q');
  const page = await history(repo, 'local');
  assert.deepEqual(marked(page), ['Base', 'Shared <dev <main']);
  assert.deepEqual(page.counts, { remote: 1, local: 0 });
  assert.deepEqual((await history(repo, 'local', { side: 'local' })).rows, []);
});
test('a branch that was never pushed marks only what no remote branch has', async () => {
  const { repo } = makeRemoteSetup();
  sh(repo, 'switch', '-q', '-c', 'new', '--no-track'); commit(repo, 'n', '1', 'New work');
  assert.deepEqual(marked(await history(repo, 'refs/heads/new')), ['Base', 'New work >new']);
  // Following another local branch says nothing about the remote.
  sh(repo, 'branch', '-q', '--set-upstream-to=main', 'new');
  assert.deepEqual(marked(await history(repo, 'refs/heads/new')), ['Base', 'New work >new']);
});
test('remote branches without a local copy are marked in “all”, and when opened, but are not in “local”', async () => {
  const { repo, other } = makeRemoteSetup();
  sh(other, 'switch', '-q', '-c', 'feature'); commit(other, 'f', '1', 'Feature'); sh(other, 'push', '-q', '-u', 'origin', 'feature'); sh(repo, 'fetch', '-q');
  assert.deepEqual(marked(await history(repo, 'all')), ['Base', 'Feature <']);
  assert.deepEqual(marked(await history(repo, 'all', { side: 'remote' })), ['Feature <']);
  assert.deepEqual(marked(await history(repo, 'refs/remotes/origin/feature')), ['Base', 'Feature <']);
  assert.deepEqual(marked(await history(repo, 'local')), ['Base']);
});
test('opening a remote branch marks what its local copy does not have', async () => {
  const { repo } = twoSided();
  assert.deepEqual(marked(await history(repo, 'refs/remotes/origin/dev')), ['Base', 'Theirs dev <dev']);
});
test('without a remote nothing is marked, and an empty or detached repo still works', async () => {
  const repo = makeRepo(); commit(repo, 'a', '1', 'Second');
  assert.deepEqual(marked(await history(repo, 'local')), ['Base', 'Second']);
  sh(repo, 'switch', '-q', '--detach'); commit(repo, 'b', '1', 'Loose');
  assert.deepEqual(marked(await history(repo, 'local')), ['Base', 'Loose', 'Second']);
  const empty = tempDir('empty'); sh(empty, 'init', '-q');
  assert.deepEqual(await history(empty, 'local'), { rows: [], counts: { remote: 0, local: 0 } });
  assert.deepEqual((await history(repo, 'refs/heads/gone')).rows, []);
});
test('fetching through the app brings in every branch and moves none of them', async () => {
  const { repo, other } = makeRemoteSetup(['dev']);
  for (const b of ['dev', 'main']) { sh(other, 'switch', '-q', b); commit(other, `t-${b}`, '1', `Theirs ${b}`); }
  sh(other, 'push', '-q', '--all');
  const before = sh(repo, 'for-each-ref', 'refs/heads');
  const { ok, config } = testApi();
  const ws = await ok('addWorkspace', { name: 'W' });
  await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const [repoId] = Object.keys(config.data.repos);
  await ok('fetch', { repoId });
  assert.deepEqual(marked(await ok('history', { repoId, ref: 'local', side: 'remote' })), ['Theirs dev <dev', 'Theirs main <main']);
  assert.equal(sh(repo, 'for-each-ref', 'refs/heads'), before);
});
