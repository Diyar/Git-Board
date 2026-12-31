import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRemoteSetup, makeRepo, tempDir, testApi, sh, commit, tip, write } from './helpers';
import { Config } from '../src/main/config';
import type { Events, Step } from '../src/shared/types';

const setup = async (...repos: string[]) => {
  const events: (keyof Events)[] = [];
  const { config, call, ok, asks, refused } = testApi({ emit: (name) => { events.push(name); } });
  const ws = await ok('addWorkspace', { name: 'W' });
  await ok('addRepos', { workspaceId: ws.id, paths: repos });
  const ids = config.workspace(ws.id).repoIds;
  return { config, call, ok, asks, refused, ws, ids, events };
};
const seq: Step[] = [{ from: 'refs/heads/dev', into: 'refs/heads/u2' }];

test('adding a repo picks its remote and protects the default branch', async () => {
  const { repo } = makeRemoteSetup(['dev'], 'company'); sh(repo, 'remote', 'set-head', 'company', 'main');
  const { config, ids } = await setup(repo);
  assert.equal(config.repo(ids[0]).remote, 'company');
  assert.deepEqual(config.repo(ids[0]).protected, ['main']);
});
test('adding a folder inside a repo adds the repo itself', async () => {
  const repo = makeRepo(); fs.mkdirSync(path.join(repo, 'sub'));
  const { config, ids } = await setup(path.join(repo, 'sub'));
  assert.equal(path.resolve(config.repo(ids[0]).path), path.resolve(repo));
});
test('unknown actions and unknown repos are errors, not crashes', async () => {
  const { call } = await setup();
  for (const n of ['nope', 'constructor', '__proto__']) assert.equal((await call(n, {})).ok, false);
  assert.equal((await call('fetch', { repoId: 'ghost' })).ok, false);
});
test('pushing a protected branch asks first, then goes ahead when confirmed', async () => {
  const { repo, bare } = makeRemoteSetup(); commit(repo, 'x', '1');
  const { ok, asks, ids } = await setup(repo); const old = tip(bare, 'main');
  const asked = await asks('push', { repoId: ids[0], branch: 'main' });
  assert.match(asked.message, /main/); assert.equal(tip(bare, 'main'), old);
  await ok('push', { repoId: ids[0], branch: 'main', confirmed: true });
  assert.equal(tip(bare, 'main'), tip(repo, 'main'));
});
test('merging into a protected branch asks first', async () => {
  const { repo } = makeRemoteSetup(['dev']); const { asks, ids } = await setup(repo);
  assert.ok(await asks('runSequence', { repoId: ids[0], steps: [{ from: 'refs/heads/dev', into: 'refs/heads/main' }] }));
});
test('a finished sequence remembers what to push, and Push merged sends only that', async () => {
  const { repo, bare } = makeRemoteSetup(['dev', 'u2', 'other']);
  sh(repo, 'switch', '-q', 'other'); commit(repo, 'o', '1'); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'x', '1');
  const { ok, ids, config, events } = await setup(repo); const oldOther = tip(bare, 'other');
  await ok('runSequence', { repoId: ids[0], steps: seq });
  assert.deepEqual(config.data.runs[ids[0]].changed, ['u2']);
  assert.ok(events.includes('progress'));
  await ok('pushMerged', { repoId: ids[0] });
  assert.equal(tip(bare, 'u2'), tip(repo, 'u2')); assert.equal(tip(bare, 'other'), oldOther);
  assert.equal(config.data.runs[ids[0]], undefined);
});
test('an unfinished conflict survives a restart and blocks a second run', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']);
  for (const b of ['dev', 'u2']) { sh(repo, 'switch', '-q', b); commit(repo, 'base.txt', b); }
  const { ok, ids, config } = await setup(repo);
  assert.equal((await ok('runSequence', { repoId: ids[0], steps: seq })).status, 'conflict');
  const again = testApi({ config: new Config(config.file) });
  assert.equal(await again.refused('runSequence', { repoId: ids[0], steps: seq }), 'UNFINISHED');
  assert.equal((await again.ok('resolve', { repoId: ids[0] })).status, 'resolving');
  assert.equal((await again.ok('readRepo', { repoId: ids[0] })).run?.status, 'resolving');
  await ok('abortRun', { repoId: ids[0] });
});
test('readRepo adds sequence previews; a missing folder can be located again', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'x', '1');
  const { ok, ids, config } = await setup(repo);
  await ok('saveSequences', { repoId: ids[0], sequences: [{ name: 'S', steps: seq }] });
  assert.equal((await ok('readRepo', { repoId: ids[0] })).previews?.[0][0].count, 1);
  config.data.repos[ids[0]].path = path.join(repo, 'moved-away');
  assert.equal((await ok('readRepo', { repoId: ids[0] })).state, 'missing');
});
test('diffs are only served for files git reports as changed', async () => {
  const repo = makeRepo(); write(repo, 'n.txt', 'hello'); const { ok, refused, ids } = await setup(repo);
  assert.match((await ok('fileDiff', { repoId: ids[0], path: 'n.txt' })).text, /hello/);
  assert.ok(await refused('fileDiff', { repoId: ids[0], path: '../../secret' }));
});
test('branches pushed some other way are no longer offered by Push merged', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); sh(repo, 'switch', '-q', 'dev'); commit(repo, 'x', '1');
  const { ok, ids, config } = await setup(repo);
  await ok('runSequence', { repoId: ids[0], steps: seq });
  assert.deepEqual((await ok('readRepo', { repoId: ids[0] })).run?.changed, ['u2']);
  sh(repo, 'push', '-q', 'origin', 'u2');
  assert.equal((await ok('readRepo', { repoId: ids[0] })).run, null);
  assert.equal(config.data.runs[ids[0]], undefined);
});
test('changing or importing preferences tells the window to apply them', async () => {
  const applied: string[] = [];
  const file = path.join(tempDir(), 'in.json'); fs.writeFileSync(file, JSON.stringify({ workspaces: [], repos: {}, prefs: { theme: 'light' } }));
  const { ok } = testApi({ dialogs: { openFile: async () => file }, onPrefs: (p) => { applied.push(p.theme); } });
  await ok('setPrefs', { prefs: { theme: 'dark' } }); await ok('importSettings', { confirmed: true });
  assert.deepEqual(applied, ['dark', 'light']);
});
test('a turned-off step into a protected branch does not ask', async () => {
  const { repo } = makeRemoteSetup(['dev', 'u2']); const { ok, ids } = await setup(repo);
  const r = await ok('runSequence', { repoId: ids[0], steps: [seq[0], { from: 'refs/heads/dev', into: 'refs/heads/main', off: true }] });
  assert.equal(r.status, 'done');
});
test('choosing a sequence is saved with the repo; an unknown one is ignored', async () => {
  const { ok, config, ids } = await setup(makeRepo());
  await ok('saveSequences', { repoId: ids[0], sequences: [{ name: 'A', steps: seq }, { name: 'B', steps: seq }] });
  const b = config.repo(ids[0]).sequences[1].id;
  await ok('chooseSequence', { repoId: ids[0], sequence: b });
  assert.equal(config.repo(ids[0]).sequence, b);
  await ok('chooseSequence', { repoId: ids[0], sequence: 'ghost' });
  assert.equal(config.repo(ids[0]).sequence, undefined);
});
