import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRemoteSetup, sh, tempDir, testApi, cipher, write } from './helpers';
import { readShared, sameAddress } from '../src/main/workspace-file';
import { describeTogether, pullRequestUrl, requestsUrl } from '../src/main/pull-request';
import { pushPreview } from '../src/main/git/push-preview';

const save = (data: unknown) => { const f = path.join(tempDir(), 'w.json'); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
test('a workspace file sets up the same repos, sequences and branches somewhere else', async () => {
  const { repo, bare } = makeRemoteSetup(['dev', 'feature'], 'company'); const file = path.join(tempDir(), 'shared.json'); const alone = makeRemoteSetup().repo; sh(alone, 'remote', 'remove', 'origin');
  const mine = testApi({ dialogs: { saveFile: async () => file } }); const ws = await mine.ok('addWorkspace', { name: 'Shop' }); await mine.ok('addRepos', { workspaceId: ws.id, paths: [repo, alone] }); const [id] = mine.config.workspace(ws.id).repoIds;
  await mine.ok('updateRepo', { repoId: id, name: 'The shop', remote: 'company', protected: ['main', 'dev'] });
  await mine.ok('saveSequences', { repoId: id, sequences: [{ name: 'Daily', steps: [{ from: 'refs/remotes/company/dev', into: 'refs/heads/dev' }, { from: 'refs/heads/dev', into: 'refs/heads/feature', off: true }] }] });
  const saved = await mine.ok('saveWorkspaceFile', { workspaceId: ws.id }); assert.equal(saved.saved, true); assert.equal(saved.without.length, 1); assert.ok(!fs.readFileSync(file, 'utf8').includes(path.basename(repo)));
  const folder = tempDir(); const theirs = testApi({ dialogs: { openFile: async () => file } }); const shared = (await theirs.ok('openWorkspaceFile'))!; assert.equal(shared.name, 'Shop');
  const ws2 = await theirs.ok('addWorkspace', { name: shared.name }); const set = () => theirs.ok('setUpRepo', { workspaceId: ws2.id, folder, repo: shared.repos[0] });
  assert.deepEqual(await set(), { name: 'The shop', problem: null, isNew: true }); const [made] = Object.values(theirs.config.data.repos);
  assert.deepEqual([made.remote, made.protected.sort()], ['origin', ['dev', 'main']]); assert.deepEqual(made.sequences[0].steps, [{ from: 'refs/remotes/origin/dev', into: 'refs/heads/dev' }, { from: 'refs/heads/dev', into: 'refs/heads/feature', off: true }]);
  assert.equal(sh(made.path, 'rev-parse', '--abbrev-ref', 'feature@{upstream}'), 'origin/feature'); assert.equal(fs.realpathSync(path.dirname(made.path)), fs.realpathSync(folder));
  assert.equal((await set()).isNew, false); assert.equal(theirs.config.workspace(ws2.id).repoIds.length, 1);
  const again = testApi(); const ws3 = await again.ok('addWorkspace', { name: 'X' }); assert.equal((await again.ok('setUpRepo', { workspaceId: ws3.id, folder, repo: shared.repos[0] })).isNew, false); assert.equal(Object.values(again.config.data.repos)[0].sequences.length, 1); assert.ok(bare);
});
test('a file that someone else made is only taken for what it should be', () => {
  for (const bad of ['{', '[]', { workspaces: [], repos: {} }]) assert.throws(() => readShared(save(bad)), code('BAD_FILE'));
  const file = (repos: unknown, version = 1) => save({ kind: 'git-board-workspace', version, name: 5, repos }); assert.throws(() => readShared(file([], 2)), code('NEWER_FILE')); assert.throws(() => readShared(file([{ address: '--upload-pack=x' }, { address: 'https://x/..' }, null])), code('EMPTY_FILE'));
  const { name, repos } = readShared(file([{ address: 'https://github.com/o/r.git', path: 'C:/x', protected: [1, 'main'], sequences: [{ name: 'S', steps: [{ from: 'refs/heads/a', into: '--x' }, { from: 'refs/heads/a', into: 'refs/heads/b' }] }, { name: 'E', steps: [] }] }]));
  assert.equal(name, 'Workspace'); assert.deepEqual(repos, [{ name: 'r', address: 'https://github.com/o/r.git', remote: 'origin', protected: ['main'], sequences: [{ name: 'S', steps: [{ from: 'refs/heads/a', into: 'refs/heads/b' }] }] }]);
});
test('the same repo is recognised over https and SSH', () => {
  assert.ok(sameAddress('https://me@github.com/O/r.git', 'git@github.com:o/r')); assert.ok(!sameAddress('https://github.com/o/r', 'https://github.com/o/r2')); assert.ok(!sameAddress('https://github.com/o/r', 'https://gitlab.com/o/r'));
});
test('pull requests get a description and links to the others', () => {
  const body = describeTogether(' Why ', [{ name: 'a[b]', url: requestsUrl('git@github.com:o/r.git', 'f/x')! }]);
  assert.equal(body, 'Why\n\nBelongs together with:\n- [a\\[b\\]](https://github.com/o/r/pulls?q=is%3Apr%20head%3Af%2Fx)'); assert.equal(describeTogether('', []), '');
  assert.equal(pullRequestUrl('https://github.com/o/r', 'a', 'b', 'T', 'x & y'), 'https://github.com/o/r/compare/b...a?expand=1&title=T&body=x%20%26%20y'); assert.match(pullRequestUrl('https://gitlab.com/o/r', 'a', 'b', '', 'D')!, /merge_request%5Bdescription%5D=D$/);
  assert.equal(requestsUrl('https://gitlab.com/o/r', 'f/x'), 'https://gitlab.com/o/r/-/merge_requests?scope=all&state=all&source_branch=f%2Fx'); assert.equal(requestsUrl('/srv/r', 'x'), null);
});
test('large files are found in any commit going out, also deleted ones, and not once they are on the remote', async () => {
  const { repo } = makeRemoteSetup(); const big = (name: string, mb: number) => { fs.writeFileSync(path.join(repo, name), ''); fs.truncateSync(path.join(repo, name), mb * 1024 * 1024); sh(repo, '-c', 'core.compression=1', 'add', name); sh(repo, 'commit', '-qm', name); };
  big('huge file.bin', 101); big('large.bin', 51); big('fine.bin', 5); sh(repo, 'rm', '-q', 'huge file.bin'); sh(repo, 'commit', '-qm', 'Gone');
  const w = (await pushPreview(at(repo, 'origin'), 'main')).warnings; assert.deepEqual(w.map((x) => [x.path, x.text.split('.')[0]]).sort(), [['huge file.bin', '101 MB'], ['large.bin', '51 MB']]); assert.match(w.find((x) => x.path === 'huge file.bin')!.text, /refuse/);
  sh(repo, 'push', '-q'); commit(repo, 'x', '1'); assert.deepEqual((await pushPreview(at(repo, 'origin'), 'main')).warnings, []);
});
test('one AI message for several repos gets every repo’s changes, and no secret files', async () => {
  const repos = [makeRemoteSetup().repo, makeRemoteSetup().repo]; write(repos[0], 'a', 'alpha\n'); write(repos[1], '.env', 'KEY=verysecret1\n'); write(repos[1], 'b', 'beta\n'); let prompt = '';
  const { ok, config } = testApi({ providers: { generate: async (r: { prompt: string }) => { prompt = r.prompt; return 'Do it'; }, listModels: async () => [] } as never }); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: repos });
  await ok('setAi', { provider: 'claude' }); await ok('setAiKey', { provider: 'claude', key: 'k' }); const ids = config.workspace(ws.id).repoIds;
  const r = await ok('suggestJoint', { repos: [{ repoId: ids[0], paths: ['a'] }, { repoId: ids[1], paths: ['.env', 'b'] }], notes: 'N' });
  assert.equal(r.message, 'Do it'); assert.ok(/alpha/.test(prompt) && /beta/.test(prompt) && !/verysecret1/.test(prompt) && /each of these repos/.test(prompt)); assert.deepEqual(r.notSent, [`${config.repo(ids[1]).name}/.env`]); assert.ok(cipher);
});
