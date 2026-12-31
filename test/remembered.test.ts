import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, readOk, sh, step, testApi, read, write } from './helpers';

const board = async (convert: string) => {
  const repo = makeRepo(); sh(repo, 'config', 'core.autocrlf', convert); const eol = convert === 'true' ? '\r\n' : '\n';
  const put = (text: string, message: string) => { write(repo, 'f', text.replaceAll('\n', eol)); sh(repo, 'add', 'f'); sh(repo, 'commit', '-qm', message); };
  put('a\nb\nc\n', 'f'); sh(repo, 'branch', 'u2'); sh(repo, 'switch', '-qc', 'dev'); put('a\nDEV\nc\n', 'dev'); sh(repo, 'switch', '-q', 'u2'); put('a\nU2\nc\n', 'u2');
  const t = testApi(); const ws = await t.ok('addWorkspace', { name: 'W' }); await t.ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(t.config.data.repos);
  const start = async () => { assert.equal((await t.ok('runSequence', { repoId, steps: [step('dev', 'u2')] })).status, 'conflict'); return t.ok('resolve', { repoId }); };
  const fix = async (text: string) => { write(repo, 'f', text.replaceAll('\n', eol)); await t.ok('markResolved', { repoId, paths: ['f'] }); await t.ok('continueRun', { repoId }); };
  const back = () => t.ok('undo', { repoId, confirmed: true });
  return { ...t, repo, repoId, start, fix, back, text: () => read(repo, 'f').replaceAll('\r', '') };
};
for (const convert of ['false', 'true']) {
  test(`a fix is filled in next time but stays a conflict to check, and can be forgotten (autocrlf ${convert})`, async () => {
    const b = await board(convert);
    assert.deepEqual((await b.start()).remembered, []); assert.match(b.text(), /<<<<<<</); await b.fix('a\nBOTH\nc\n'); await b.back();
    assert.deepEqual((await b.start()).remembered, ['f']); assert.equal(b.text(), 'a\nBOTH\nc\n'); assert.equal((await readOk(b.repo)).changes[0].kind, 'conflict');
    assert.match((await b.asks('startOver', { repoId: b.repoId, path: 'f' })).message, /“f”/); assert.equal(b.text(), 'a\nBOTH\nc\n');
    await b.ok('startOver', { repoId: b.repoId, path: 'f', confirmed: true }); assert.match(b.text(), /<<<<<<<[\s\S]*U2[\s\S]*DEV[\s\S]*>>>>>>>/); assert.deepEqual(b.config.data.runs[b.repoId].remembered, []);
    await b.fix('a\nBETTER\nc\n'); await b.back();
    assert.deepEqual((await b.start()).remembered, ['f']); assert.equal(b.text(), 'a\nBETTER\nc\n');
  });
}
test('it stays off where the user turned it off, and no repo setting is changed', async () => {
  const b = await board('false'); const before = sh(b.repo, 'config', '--local', '--list'); await b.start(); assert.equal(sh(b.repo, 'config', '--local', '--list'), before); await b.ok('abortRun', { repoId: b.repoId });
  const c = await board('false'); sh(c.repo, 'config', 'rerere.enabled', 'false'); await c.start(); await c.fix('a\nBOTH\nc\n'); await c.back(); assert.deepEqual((await c.start()).remembered, []); assert.match(c.text(), /<<<<<<</);
});
