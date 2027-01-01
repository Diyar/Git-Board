import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers';
import { Config } from '../src/main/config';
const fresh = () => new Config(path.join(tempDir(), 'settings.json'));

test('starts empty and survives a reload', () => {
  const c = fresh();
  assert.deepEqual(c.data.workspaces, []);
  const w = c.addWorkspace('Shop');
  const repo = c.addRepo(w.id, { path: 'C:\\x\\shop', name: 'shop', remote: 'origin', protected: ['main'] });
  const again = new Config(c.file);
  assert.equal(again.data.repos[repo.id].name, 'shop');
  assert.equal(again.data.activeWorkspace, w.id);
});
test('one repo can be in two workspaces and is stored once', () => {
  const c = fresh(); const a = c.addWorkspace('A'); const b = c.addWorkspace('B');
  const r1 = c.addRepo(a.id, { path: 'C:\\x\\Shop', name: 'shop' });
  const r2 = c.addRepo(b.id, { path: process.platform === 'win32' ? 'c:\\x\\shop\\' : 'C:\\x\\Shop/', name: 'shop' });
  assert.equal(r1.id, r2.id);
  c.removeRepo(a.id, r1.id);
  assert.ok(c.data.repos[r1.id]);
  c.removeRepo(b.id, r1.id);
  assert.equal(c.data.repos[r1.id], undefined);
});
test('removing the active workspace selects another', () => {
  const c = fresh(); const a = c.addWorkspace('A'); const b = c.addWorkspace('B');
  c.removeWorkspace(b.id);
  assert.equal(c.data.activeWorkspace, a.id);
});
test('a damaged file is kept aside, not overwritten', () => {
  const file = path.join(tempDir(), 'settings.json');
  fs.writeFileSync(file, '{oops');
  const c = new Config(file);
  assert.deepEqual(c.data.workspaces, []);
  assert.ok(fs.readdirSync(path.dirname(file)).some((f) => f.includes('damaged')));
});
test('export then import restores workspaces but not unfinished runs', () => {
  const c = fresh(); const w = c.addWorkspace('A');
  const r = c.addRepo(w.id, { path: '/x/y', name: 'y' });
  c.setRun(r.id, { status: 'conflict', steps: [], index: 0, results: [], changed: [], message: '' });
  const text = c.exportText();
  const d = fresh(); d.importText(text);
  assert.equal(d.data.workspaces[0].name, 'A');
  assert.deepEqual(d.data.runs, {});
});
test('import rejects a file that is not Git Board settings', () => {
  const c = fresh(); c.addWorkspace('Keep');
  for (const bad of ['nope', '{}', '{"workspaces":"x","repos":{}}'])
    assert.throws(() => c.importText(bad), /not a Git Board settings file/);
  assert.equal(c.data.workspaces[0].name, 'Keep');
});
test('import drops malformed sequences and unknown repo references', () => {
  const c = fresh();
  c.importText(JSON.stringify({ workspaces: [{ id: 'w', name: 'W', repoIds: ['r', 'ghost'] }],
    repos: { r: { path: '/a', name: 'a', sequences: [{ name: 'ok', steps: [{ from: 'refs/heads/a', into: 'refs/heads/b' }, { from: 5 }] }, 3] } } }));
  assert.deepEqual(c.data.workspaces[0].repoIds, ['r']);
  assert.equal(c.data.repos.r.sequences.length, 1);
  assert.equal(c.data.repos.r.sequences[0].steps.length, 1);
});
test('preferences have defaults, merge one at a time and survive a reload', () => {
  const c = fresh();
  assert.deepEqual(c.data.prefs, { autoFetch: true, fetchMinutes: 5, theme: 'system', accent: 'blue', darkAccent: 'yellow', dark: 'black', density: 'comfortable', text: 'normal', graph: true, notify: true, tray: true, startup: false, updates: true, pushReview: 'always', pullRequests: false, editor: 'vscode', sideBySide: false, editorProgram: '' });
  c.setPrefs({ theme: 'dark' }); c.setPrefs({ fetchMinutes: 30, autoFetch: false });
  const p = new Config(c.file).data.prefs;
  assert.deepEqual([p.theme, p.fetchMinutes, p.autoFetch, p.accent], ['dark', 30, false, 'blue']);
});
test('unknown preference values are ignored', () => {
  const c = fresh(); c.setPrefs({ accent: 'violet' });
  const strange: object = { theme: 'neon', accent: 7, fetchMinutes: 0, density: null, text: 'huge', extra: 1 };
  c.setPrefs(strange);
  assert.deepEqual(c.data.prefs, { autoFetch: true, fetchMinutes: 5, theme: 'system', accent: 'violet', darkAccent: 'yellow', dark: 'black', density: 'comfortable', text: 'normal', graph: true, notify: true, tray: true, startup: false, updates: true, pushReview: 'always', pullRequests: false, editor: 'vscode', sideBySide: false, editorProgram: '' });
});
test('a turned-off step stays off after a restart; steps that are on carry no flag', () => {
  const file = path.join(tempDir(), 's.json'); const c = new Config(file); const w = c.addWorkspace('W'); const r = c.addRepo(w.id, { path: '/a', name: 'a' });
  const s = { from: 'refs/heads/a', into: 'refs/heads/b' };
  c.updateRepo(r.id, { sequences: [{ name: 'S', steps: [{ ...s, off: true }, { ...s, off: false }, { ...s, off: 'yes' }] }] });
  assert.deepEqual(new Config(file).repo(r.id).sequences[0].steps, [{ ...s, off: true }, s, s]);
});
test('a repo can move several places at once, and never past the ends', () => {
  const c = fresh(); const w = c.addWorkspace('W'); const [a, b, d] = ['/a', '/b', '/d'].map((p) => c.addRepo(w.id, { path: p }).id);
  const order = () => c.workspace(w.id).repoIds;
  c.moveRepo(w.id, a, 2); assert.deepEqual(order(), [b, d, a]);
  c.moveRepo(w.id, a, -1); assert.deepEqual(order(), [b, a, d]);
  c.moveRepo(w.id, a, 5); c.moveRepo(w.id, 'ghost', 1); assert.deepEqual(order(), [b, a, d]);
});
test('the chosen sequence is remembered, and forgotten once it is deleted', () => {
  const c = fresh(); const w = c.addWorkspace('W'); const { id } = c.addRepo(w.id, { path: '/a', name: 'a' });
  const [one, two] = ['one', 'two'].map((x) => ({ id: x, name: x, steps: [] }));
  c.updateRepo(id, { sequences: [one, two] });
  assert.equal('sequence' in c.repo(id), false);
  c.updateRepo(id, { sequence: 'two' });
  c.updateRepo(id, { sequences: [{ ...two, name: 'renamed' }, one] });
  assert.equal(new Config(c.file).repo(id).sequence, 'two');
  c.updateRepo(id, { sequences: [one] });
  assert.equal('sequence' in new Config(c.file).repo(id), false);
});
