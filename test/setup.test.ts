import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { at, code, commit, makeRepo, sh, tempDir, testApi, tip, write } from './helpers';
import { cloneSubmodules, progressOf } from '../src/main/git/clone';
import { initRepo, readSetup, setIdentity, setRemote, submodules, updateSubmodules } from '../src/main/git/setup';
import { addWorktree, removeWorktree, worktrees } from '../src/main/git/worktrees';
import { samePath } from '../src/main/config';

process.env.GIT_ALLOW_PROTOCOL = 'file:http'; // git doesn't get submodules from a folder otherwise
test('who commits are made as, for one repo only', async () => {
  const repo = makeRepo(); const R = at(repo); assert.deepEqual((await readSetup(R)).own, { name: '', email: '' });
  await setIdentity(R, { name: ' Other ', email: 'other@example.invalid' }); const now = await readSetup(R); assert.deepEqual([now.name, now.own.email], ['Other', 'other@example.invalid']);
  await setIdentity(R, { name: '', email: '' }); await setIdentity(R, { name: '', email: '' }); assert.equal((await readSetup(R)).name, 'Test User');
  await assert.rejects(setIdentity(R, { name: 'a\nb', email: '' }), code('BAD_NAME'));
});
test('the first remote that is added becomes the one of the repo; a known one gets a new address', async () => {
  const repo = makeRepo(); const { ok, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  assert.equal((await ok('setRemote', { repoId, name: 'origin', address: 'https://h/a.git' })).status, 'added'); assert.equal(config.repo(repoId).remote, 'origin');
  assert.equal((await ok('setRemote', { repoId, name: 'origin', address: 'https://h/b.git' })).status, 'changed'); assert.deepEqual((await ok('repoSetup', { repoId })).remotes, [{ name: 'origin', address: 'https://h/b.git' }]);
  for (const [n, a] of [['-x', 'https://h'], ['a b', 'https://h'], ['', 'https://h'], ['ok', '--upload-pack=x'], ['ok', '']]) await assert.rejects(setRemote(at(repo), n, a));
});
test('a new repo: in a new folder, or in one that has files already', async () => {
  const parent = tempDir('new'); const { ok, refused, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' });
  assert.equal((await ok('initRepo', { workspaceId: ws.id, folder: parent, name: 'shop' })).name, 'shop'); const [id] = Object.keys(config.data.repos);
  const state = await ok('readRepo', { repoId: id }); assert.deepEqual([state.state, state.head?.unborn, state.head?.branch], ['ok', true, 'main']);
  write(parent, 'old/mine', '1'); await initRepo(path.join(parent, 'old')); assert.ok(fs.existsSync(path.join(parent, 'old', 'mine')));
  assert.equal(await refused('initRepo', { workspaceId: ws.id, folder: parent, name: 'old' }), 'EXISTS'); for (const name of ['..', 'a/b', ' ']) await assert.rejects(initRepo(parent, name), code('BAD_NAME'));
});
test('submodules are missing after a plain clone, and can be brought in and put back', async () => {
  const inner = makeRepo(); const outer = makeRepo(); sh(outer, 'submodule', 'add', '-q', inner, 'libs/inner (x)'); sh(outer, 'commit', '-qm', 'Add');
  const dir = path.join(tempDir(), 'c'); sh(tempDir(), 'clone', '-q', outer, dir); const R = at(dir);
  assert.deepEqual((await submodules(R)).map((s) => [s.path, s.state]), [['libs/inner (x)', 'missing']]); assert.equal(await cloneSubmodules(dir), null); assert.equal((await submodules(R))[0].state, 'ok');
  commit(path.join(dir, 'libs/inner (x)'), 'n', '1'); assert.deepEqual((await submodules(R)).map((s) => [s.path, s.state]), [['libs/inner (x)', 'moved']]); await updateSubmodules(R); assert.equal((await submodules(R))[0].state, 'ok');
  fs.rmSync(dir, { recursive: true, force: true }); sh(tempDir(), 'clone', '-q', outer, dir); sh(dir, 'config', '-f', '.gitmodules', 'submodule.libs/inner (x).url', path.join(dir, 'nowhere')); assert.match(await cloneSubmodules(dir) ?? '', /\S/);
});
test('worktrees: a branch in a folder of its own, never removed with work in it', async () => {
  const repo = makeRepo(); sh(repo, 'branch', 'dev'); const parent = tempDir('trees'); const R = at(repo); const { path: place } = await addWorktree(R, 'dev', parent, 'dev tree');
  const list = await worktrees(R); assert.deepEqual(list.map((w) => [w.branch, w.main, w.here, w.missing]), [['main', true, true, false], ['dev', false, false, false]]); assert.ok(samePath(list[1].path, place));
  await assert.rejects(addWorktree(R, 'dev', parent, 'again'), code('IN_USE')); await assert.rejects(removeWorktree(R, repo), code('MAIN')); await assert.rejects(removeWorktree(R, parent), code('NO_WORKTREE'));
  write(place, 'mine', '1'); await assert.rejects(removeWorktree(R, place), code('NOT_CLEAN')); assert.ok(fs.existsSync(path.join(place, 'mine')));
  fs.rmSync(path.join(place, 'mine')); await removeWorktree(R, place); assert.ok(!fs.existsSync(place)); assert.ok(tip(repo, 'dev'));
});
/** A server that never answers. `left` waits until nobody is connected any more, because what git started must end with it. */
const silentServer = async () => {
  const open = new Set<net.Socket>(); const server = net.createServer((s) => { open.add(s); s.on('error', () => {}); s.on('close', () => open.delete(s)); s.resume(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const left = async () => { for (let i = 0; i < 50 && open.size; i++) await new Promise((r) => setTimeout(r, 100)); const still = open.size; for (const s of open) s.destroy(); server.close(); assert.equal(still, 0, 'A program that git started is still connected'); };
  return { address: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, left };
};
test('a clone that hangs can be stopped and leaves nothing behind', async () => {
  const silent = await silentServer(); const address = `${silent.address}/shop.git`; const folder = tempDir('code'); const { ok, refused } = testApi(); const ws = await ok('addWorkspace', { name: 'W' });
  const waiting = refused('cloneRepo', { workspaceId: ws.id, address, folder }); let stopped = false;
  for (let i = 0; i < 50 && !stopped; i++) { await new Promise((r) => setTimeout(r, 100)); stopped = await ok('stopClone', { address, folder }); }
  assert.ok(stopped); assert.equal(await waiting, 'STOPPED'); assert.deepEqual(fs.readdirSync(folder), []); assert.equal(await ok('stopClone', { address, folder }), false); await silent.left();
});
test('a fetch that hangs can be stopped, and the repo goes on working', async () => {
  const silent = await silentServer(); const repo = makeRepo(); sh(repo, 'remote', 'add', 'origin', `${silent.address}/x.git`);
  const { ok, refused, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  const waiting = refused('fetch', { repoId }); let stopped = false; for (let i = 0; i < 50 && !stopped; i++) { await new Promise((r) => setTimeout(r, 100)); stopped = await ok('stopAction', { repoId }); }
  assert.ok(stopped); assert.equal(await waiting, 'STOPPED'); await ok('createBranch', { repoId, name: 'after', from: 'refs/heads/main' }); await silent.left();
});
test('a removed worktree also leaves the board', async () => {
  const repo = makeRepo(); sh(repo, 'branch', 'dev'); const { ok, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  const { path: place } = await ok('addWorktree', { repoId, branch: 'dev', parent: tempDir('trees'), name: 'dev' }); await ok('addRepos', { workspaceId: ws.id, paths: [place] }); assert.equal(config.workspace(ws.id).repoIds.length, 2);
  await ok('removeWorktree', { repoId, path: place, confirmed: true }); assert.deepEqual(config.workspace(ws.id).repoIds, [repoId]);
});
test('progress is the last thing git said', () => {
  assert.equal(progressOf('remote: Counting objects:  10% (1/10)\rReceiving objects:  45% (9/20), 1.2 MiB\rReceiving objects:  50% (10/20)\r'), 'Receiving objects 50%'); assert.equal(progressOf("Cloning into 'x'...\n"), null);
});
test('a program to open files in is only chosen in a dialog, and never imported', async () => {
  const opened: unknown[] = []; const { ok, config } = testApi({ dialogs: { pickProgram: async () => 'C:/e.exe', openEditor: async (...a) => { opened.push(a); } } }); const ws = await ok('addWorkspace', { name: 'W' }); const repo = makeRepo(); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  await ok('setPrefs', { prefs: { editor: 'custom', editorProgram: 'C:/bad.exe' } }); assert.deepEqual([config.data.prefs.editor, config.data.prefs.editorProgram], ['vscode', '']);
  await ok('pickEditor'); await ok('openEditor', { repoId: Object.keys(config.data.repos)[0] }); assert.deepEqual((opened[0] as string[]).slice(0, 1).concat((opened[0] as string[])[3]), ['custom', 'C:/e.exe']);
  config.importText(JSON.stringify({ workspaces: [], repos: {}, prefs: { editor: 'custom', editorProgram: 'C:/bad.exe' } })); assert.equal(config.data.prefs.editorProgram, 'C:/e.exe');
});
