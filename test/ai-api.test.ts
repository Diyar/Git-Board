import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeRepo, testApi, sh, commit, write, read } from './helpers';
import { startFakeAi, type Replier } from './fake-ai';
import { createProviders } from '../src/main/ai/providers';
const closers: (() => void)[] = []; after(() => closers.forEach((c) => c()));
const setup = async (repo: string, reply: Replier) => {
  const ai = await startFakeAi(reply); closers.push(ai.close);
  const { ok, refused, config } = testApi({ providers: createProviders({ endpoints: ai.endpoints }) });
  const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  await ok('setAi', { provider: 'openai' }); await ok('setAiKey', { provider: 'openai', key: 'test-key-123' });
  return { ai, refused, ok, config, repoId: config.workspace(ws.id).repoIds[0] };
};
const conflicted = () => {
  const repo = makeRepo(); commit(repo, 'f.txt', 'a\nb\nc\nd\ne\nf\ng\nh\n');
  sh(repo, 'switch', '-q', '-c', 'b'); commit(repo, 'f.txt', 'a\nB2\nc\nd\ne\nf\ng\nH2\n', 'Their change');
  sh(repo, 'switch', '-q', 'main'); commit(repo, 'f.txt', 'a\nB1\nc\nd\ne\nf\ng\nH1\n', 'My change');
  assert.throws(() => sh(repo, 'merge', 'b')); return repo;
};
const fixes = (...texts: string[]) => JSON.stringify({ resolutions: texts.map((text, i) => ({ id: i + 1, text, note: 'why', sure: i === 0 })) });

test('keys never reach the window or the exported settings', async () => {
  const { ok, config } = await setup(makeRepo(), () => ''); const v = await ok('getAi');
  assert.equal(v.hasKey.openai, true); assert.ok(!(JSON.stringify(v) + config.exportText() + JSON.stringify(await ok('getConfig'))).includes('test-key-123'));
});
test('commit message uses ticked files, project style and hides private files', async () => {
  const repo = makeRepo(); write(repo, 'base.txt', 'new line\n'); write(repo, '.env', 'PASSWORD=topsecret99'); write(repo, 'other.txt', 'not ticked');
  const { ok, ai, repoId } = await setup(repo, () => 'Update the base text.\n\nCo-Authored-By: Bot <b@x>\n');
  const r = await ok('suggestCommit', { repoId, paths: ['base.txt', '.env'], notes: 'my hint' });
  assert.equal(r.message, 'Update the base text.'); assert.deepEqual(r.notSent, ['.env']);
  const sent = JSON.stringify(ai.seen[0].body);
  for (const s of ['new line', 'Base', 'my hint', '.env']) assert.ok(sent.includes(s), s); for (const s of ['topsecret99', 'not ticked']) assert.ok(!sent.includes(s), s);
});
test('without a provider the reason is clear and nothing is sent', async () => {
  const repo = makeRepo(); write(repo, 'base.txt', 'x'); const { ok, refused, ai, repoId } = await setup(repo, () => 'x'); await ok('setAi', { provider: 'none' });
  assert.equal(await refused('suggestCommit', { repoId, paths: ['base.txt'] }), 'AI_OFF'); assert.equal(ai.seen.length, 0);
});
test('a suggested fix changes nothing until it is applied, then only the conflicts', async () => {
  const repo = conflicted(); const { ok, ai, repoId } = await setup(repo, () => fixes('B1+B2', 'H1+H2')); const before = read(repo, 'f.txt');
  const s = await ok('suggestFix', { repoId, path: 'f.txt' });
  assert.equal(read(repo, 'f.txt'), before); assert.equal(s.regions.length, 2);
  assert.deepEqual([s.regions[0].ours, s.regions[0].theirs, s.regions[0].base, s.regions[0].suggestion, s.regions[1].sure], ['B1\n', 'B2\n', 'b\n', 'B1+B2', false]);
  const sent = JSON.stringify(ai.seen[0].body); assert.ok(sent.includes('Their change') && sent.includes('My change'));
  await ok('applyFix', { repoId, path: 'f.txt', stamp: s.stamp, texts: ['edited by me', 'H1+H2'] });
  assert.equal(read(repo, 'f.txt'), 'a\nedited by me\nc\nd\ne\nf\ng\nH1+H2\n');
  assert.equal(sh(repo, 'diff', '--name-only', '--diff-filter=U'), ''); assert.ok(sh(repo, 'rev-parse', 'MERGE_HEAD'));
});
test('a fix is refused when the file changed meanwhile', async () => {
  const repo = conflicted(); const { ok, refused, repoId } = await setup(repo, () => fixes('1', '2')); const s = await ok('suggestFix', { repoId, path: 'f.txt' });
  write(repo, 'f.txt', `${read(repo, 'f.txt')}more\n`); assert.equal(await refused('applyFix', { repoId, path: 'f.txt', stamp: s.stamp, texts: ['1', '2'] }), 'CHANGED');
});
test('incomplete answers, private files and files without conflicts are refused', async () => {
  const repo = conflicted(); const { refused, repoId } = await setup(repo, () => fixes('only one'));
  assert.equal(await refused('suggestFix', { repoId, path: 'f.txt' }), 'AI_ANSWER'); assert.ok(await refused('suggestFix', { repoId, path: '../x' }));
});
