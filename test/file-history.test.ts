import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commit, makeRepo, sh, tempDir, testApi } from './helpers';
import { fileHistory, listFiles } from '../src/main/git/file-history';
import { startFakeAi } from './fake-ai';
import { createProviders } from '../src/main/ai/providers';

test('follows a file through a rename, with its name at the time, and pages', async () => {
  const repo = makeRepo(); commit(repo, 'old [1].txt', '1\n2\n3\n4\n', 'Add'); commit(repo, 'else', '1', 'Other'); sh(repo, 'mv', 'old [1].txt', 'جديد.txt'); sh(repo, 'commit', '-qm', 'Move'); commit(repo, 'جديد.txt', '1\n2\n3\n4\n5\n', 'Edit');
  const h = await fileHistory(repo, 'جديد.txt');
  assert.deepEqual(h.map((c) => [c.subject, c.kind, c.path, c.from]), [['Edit', 'modified', 'جديد.txt', undefined], ['Move', 'renamed', 'جديد.txt', 'old [1].txt'], ['Add', 'new', 'old [1].txt', undefined]]);
  assert.deepEqual((await fileHistory(repo, 'جديد.txt', 1, 1)).map((c) => c.subject), ['Move']); assert.deepEqual(await fileHistory(repo, 'nothing'), []);
  assert.deepEqual((await listFiles(repo)).sort(), ['base.txt', 'else', 'جديد.txt'].sort());
});
test('an empty repo has no history', async () => { const r = tempDir('e'); sh(r, 'init', '-q'); assert.deepEqual(await fileHistory(r, 'x'), []); });
test('release notes are written from commit messages only, with secrets masked', async () => {
  const repo = makeRepo(); sh(repo, 'switch', '-qc', 'dev'); commit(repo, 'code.txt', 'secret source', "Add export\n\npassword: 'abcd1234'\nCo-Authored-By: X <x@y>"); sh(repo, 'switch', '-q', 'main');
  const ai = await startFakeAi(() => '```\n- Export\n```'); try {
    const { ok, refused, config } = testApi({ providers: createProviders({ endpoints: ai.endpoints }) }); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos); const ask = { repoId, from: 'refs/heads/dev', into: 'refs/heads/main' };
    assert.equal(await refused('releaseNotes', ask), 'AI_OFF'); await ok('setAi', { provider: 'openai' }); await ok('setAiKey', { provider: 'openai', key: 'k-12345678' });
    assert.deepEqual(await ok('releaseNotes', ask), { text: '- Export' }); const sent = JSON.stringify(ai.seen[0].body); assert.ok(sent.includes('Add export')); for (const s of ['secret source', 'abcd1234', 'x@y']) assert.ok(!sent.includes(s), s);
    assert.equal(await refused('releaseNotes', { ...ask, from: ask.into, into: ask.from }), 'NOTHING');
  } finally { ai.close(); }
});
