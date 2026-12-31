import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUpdates, RELEASES, type Engine } from '../src/main/update';
import { testApi } from './helpers';
import type { UpdateState } from '../src/shared/types';

type Found = Awaited<ReturnType<Engine['checkForUpdates']>>;
const setup = (answer: () => Promise<Found>, { byHand = false, asksPassword = false } = {}) => {
  const listeners: Record<string, (data: any) => void> = {};
  const installs: boolean[][] = [];
  const seen: UpdateState[] = [];
  const engine: Engine = { autoDownload: true, autoInstallOnAppQuit: true, checkForUpdates: answer, quitAndInstall: (...args) => { installs.push(args); }, on: (name: string, fn: (data: any) => void) => { listeners[name] = fn; } };
  const updates = createUpdates({ engine, byHand, asksPassword, onState: (s) => seen.push(s) });
  return { engine, updates, seen, installs, fire: (name: string, data: unknown) => listeners[name](data) };
};
const version = (v: string, downloadPromise?: Promise<unknown>): Found => ({ isUpdateAvailable: true, updateInfo: { version: v }, downloadPromise });

test('downloads a new version, then installs it silently and opens the app again', async () => {
  let done = () => {};
  const s = setup(async () => version('2.0.0', new Promise<void>((r) => { done = r; })));
  s.updates.install();
  assert.deepEqual(s.installs, []); // nothing to install yet
  const checking = s.updates.check();
  await new Promise((r) => setImmediate(r));
  s.fire('download-progress', { percent: 41.6 });
  assert.deepEqual(s.updates.state, { status: 'downloading', version: '2.0.0', percent: 42 });
  s.updates.install();
  assert.deepEqual(s.installs, []); // half downloaded
  done();
  assert.deepEqual(await checking, { status: 'ready', version: '2.0.0' });
  s.updates.install();
  assert.deepEqual(s.installs, [[true, true]]);
  s.fire('error', new Error('No password\nstack'));
  assert.deepEqual(s.updates.state, { status: 'ready', version: '2.0.0', problem: 'No password' });
});

test('on a Mac it only says that there is a new version', async () => {
  const s = setup(async () => version('2.0.0'), { byHand: true });
  assert.equal(s.engine.autoDownload, false);
  assert.deepEqual(await s.updates.check(), { status: 'available', version: '2.0.0' });
  s.updates.install();
  assert.deepEqual(s.installs, []);
});

test('says when there is nothing new, and why a check failed', async () => {
  assert.deepEqual(await setup(async () => ({ isUpdateAvailable: false, updateInfo: { version: '1.0.0' } })).updates.check(), { status: 'latest' });
  assert.deepEqual(await setup(async () => { throw new Error('offline'); }).updates.check(), { status: 'failed', message: 'offline' });
  assert.deepEqual(await setup(async () => version('2.0.0', Promise.reject(new Error('broken file')))).updates.check(), { status: 'failed', message: 'broken file' });
});

test('checks by itself only when that is on, and stays quiet when offline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let checks = 0;
  const s = setup(async () => { checks++; throw new Error('offline'); });
  s.updates.auto(true);
  assert.equal(s.engine.autoInstallOnAppQuit, true);
  t.mock.timers.tick(10_000);
  assert.equal(checks, 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.updates.state, { status: 'idle' });
  s.updates.auto(false);
  assert.equal(s.engine.autoInstallOnAppQuit, false);
  t.mock.timers.tick(24 * 60 * 60_000);
  assert.equal(checks, 1);
});

test('never installs while quitting when that would ask for a password', () => {
  const s = setup(async () => null, { asksPassword: true });
  s.updates.auto(true);
  assert.equal(s.engine.autoInstallOnAppQuit, false);
});

test('the window can ask for updates, and a copy without them says so', async () => {
  const links: string[] = [];
  const api = testApi({ dialogs: { openLink: (url) => { links.push(url); } } });
  assert.deepEqual(await api.ok('getUpdate'), { status: 'off' });
  assert.deepEqual(await api.ok('checkUpdate'), { status: 'off' });
  await api.ok('installUpdate');
  await api.ok('openReleases');
  assert.deepEqual(links, [RELEASES]);
});
