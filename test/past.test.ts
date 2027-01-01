import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { commit, makeRemoteSetup, makeRepo, pick, read, sh, tempDir, testApi, tip, write } from './helpers';
import { pastOf } from '../src/main/git/past';
import { commitHelp } from '../src/main/git/commit-help';
import { explainRemote } from '../src/main/git/problems';
import { loadUndos } from '../src/main/git/undo';
import { commitDiff, fileDiff, stashDiff, stashes } from '../src/main/git/read';
import { Config } from '../src/main/config';

test('shows where a branch was, and which commits no branch has now', async () => {
  const repo = makeRepo(); const base = tip(repo, 'main'); const gone = commit(repo, 'a', '1', 'Lost work'); sh(repo, 'reset', '-q', '--hard', base); const now = commit(repo, 'b', '1', 'New');
  const past = await pastOf(repo, 'main'); assert.deepEqual(past.slice(0, 3).map((p) => [p.oid, p.lost]), [[now, false], [base, false], [gone, true]]);
  assert.equal(past[2].subject, 'Lost work'); assert.ok(!Number.isNaN(Date.parse(past[0].date))); assert.match(past[0].what, /commit/);
  sh(repo, 'switch', '-qc', 'temp'); const deleted = commit(repo, 'c', '1'); sh(repo, 'switch', '-q', 'main'); sh(repo, 'branch', '-qD', 'temp');
  assert.ok((await pastOf(repo, null)).some((p) => p.oid === deleted && p.lost)); assert.deepEqual(await pastOf(repo, 'nope'), []);
  const empty = tempDir(); sh(empty, 'init', '-q'); assert.deepEqual(await pastOf(empty, null), []);
});
test('reads the commit template without its comments, and who else commits here', async () => {
  const repo = makeRepo(); assert.deepEqual(await commitHelp(repo), { template: null, people: [] });
  write(repo, '.template', '# How to write\nWhy:\n\nTicket:\n'); sh(repo, 'config', 'commit.template', '.template');
  for (const [n, who] of ['Ana <ana@example.invalid>', 'Bo <bo@example.invalid>', 'Bo <BO@example.invalid>'].entries()) { write(repo, 'f', String(n)); sh(repo, 'add', 'f'); sh(repo, 'commit', '-qm', 'x', `--author=${who}`); }
  const found = await commitHelp(repo); assert.equal(found.template, 'Why:\n\nTicket:'); assert.deepEqual(found.people.map((p) => p.name), ['Bo', 'Ana']);
});
test('explains what a remote refused, and leaves other errors alone', () => {
  const cases: [string, string][] = [['fatal: Authentication failed for \'https://x/\'', 'SIGN_IN'], ['fatal: could not read Username for \'https://x\': terminal prompts disabled', 'SIGN_IN'], ['git@x: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'SSH_KEY'],
    ['Host key verification failed.\nfatal: Could not read from remote repository.', 'HOST_KEY'], ['fatal: unable to access \'https://x/\': Could not resolve host: x', 'OFFLINE'], ['remote: Repository not found.\nfatal: repository \'https://x/\' not found', 'NO_REPO_THERE'],
    ['remote: Permission to o/r.git denied to me.\nfatal: unable to access \'https://x/\': The requested URL returned error: 403', 'NOT_ALLOWED']];
  for (const [text, expected] of cases) assert.equal(explainRemote(text)?.code, expected, text);
  for (const text of ['! [rejected] main -> main (fetch first)', '! [remote rejected] main -> main (pre-receive hook declined)', '']) assert.equal(explainRemote(text), null);
});
test('a remote that is not there is explained by the action itself', async () => {
  const { repo } = makeRemoteSetup(); sh(repo, 'remote', 'set-url', 'origin', path.join(tempDir(), 'nowhere')); const { ok, call, config } = testApi();
  const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const r = await call('fetch', { repoId: Object.keys(config.data.repos)[0] }); assert.equal(!r.ok && r.error.code, 'NO_REPO_THERE');
});
test('undo is still there after a restart, and not when it no longer fits or is too old', async () => {
  const repo = makeRepo(); const file = path.join(tempDir(), 'undo.json'); const old = tip(repo, 'main'); const config = new Config(path.join(tempDir(), 's.json'));
  const start = () => testApi({ config, undoFile: file }); const first = start(); const ws = await first.ok('addWorkspace', { name: 'W' }); await first.ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  const commitOne = async (t: ReturnType<typeof start>) => { write(repo, 'a', String(Math.random())); await t.ok('commit', { repoId, paths: ['a'], message: 'A' }); };
  await commitOne(first); const saved = fs.readFileSync(file, 'utf8');
  await start().ok('undo', { repoId, confirmed: true }); assert.equal(tip(repo, 'main'), old); assert.equal(await start().refused('undo', { repoId, confirmed: true }), 'NOTHING');
  fs.writeFileSync(file, saved); assert.equal(await start().refused('undo', { repoId, confirmed: true }), 'NOTHING');
  assert.equal(loadUndos(file).size, 0); fs.writeFileSync(file, saved); assert.equal(loadUndos(file).size, 1); assert.equal(loadUndos(file, Date.now() + 15 * 86_400_000).size, 0);
  for (const broken of ['{', '[]', '{"x":[{"label":"L"}]}', 'null']) { fs.writeFileSync(file, broken); assert.equal(loadUndos(file).size, 0, broken); }
});
test('diffs can leave out changes in spaces and show more around a change, without parts to tick', async () => {
  const repo = makeRepo(); const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`); commit(repo, 'f', `${lines.join('\n')}\n`);
  const edited = [...lines]; edited[20] = 'changed'; edited[2] = '   line   2'; write(repo, 'f', `${edited.join('\n')}\n`); const [change] = await pick(repo, 'f');
  const plain = await fileDiff(repo, change); assert.ok(plain.blocks && /line {3}2/.test(plain.text) && !/line 10/.test(plain.text));
  const less = await fileDiff(repo, change, { noSpace: true }); assert.ok(!/^\+ +line/m.test(less.text) && /^\+changed/m.test(less.text) && !less.blocks);
  const more = await fileDiff(repo, change, { more: true }); assert.ok(/line 10/.test(more.text) && !more.blocks);
  sh(repo, 'stash', '-q'); const [stash] = await stashes(repo); assert.ok(!/^\+ +line/m.test((await stashDiff(repo, stash, { noSpace: true })).text)); assert.match((await stashDiff(repo, stash, { more: true })).text, /line 10/);
  sh(repo, 'stash', 'pop', '-q'); sh(repo, 'commit', '-qam', 'E'); assert.ok(!/^\+ +line/m.test((await commitDiff(repo, tip(repo, 'main'), 'f', undefined, { noSpace: true })).text)); assert.ok(read(repo, 'f'));
});
test('workspaces can be moved in the list', async () => {
  const { ok, config } = testApi(); for (const name of ['A', 'B', 'C']) await ok('addWorkspace', { name }); const order = () => config.data.workspaces.map((w) => w.name).join('');
  await ok('moveWorkspace', { workspaceId: config.data.workspaces[2].id, by: -1 }); assert.equal(order(), 'ACB'); await ok('moveWorkspace', { workspaceId: config.data.workspaces[0].id, by: -1 }); assert.equal(order(), 'ACB');
});
