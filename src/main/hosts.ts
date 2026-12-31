import { git, fail } from './git/run';
import { azureRepo, isGitHub, isGitLab, parse } from './pull-request';
import type { PullRequest } from '../shared/types';

/** Asks GitHub, GitLab or Azure DevOps for the open pull requests of a repo. Only reads. */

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
  return isGitLab(host) ? { host: 'gitlab' as const, name: 'GitLab', login: { host, path: at.path } } : null;
};
export const isKnownHost = (address: string) => !!kindOf(address);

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
  return pick(answer?.data) ?? fail('NO_LOGIN', `${name} didn't show the pull requests of this repo to the sign-in git uses.`);
};
const oneOf = <T extends string>(value: unknown, by: Record<string, T>, otherwise: T): T => by[String(value).toUpperCase()] ?? otherwise;

const GITHUB = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{
number title url isDraft isCrossRepository headRefName baseRefName reviewDecision commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}`;
const GITLAB = `query($path:ID!){project(fullPath:$path){mergeRequests(state:opened,first:100,sort:UPDATED_DESC){nodes{
iid title webUrl draft sourceBranch targetBranch sourceProjectId targetProjectId approved approvedBy{nodes{username}} headPipeline{status}}}}}`;
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241';

const fromGitHub = async (host: string, path: string, { login, request = fetch }: Asked): Promise<PullRequest[]> => {
  const [owner, name] = path.split('/');
  const url = host === 'github.com' ? 'https://api.github.com/graphql' : `https://${host}/api/graphql`;
  const nodes: Json[] = await graph(request, 'GitHub', url, login, GITHUB, { owner, name }, (d) => d?.repository?.pullRequests?.nodes);
  return nodes.filter((n) => n && !n.isCrossRepository).map((n) => ({
    number: n.number, title: n.title, url: n.url, draft: !!n.isDraft, branch: n.headRefName, into: n.baseRefName,
    checks: oneOf(n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state, { SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'running', EXPECTED: 'running' }, 'none'),
    review: oneOf(n.reviewDecision, { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'waiting' }, 'none'),
  }));
};
const fromGitLab = async (host: string, path: string, { login, request = fetch }: Asked): Promise<PullRequest[]> => {
  const nodes: Json[] = await graph(request, 'GitLab', `https://${host}/api/graphql`, login, GITLAB, { path }, (d) => d?.project?.mergeRequests?.nodes);
  return nodes.filter((n) => n && n.sourceProjectId === n.targetProjectId).map((n) => ({
    number: Number(n.iid), title: n.title, url: n.webUrl, draft: !!n.draft, branch: n.sourceBranch, into: n.targetBranch,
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
  const wanted: Json[] = list.value.filter((p: Json) => !p.forkSource && branches.includes(short(p.sourceRefName)));
  return Promise.all(wanted.map(async (p): Promise<PullRequest> => {
    const votes: number[] = (p.reviewers ?? []).map((r: Json) => r.vote ?? 0);
    // Builds are policies of the target branch, and a second question per pull request. Without an answer they are simply not shown.
    const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${p.repository?.project?.id}/${p.pullRequestId}`);
    const policies = await get(`policy/evaluations?artifactId=${artifact}&api-version=7.1-preview.1`).catch(() => null);
    const builds: string[] = (policies?.value ?? []).filter((e: Json) => e.configuration?.type?.id === BUILD_POLICY && e.configuration?.isEnabled !== false && e.status !== 'notApplicable').map((e: Json) => e.status);
    return {
      number: p.pullRequestId, title: p.title, url: `${web}/pullrequest/${p.pullRequestId}`, draft: !!p.isDraft, branch: short(p.sourceRefName), into: short(p.targetRefName),
      checks: builds.some((s) => s === 'rejected' || s === 'broken') ? 'failing' : builds.some((s) => s === 'running' || s === 'queued') ? 'running' : builds.length ? 'passing' : 'none',
      review: votes.some((v) => v < 0) ? 'changes' : votes.some((v) => v >= 5) ? 'approved' : votes.length ? 'waiting' : 'none',
    };
  }));
};

/** Open pull requests from one of `branches`, which are names in this repo. Those from forks are left out. */
export const pullRequests = async (asked: Asked): Promise<PullRequest[]> => {
  const kind = kindOf(asked.address) ?? fail('NO_HOST', 'Git Board can read pull requests from GitHub, GitLab and Azure DevOps. This remote is somewhere else.');
  const found = kind.host === 'azure' ? await fromAzure(kind.azure, asked)
    : await (kind.host === 'github' ? fromGitHub : fromGitLab)(kind.login.host, kind.login.path, asked);
  return found.filter((p) => asked.branches.includes(p.branch) && /^https:\/\//.test(p.url));
};
