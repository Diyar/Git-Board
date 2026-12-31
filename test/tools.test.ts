import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeRemoteSetup, code, commit, sh, testApi, write } from './helpers';
import { pullRequestUrl } from '../src/main/pull-request';
import { findEditor, findUnixEditor } from '../src/main/open';
import { myWork } from '../src/main/git/my-work';

test('pull request pages of the known hosts, from any kind of address, without the user name or password', () => {
  const azure = 'https://dev.azure.com/Org/My%20Project/_git/Repo/pullrequestcreate?sourceRef=fix%2Fa%26b&targetRef=main';
  for (const r of ['https://dev.azure.com/Org/My%20Project/_git/Repo', 'https://me:secret@dev.azure.com/Org/My%20Project/_git/Repo', 'git@ssh.dev.azure.com:v3/Org/My%20Project/Repo'])
    assert.equal(pullRequestUrl(r, 'fix/a&b', 'main'), azure);
  assert.equal(pullRequestUrl('https://org.visualstudio.com/P/_git/R', 'a', 'b'), 'https://org.visualstudio.com/P/_git/R/pullrequestcreate?sourceRef=a&targetRef=b');
  for (const r of ['https://github.com/o/r.git', 'git@github.com:o/r.git', 'ssh://git@github.com:22/o/r.git']) assert.equal(pullRequestUrl(r, 'fix/x', 'main'), 'https://github.com/o/r/compare/main...fix/x?expand=1');
  assert.equal(pullRequestUrl('https://gitlab.com/g/s/r.git', 'a', 'b'), 'https://gitlab.com/g/s/r/-/merge_requests/new?merge_request%5Bsource_branch%5D=a&merge_request%5Btarget_branch%5D=b');
  assert.equal(pullRequestUrl('git@bitbucket.org:o/r.git', 'a', 'b'), 'https://bitbucket.org/o/r/pull-requests/new?source=a&dest=b');
  for (const r of ['C:\\repos\\bare', '/srv/git/r.git', '../r', 'https://example.com/o/r', '', 'https://notgithub.com/o/r']) assert.equal(pullRequestUrl(r, 'a', 'b'), null, r);
});
test('the pull request page opens only for branches that are on the remote', async () => {
  const { repo } = makeRemoteSetup(['dev']); sh(repo, 'branch', 'local-only'); const opened: string[] = [];
  const { ok, refused, config } = testApi({ dialogs: { openLink: (u) => { opened.push(u); } } }); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const [repoId] = Object.keys(config.data.repos); const ask = { repoId, from: 'dev', into: 'main' };
  assert.equal(await refused('openPullRequest', ask), 'NO_HOST');
  sh(repo, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  assert.equal(await refused('openPullRequest', { ...ask, from: 'local-only' }), 'NO_BRANCH'); assert.equal(await refused('openPullRequest', { ...ask, into: 'dev' }), 'SAME');
  await ok('openPullRequest', ask); assert.deepEqual(opened, ['https://github.com/o/r/compare/main...dev?expand=1']);
});
const windowsOnly = { skip: process.platform !== 'win32' && 'uses Windows paths' };
test('finds the editor beside its command on the PATH, or where it is usually installed', windowsOnly, () => {
  const bin = path.join('D:', 'Tools', 'VS', 'bin'); const has = (...files: string[]) => ({ exists: (f: string) => files.includes(f) });
  assert.equal(findEditor('vscode', { PATH: bin }, has(path.join(bin, 'code.cmd'), path.join('D:', 'Tools', 'VS', 'Code.exe'))), path.join('D:', 'Tools', 'VS', 'Code.exe'));
  const local = path.join('C:', 'L'); const env = { LOCALAPPDATA: local };
  for (const exe of [path.join(local, 'Programs', 'cursor', 'Cursor.exe'), path.join(local, 'Programs', 'cursor', 'Grok Build.exe'), path.join(local, 'Programs', 'Grok Build', 'Grok Build.exe')]) assert.equal(findEditor('cursor', env, has(exe)), exe);
  assert.equal(findEditor('vscode', env, has(path.join(local, 'Programs', 'cursor', 'Cursor.exe'))), null);
});
test('an editor under an unknown name is found through its Start Menu entry, but the grok terminal command is not taken for it', windowsOnly, () => {
  const menu = path.join('C:', 'R', 'Microsoft', 'Windows', 'Start Menu', 'Programs'); const link = path.join(menu, 'Grok Build', 'Grok Build.lnk'); const exe = path.join('C:', 'New Place', 'Whatever.exe');
  const find = (target: string | null, ...files: string[]) => findEditor('cursor', { APPDATA: path.join('C:', 'R'), PATH: path.join('C:', 'bin') }, { exists: (f) => files.includes(f), targetOf: () => target });
  assert.equal(find(exe, link, exe), exe); assert.equal(find(exe, link), null); assert.equal(find(null, link), null);
  assert.equal(find(null, path.join('C:', 'bin', 'grok.exe'), path.join('C:', 'bin', 'grok.cmd')), null);
});
test('outside Windows the editor is found in its Mac app or on the PATH, never relative to a repo', () => {
  const find = (editor: 'vscode' | 'cursor', mac: boolean, ...files: string[]) => findUnixEditor(editor, { HOME: '/home/me', PATH: '.:bin:/opt/tools' }, mac, (f) => files.includes(f));
  const app = (name: string, command: string) => `/home/me/Applications/${name}.app/Contents/Resources/app/bin/${command}`;
  assert.equal(find('vscode', true, app('Visual Studio Code', 'code'), '/opt/tools/code'), app('Visual Studio Code', 'code'));
  assert.equal(find('cursor', true, app('Cursor', 'cursor')), app('Cursor', 'cursor'));
  assert.equal(find('vscode', false, app('Visual Studio Code', 'code'), '/opt/tools/code'), '/opt/tools/code');
  assert.equal(find('vscode', false, '/snap/bin/code'), '/snap/bin/code');
  assert.equal(find('vscode', false, './code', 'bin/code'), null);
});
test('only files with changes can be opened, and notifications follow the setting', async () => {
  const { repo } = makeRemoteSetup(); write(repo, 'n', '1'); sh(repo, 'rm', '-q', 'base.txt'); const seen: unknown[] = [];
  const { ok, refused, config } = testApi({ dialogs: { openEditor: async (...a) => { seen.push(a[2]); }, notify: (t) => { seen.push(t); } } }); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] });
  const [repoId] = Object.keys(config.data.repos);
  await ok('openEditor', { repoId }); await ok('openEditor', { repoId, path: 'n' });
  for (const p of ['../../x', 'base.txt']) assert.equal(await refused('openEditor', { repoId, path: p }), 'NO_FILE');
  await ok('notify', { title: 'A', body: '' }); await ok('setPrefs', { prefs: { notify: false } }); await ok('notify', { title: 'B', body: '' });
  assert.deepEqual(seen, [undefined, 'n', 'A']);
});
test('my work lists my own commits once, without merges, others or older ones', async () => {
  const { repo } = makeRemoteSetup(['dev']); const old = '2020-01-01T10:00:00Z';
  write(repo, 'o', '1'); sh(repo, 'add', 'o'); sh(repo, 'commit', '-qm', 'Old', `--date=${old}`);
  commit(repo, 'a', '1', 'Mine'); write(repo, 't', '1'); sh(repo, 'add', 't'); sh(repo, '-c', 'user.email=mate@example.invalid', 'commit', '-qm', 'Theirs');
  sh(repo, 'switch', '-q', 'dev'); commit(repo, 'd', '1', 'On dev'); sh(repo, 'cherry-pick', 'main~1'); sh(repo, 'merge', '-q', '--no-edit', 'main');
  const since = new Date(Date.now() - 86_400_000).toISOString();
  assert.deepEqual((await myWork(repo, since)).map((c) => c.subject).filter((s) => s !== 'Base').sort(), ['Mine', 'On dev']);
  await assert.rejects(myWork(repo, 'nonsense'), code('BAD_DATE'));
});
