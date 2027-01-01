import { git, fail } from './git/run';
import { azureRepo, isGitHub, isGitLab, parse } from './pull-request';
import type { PullRequest } from '../shared/types';

/** Asks GitHub, GitLab, Azure DevOps or Bitbucket for the open pull requests of a repo. Only reads. */

export interface Login { username: string; password: string }
export type Request = typeof fetch;
interface Asked { address: string; login: Login; branches: string[]; request?: Request }
type Json = any; // answers of three different services; each reader below takes only what it needs

const TIMEOUT = 20_000;
const kindOf = (address: string) => {
  const at = parse(address.trim());
  if (!at) return null;
  const azure = azureRepo(at);
  if (azure) return { host: 'azure' as const, name: 'Azure DevOps', login: { host: azure.host, path: azure.web.replace(/^https:\/\/[^/]+\//, '') }, azure };
  const host = at.host.replace(/^(ssh|altssh)\.(github|gitlab)\.com$/, '$2.com'); // git over port 443 has its own address
  if (isGitHub(host)) return { host: 'github' as const, name: 'GitHub', login: { host, path: at.path } };
  if (isGitLab(host)) return { host: 'gitlab' as const, name: 'GitLab', login: { host, path: at.path } };
  return /^(altssh\.)?bitbucket\.org$/.test(host) ? { host: 'bitbucket' as const, name: 'Bitbucket', login: { host: 'bitbucket.org', path: at.path } } : null;
};
export const isKnownHost = (address: string) => !!kindOf(address);

/** Where a host keeps the commits of a pull request, so that one from a fork can be fetched too. Not every host does. */
export const requestRef = (address: string, number: number) => {
  const host = kindOf(address)?.host;
  return !Number.isInteger(number) ? null : host === 'github' ? `refs/pull/${number}/head` : host === 'gitlab' ? `refs/merge-requests/${number}/head` : null;
};

/** The sign-in git already has for this address. Never asks the user, and never leaves the main process. */
export const loginFor = async (repo: string, address: string): Promise<Login | null> => {
  const kind = kindOf(address);
  if (!kind) return null;
  let out: string;
  try {
    out = (await git(repo, ['-c', 'core.askPass=', 'credential', 'fill'], { quiet: true, timeout: TIMEOUT, input: `protocol=https\nhost=${kind.login.host}\npath=${kind.login.path}\n\n`,
      env: { GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' } })).stdout;
  } catch { return null; }
  const field = (name: string) => out.split(/\r?\n/).find((l) => l.startsWith(`${name}=`))?.slice(name.length + 1);
  const password = field('password');
  return password ? { username: field('username') ?? '', password } : null;
};

const ask = async (request: Request, name: string, url: string, auth: string, body?: object): Promise<Json> => {
  let r: Response;
  try {
    r = await request(url, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
      headers: { authorization: auth, accept: 'application/json', 'user-agent': 'Git-Board', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  } catch { return fail('NO_ANSWER', `${name} could not be reached.`); }
  // Azure DevOps answers a missing sign-in with a page or a redirect to one.
  if ([203, 301, 302, 303, 307, 401, 403, 404].includes(r.status)) fail('NO_LOGIN', `${name} didn't accept the sign-in git uses for this repo, or it may not read pull requests.`);
  if (!r.ok) fail('NO_ANSWER', `${name} answered with an error (${r.status}).`);
  try { return await r.json(); } catch { return fail('NO_ANSWER', `${name} gave an answer Git Board doesn't understand.`); }
};
const graph = async (request: Request, name: string, url: string, login: Login, query: string, variables: object, pick: (data: Json) => Json) => {
  const answer = await ask(request, name, url, `Bearer ${login.password}`, { query, variables });
  return (pick(answer?.data) && answer.data) ?? fail('NO_LOGIN', `${name} didn't show the pull requests of this repo to the sign-in git uses.`);
};
const oneOf = <T extends string>(value: unknown, by: Record<string, T>, otherwise: T): T => by[String(value).toUpperCase()] ?? otherwise;

/** From a fork, the branch gets a name that no branch of this repo can have. */
const branchOf = (name: string, isFork: boolean) => (isFork ? `fork:${name}` : name);

const GITHUB = `query($owner:String!,$name:String!){viewer{login} repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{
number title url isDraft isCrossRepository headRefName baseRefName reviewDecision reviewRequests(first:30){nodes{requestedReviewer{... on User{login}}}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}`;
const GITLAB = `query($path:ID!){currentUser{username} project(fullPath:$path){mergeRequests(state:opened,first:100,sort:UPDATED_DESC){nodes{
iid title webUrl draft sourceBranch targetBranch sourceProjectId targetProjectId reviewers{nodes{username}} approved approvedBy{nodes{username}} headPipeline{status}}}}}`;
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241';

const fromGitHub = async (host: string, path: string, { login, request = fetch }: Asked): Promise<PullRequest[]> => {
  const [owner, name] = path.split('/');
  const url = host === 'github.com' ? 'https://api.github.com/graphql' : `https://${host}/api/graphql`;
  const data = await graph(request, 'GitHub', url, login, GITHUB, { owner, name }, (d) => d?.repository?.pullRequests?.nodes);
  const me = data.viewer?.login;
  return (data.repository.pullRequests.nodes as Json[]).filter((n) => n).map((n) => ({
    ...(me && n.reviewRequests?.nodes?.some((r: Json) => r?.requestedReviewer?.login === me) && { forMe: true as const }),
    number: n.number, title: n.title, url: n.url, draft: !!n.isDraft, branch: branchOf(n.headRefName, !!n.isCrossRepository), into: n.baseRefName,
    checks: oneOf(n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state, { SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'running', EXPECTED: 'running' }, 'none'),
    review: oneOf(n.reviewDecision, { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'waiting' }, 'none'),
  }));
};
const fromGitLab = async (host: string, path: string, { login, request = fetch }: Asked): Promise<PullRequest[]> => {
  const data = await graph(request, 'GitLab', `https://${host}/api/graphql`, login, GITLAB, { path }, (d) => d?.project?.mergeRequests?.nodes);
  const me = data.currentUser?.username;
  const has = (list: Json) => !!me && !!list?.nodes?.some((u: Json) => u?.username === me);
  return (data.project.mergeRequests.nodes as Json[]).filter((n) => n).map((n) => ({
    ...(has(n.reviewers) && !has(n.approvedBy) && { forMe: true as const }),
    number: Number(n.iid), title: n.title, url: n.webUrl, draft: !!n.draft, branch: branchOf(n.sourceBranch, n.sourceProjectId !== n.targetProjectId), into: n.targetBranch,
    checks: oneOf(n.headPipeline?.status, { SUCCESS: 'passing', FAILED: 'failing', RUNNING: 'running', PENDING: 'running', CREATED: 'running', PREPARING: 'running', WAITING_FOR_RESOURCE: 'running', WAITING_FOR_CALLBACK: 'running', SCHEDULED: 'running' }, 'none'),
    // GitLab also calls it approved when nobody has to approve.
    review: !n.approved ? 'waiting' : n.approvedBy?.nodes?.length ? 'approved' : 'none',
  }));
};
const fromAzure = async (azure: NonNullable<ReturnType<typeof azureRepo>>, { login, branches, request = fetch }: Asked): Promise<PullRequest[]> => {
  const { organisation, project, repo, web } = azure;
  const base = `https://dev.azure.com/${organisation}/${project}/_apis`;
  // Git keeps either a personal token, which goes in as a password, or one from a browser sign-in.
  const auth = /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(login.password) ? `Bearer ${login.password}` : `Basic ${Buffer.from(`:${login.password}`).toString('base64')}`;
  const get = (path: string) => ask(request, 'Azure DevOps', `${base}/${path}`, auth);
  const short = (ref: string) => String(ref).replace(/^refs\/heads\//, '');
  const list = await get(`git/repositories/${repo}/pullrequests?searchCriteria.status=active&$top=100&api-version=7.1`);
  if (!Array.isArray(list?.value)) return fail('NO_ANSWER', "Azure DevOps gave an answer Git Board doesn't understand.");
  // Who the sign-in belongs to is a question of its own. Without an answer, requests for a review are simply not shown.
  const me = list.value.length ? (await ask(request, 'Azure DevOps', `https://dev.azure.com/${organisation}/_apis/connectionData`, auth).catch(() => null))?.authenticatedUser?.id : undefined;
  const forMe = (p: Json) => !!me && (p.reviewers ?? []).some((r: Json) => r.id === me && !r.vote);
  const wanted: Json[] = list.value.filter((p: Json) => forMe(p) || (!p.forkSource && branches.includes(short(p.sourceRefName))));
  return Promise.all(wanted.map(async (p): Promise<PullRequest> => {
    const votes: number[] = (p.reviewers ?? []).map((r: Json) => r.vote ?? 0);
    // Builds are policies of the target branch, and a second question per pull request. Without an answer they are simply not shown.
    const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${p.repository?.project?.id}/${p.pullRequestId}`);
    const policies = await get(`policy/evaluations?artifactId=${artifact}&api-version=7.1-preview.1`).catch(() => null);
    const builds: string[] = (policies?.value ?? []).filter((e: Json) => e.configuration?.type?.id === BUILD_POLICY && e.configuration?.isEnabled !== false && e.status !== 'notApplicable').map((e: Json) => e.status);
    return {
      ...(forMe(p) && { forMe: true as const }),
      number: p.pullRequestId, title: p.title, url: `${web}/pullrequest/${p.pullRequestId}`, draft: !!p.isDraft, branch: branchOf(short(p.sourceRefName), !!p.forkSource), into: short(p.targetRefName),
      checks: builds.some((s) => s === 'rejected' || s === 'broken') ? 'failing' : builds.some((s) => s === 'running' || s === 'queued') ? 'running' : builds.length ? 'passing' : 'none',
      review: votes.some((v) => v < 0) ? 'changes' : votes.some((v) => v >= 5) ? 'approved' : votes.length ? 'waiting' : 'none',
    };
  }));
};

const fromBitbucket = async (path: string, { login, branches, request = fetch }: Asked): Promise<PullRequest[]> => {
  const base = `https://api.bitbucket.org/2.0`;
  // A browser sign-in gives git a token for this made-up user name. Anything else goes in as a user name and password.
  const auth = login.username === 'x-token-auth' ? `Bearer ${login.password}` : `Basic ${Buffer.from(`${login.username}:${login.password}`).toString('base64')}`;
  const get = (place: string) => ask(request, 'Bitbucket', `${base}/${place}`, auth);
  const list = await get(`repositories/${path}/pullrequests?state=OPEN&pagelen=50&fields=%2Bvalues.participants`);
  if (!Array.isArray(list?.values)) return fail('NO_ANSWER', "Bitbucket gave an answer Git Board doesn't understand.");
  const me = list.values.length ? (await get('user').catch(() => null))?.uuid : undefined;
  const reviewers = (p: Json): Json[] => (p.participants ?? []).filter((x: Json) => x.role === 'REVIEWER');
  const forMe = (p: Json) => !!me && reviewers(p).some((x) => x.user?.uuid === me && !x.state);
  const isFork = (p: Json) => p.source?.repository?.full_name !== p.destination?.repository?.full_name;
  const wanted: Json[] = list.values.filter((p: Json) => forMe(p) || (!isFork(p) && branches.includes(p.source?.branch?.name)));
  return Promise.all(wanted.map(async (p): Promise<PullRequest> => {
    const builds: string[] = ((await get(`repositories/${path}/pullrequests/${p.id}/statuses?pagelen=50`).catch(() => null))?.values ?? []).map((s: Json) => s.state);
    const states = (p.participants ?? []).map((x: Json) => x.state);
    return {
      ...(forMe(p) && { forMe: true as const }),
      number: p.id, title: p.title, url: p.links?.html?.href ?? '', draft: !!p.draft, branch: branchOf(p.source?.branch?.name, isFork(p)), into: p.destination?.branch?.name,
      checks: builds.some((s) => s === 'FAILED' || s === 'STOPPED') ? 'failing' : builds.includes('INPROGRESS') ? 'running' : builds.length ? 'passing' : 'none',
      review: states.includes('changes_requested') ? 'changes' : states.includes('approved') ? 'approved' : reviewers(p).length ? 'waiting' : 'none',
    };
  }));
};

/** Open pull requests from one of `branches`, which are names in this repo, and those the user was asked to review. */
export const pullRequests = async (asked: Asked): Promise<PullRequest[]> => {
  const kind = kindOf(asked.address) ?? fail('NO_HOST', 'Git Board can read pull requests from GitHub, GitLab, Azure DevOps and Bitbucket. This remote is somewhere else.');
  const found = kind.host === 'azure' ? await fromAzure(kind.azure, asked) : kind.host === 'bitbucket' ? await fromBitbucket(kind.login.path, asked)
    : await (kind.host === 'github' ? fromGitHub : fromGitLab)(kind.login.host, kind.login.path, asked);
  return found.filter((p) => (p.forMe || asked.branches.includes(p.branch)) && /^https:\/\//.test(p.url));
};
