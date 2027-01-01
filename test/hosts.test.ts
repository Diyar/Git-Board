import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, sh, tempDir, testApi, code } from './helpers';
import { loginFor, pullRequests, type Request } from '../src/main/hosts';
import { commitUrl } from '../src/main/pull-request';

const login = { username: 'me', password: 'token-1' };
/** Answers by the first part of an address that fits, and keeps what was asked. */
const fake = (answers: Record<string, unknown>) => {
  const seen: { url: string; auth: string; body: any }[] = [];
  const request = (async (url: string, o: RequestInit) => {
    seen.push({ url, auth: (o.headers as Record<string, string>).authorization, body: o.body && JSON.parse(String(o.body)) });
    const key = Object.keys(answers).find((k) => url.startsWith(k)); if (!key) throw new Error(`Nothing for ${url}`);
    const a = answers[key]; return typeof a === 'number' ? new Response('', { status: a }) : Response.json(a);
  }) as unknown as Request;
  return { seen, request };
};
const short = (list: { number: number; checks: string; review: string }[]) => list.map((p) => [p.number, p.checks, p.review]);

test('GitHub: builds and reviews of the local branches, without forks', async () => {
  const pr = (number: number, headRefName: string, state: string | null, reviewDecision: string | null, x = {}) => ({ number, title: 'T', url: `https://github.com/o/r/pull/${number}`, isDraft: false, isCrossRepository: false, headRefName, baseRefName: 'main', reviewDecision, commits: { nodes: [{ commit: { statusCheckRollup: state && { state } } }] }, ...x });
  const { seen, request } = fake({ 'https://api.github.com/graphql': { data: { repository: { pullRequests: { nodes: [pr(1, 'a', 'SUCCESS', 'APPROVED'), pr(2, 'b', 'FAILURE', 'CHANGES_REQUESTED'), pr(3, 'a', null, null), pr(4, 'a', 'SUCCESS', null, { isCrossRepository: true }), pr(5, 'theirs', 'PENDING', null)] } } } } });
  for (const address of ['https://github.com/o/r.git', 'git@github.com:o/r.git', 'ssh://git@ssh.github.com:443/o/r.git']) assert.deepEqual(short(await pullRequests({ address, login, branches: ['a', 'b'], request })), [[1, 'passing', 'approved'], [2, 'failing', 'changes'], [3, 'none', 'none']]);
  assert.equal(seen[0].auth, 'Bearer token-1'); assert.deepEqual(seen[0].body.variables, { owner: 'o', name: 'r' });
});
test('GitLab: nobody having to approve is not an approval', async () => {
  const mr = (iid: string, status: string, approved: boolean, by: string[], source = 1) => ({ iid, title: 'T', webUrl: 'https://gitlab.com/x', draft: false, sourceBranch: 'a', targetBranch: 'main', sourceProjectId: source, targetProjectId: 1, approved, approvedBy: { nodes: by.map((username) => ({ username })) }, headPipeline: { status } });
  const { seen, request } = fake({ 'https://gitlab.com/api/graphql': { data: { project: { mergeRequests: { nodes: [mr('1', 'SUCCESS', true, []), mr('2', 'RUNNING', true, ['x']), mr('3', 'FAILED', false, []), mr('4', 'SUCCESS', true, [], 2)] } } } } });
  assert.deepEqual(short(await pullRequests({ address: 'https://gitlab.com/g/s/r.git', login, branches: ['a'], request })), [[1, 'passing', 'none'], [2, 'running', 'approved'], [3, 'failing', 'waiting']]);
  assert.deepEqual(seen[0].body.variables, { path: 'g/s/r' });
});
test('Azure DevOps: votes and build policies, for either kind of sign-in', async () => {
  const pr = (pullRequestId: number, votes: number[], x = {}) => ({ pullRequestId, title: 'T', isDraft: false, sourceRefName: 'refs/heads/a', targetRefName: 'refs/heads/main', reviewers: votes.map((vote) => ({ vote })), repository: { project: { id: 'pid' } }, ...x });
  const type = { id: '0609b952-1397-4640-95ec-e00a01b2c241' }; const api = 'https://dev.azure.com/org/My%20P/_apis';
  const { seen, request } = fake({ [`${api}/git/repositories/r/pullrequests`]: { value: [pr(1, [10, 0]), pr(2, [10, -5]), pr(3, [], { forkSource: {} })] }, [`${api}/policy/evaluations`]: { value: [{ status: 'approved', configuration: { type } }, { status: 'running', configuration: { type } }, { status: 'rejected', configuration: { type: { id: 'reviewers' } } }] } });
  const list = await pullRequests({ address: 'https://me@dev.azure.com/org/My%20P/_git/r', login, branches: ['a'], request });
  assert.deepEqual(short(list), [[1, 'running', 'approved'], [2, 'running', 'changes']]); assert.equal(list[0].url, 'https://dev.azure.com/org/My%20P/_git/r/pullrequest/1');
  assert.equal(seen[0].auth, `Basic ${Buffer.from(':token-1').toString('base64')}`);
  await pullRequests({ address: 'git@ssh.dev.azure.com:v3/org/My%20P/r', login: { username: '', password: 'eyJa.eyJb.c' }, branches: [], request }); assert.equal(seen.at(-1)!.auth, 'Bearer eyJa.eyJb.c');
});
test('a refused sign-in and other failures are explained without the token', async () => {
  for (const [answer, expected] of [[401, 'NO_LOGIN'], [302, 'NO_LOGIN'], [500, 'NO_ANSWER'], [{ data: { repository: null } }, 'NO_LOGIN']] as const) {
    await assert.rejects(pullRequests({ address: 'https://github.com/o/r', login, branches: ['a'], ...fake({ 'https://api.github.com': answer }) }), (e: Error) => code(expected)(e) && !e.message.includes('token-1'));
  }
  await assert.rejects(pullRequests({ address: 'https://example.com/o/r', login, branches: [], ...fake({}) }), code('NO_HOST'));
});
test('commit pages', () => {
  const id = 'a'.repeat(40);
  for (const [a, url] of [['git@github.com:o/r.git', 'https://github.com/o/r/commit/'], ['https://gitlab.com/g/s/r', 'https://gitlab.com/g/s/r/-/commit/'], ['https://bitbucket.org/o/r.git', 'https://bitbucket.org/o/r/commits/'], ['git@ssh.dev.azure.com:v3/o/p/r', 'https://dev.azure.com/o/p/_git/r/commit/'], ['https://o.visualstudio.com/r/_git/r', 'https://o.visualstudio.com/r/_git/r/commit/']]) assert.equal(commitUrl(a, id), url + id);
  assert.equal(commitUrl('C:\\repos\\r', id), null);
});
test('off until turned on, uses the sign-in git has, and only opens pages the host named', async () => {
  const repo = makeRepo(); sh(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  const store = path.join(tempDir(), 'saved'); fs.writeFileSync(store, 'https://me:token-1@github.com\n'); sh(repo, 'config', 'credential.helper', `store --file="${store.replaceAll('\\', '/')}"`);
  const node = { number: 7, title: 'T', url: 'https://github.com/o/r/pull/7', isDraft: false, isCrossRepository: false, headRefName: 'main', baseRefName: 'x', reviewDecision: null, commits: { nodes: [] } };
  const { seen, request } = fake({ 'https://api.github.com': { data: { repository: { pullRequests: { nodes: [node] } } } } }); const opened: string[] = [];
  const { ok, refused, config } = testApi({ request, dialogs: { openLink: (u) => { opened.push(u); } } }); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
  assert.deepEqual(await ok('pullRequests', { repoId }), { status: 'off' }); assert.equal(seen.length, 0);
  await ok('setPrefs', { prefs: { pullRequests: true } }); const r = await ok('pullRequests', { repoId });
  assert.equal(r.status === 'ok' && r.list[0].number, 7); assert.equal(seen[0].auth, 'Bearer token-1'); assert.ok(!JSON.stringify(r).includes('token-1'));
  await ok('showPullRequest', { repoId, number: 7 }); assert.deepEqual(opened, [node.url]); assert.equal(await refused('showPullRequest', { repoId, number: 8 }), 'NO_PAGE');
  assert.equal(await refused('openCommit', { repoId, oid: sh(repo, 'rev-parse', 'HEAD') }), 'NOT_PUSHED');
  sh(repo, 'config', 'credential.helper', ''); assert.equal(await loginFor(repo, 'https://github.com/o/r.git'), null); assert.equal((await ok('pullRequests', { repoId })).status, 'problem');
});
test('pull requests the user was asked to review are shown too, also from forks', async () => {
  const gh = (number: number, login: string, x = {}) => ({ number, title: 'T', url: 'https://github.com/o/r/pull/1', headRefName: 'a', baseRefName: 'main', isCrossRepository: false, reviewRequests: { nodes: [{ requestedReviewer: { login } }, { requestedReviewer: {} }] }, ...x });
  const github = fake({ 'https://api.github.com/graphql': { data: { viewer: { login: 'me' }, repository: { pullRequests: { nodes: [gh(1, 'me', { headRefName: 'theirs' }), gh(2, 'me', { isCrossRepository: true }), gh(3, 'you', { headRefName: 'theirs' }), gh(4, 'you')] } } } } });
  assert.deepEqual((await pullRequests({ address: 'https://github.com/o/r', login, branches: ['a'], ...github })).map((p) => [p.number, p.branch, !!p.forMe]), [[1, 'theirs', true], [2, 'fork:a', true], [4, 'a', false]]);
  const gl = (iid: string, by: string[]) => ({ iid, webUrl: 'https://gitlab.com/x', sourceBranch: 'b', sourceProjectId: 1, targetProjectId: 1, reviewers: { nodes: [{ username: 'me' }] }, approvedBy: { nodes: by.map((username) => ({ username })) } });
  const gitlab = fake({ 'https://gitlab.com/api/graphql': { data: { currentUser: { username: 'me' }, project: { mergeRequests: { nodes: [gl('1', []), gl('2', ['me'])] } } } } });
  assert.deepEqual((await pullRequests({ address: 'https://gitlab.com/g/r', login, branches: [], ...gitlab })).map((p) => p.number), [1]);
  const az = (pullRequestId: number, vote: number) => ({ pullRequestId, sourceRefName: 'refs/heads/b', targetRefName: 'refs/heads/main', reviewers: [{ id: 'me', vote }] });
  const azure = fake({ 'https://dev.azure.com/o/_apis/connectionData': { authenticatedUser: { id: 'me' } }, 'https://dev.azure.com/o/p/_apis/git': { value: [az(1, 0), az(2, 10)] } });
  assert.deepEqual((await pullRequests({ address: 'https://dev.azure.com/o/p/_git/r', login, branches: [], ...azure })).map((p) => [p.number, p.forMe]), [[1, true]]);
});
test('Bitbucket: builds, reviews and either kind of sign-in', async () => {
  const pr = (id: number, name: string, people: [string, string | null][], from = 'o/r') => ({ id, title: 'T', links: { html: { href: `https://bitbucket.org/o/r/pull-requests/${id}` } }, source: { branch: { name }, repository: { full_name: from } }, destination: { branch: { name: 'main' }, repository: { full_name: 'o/r' } }, participants: people.map(([uuid, state]) => ({ role: 'REVIEWER', state, user: { uuid } })) });
  const base = 'https://api.bitbucket.org/2.0'; const { seen, request } = fake({ [`${base}/repositories/o/r/pullrequests/1/`]: { values: [{ state: 'SUCCESSFUL' }, { state: 'FAILED' }] }, [`${base}/repositories/o/r/pullrequests/2/`]: 403, [`${base}/repositories/o/r/pullrequests?`]: { values: [pr(1, 'a', [['x', 'approved']]), pr(2, 'b', [['me', null]]), pr(3, 'a', [], 'fork/r'), pr(4, 'c', [])] }, [`${base}/user`]: { uuid: 'me' } });
  const list = await pullRequests({ address: 'git@bitbucket.org:o/r.git', login, branches: ['a'], request }); assert.deepEqual(short(list), [[1, 'failing', 'approved'], [2, 'none', 'waiting']]); assert.deepEqual(list.map((p) => !!p.forMe), [false, true]);
  assert.equal(seen[0].auth, `Basic ${Buffer.from('me:token-1').toString('base64')}`); await pullRequests({ address: 'https://bitbucket.org/o/r', login: { username: 'x-token-auth', password: 't' }, branches: [], request }); assert.equal(seen.at(-1)!.auth, 'Bearer t');
});
