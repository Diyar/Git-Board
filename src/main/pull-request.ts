/** Works out where a git host creates pull requests. Only builds the address; nothing is sent. */

export const parse = (remote: string): { host: string; path: string } | null => {
  const clean = (p: string) => p.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const web = /^(?:https?|ssh):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(remote);
  const short = /^(?:[^/@\s]+@)?([^/:\s]{2,}):(?!\/\/)(.+)$/.exec(remote); // git@host:owner/repo, not C:\folder
  const found = web ?? short;
  return found ? { host: found[1].toLowerCase(), path: clean(found[2]) } : null;
};
const encoded = (path: string) => path.split('/').map((p) => { try { return encodeURIComponent(decodeURIComponent(p)); } catch { return encodeURIComponent(p); } }).join('/');

interface AzureRepo { host: string; organisation: string; project: string; repo: string; web: string }
/** The parts of an Azure DevOps address, still encoded, or null when it is somewhere else. */
export const azureRepo = (at: { host: string; path: string }): AzureRepo | null => {
  const { host } = at;
  const parts = encoded(at.path).split('/');
  if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
    const [, organisation, project, repo] = parts; // v3/org/project/repo
    return repo ? { host: 'dev.azure.com', organisation, project, repo, web: `https://dev.azure.com/${organisation}/${project}/_git/${repo}` } : null;
  }
  const cloud = host === 'dev.azure.com';
  const git = parts.indexOf('_git');
  if (!(cloud || host.endsWith('.visualstudio.com')) || git < 0 || !parts[git + 1]) return null;
  const repo = parts[git + 1];
  const organisation = cloud ? parts[0] : host.split('.')[0];
  const project = git > (cloud ? 1 : 0) && parts[git - 1] !== 'DefaultCollection' ? parts[git - 1] : repo; // left out when it has the same name
  return { host, organisation, project, repo, web: `https://${host}/${parts.join('/')}` };
};
export const isGitHub = (host: string) => /(^|\.)github\./.test(host);
export const isGitLab = (host: string) => /(^|\.)gitlab\./.test(host);

/** The page of one commit, or null for a host this doesn't know. */
export const commitUrl = (remote: string, oid: string): string | null => {
  const at = parse(remote.trim());
  if (!at) return null;
  const azure = azureRepo(at);
  if (azure) return `${azure.web}/commit/${oid}`;
  const base = `https://${at.host}/${encoded(at.path)}`;
  if (isGitHub(at.host)) return `${base}/commit/${oid}`;
  if (isGitLab(at.host)) return `${base}/-/commit/${oid}`;
  return at.host === 'bitbucket.org' ? `${base}/commits/${oid}` : null;
};

/** The page for a new pull request with both branches filled in, or null for a host this doesn't know. */
export const pullRequestUrl = (remote: string, from: string, into: string, title = '', body = ''): string | null => {
  const at = parse(remote.trim());
  if (!at) return null;
  const { host } = at;
  const path = encoded(at.path);
  const [a, b] = [encodeURIComponent(from), encodeURIComponent(into)];
  const azure = azureRepo(at);
  if (azure) return `${azure.web}/pullrequestcreate?sourceRef=${a}&targetRef=${b}`;
  if (isGitHub(host)) return `https://${host}/${path}/compare/${encoded(into)}...${encoded(from)}?expand=1${title && `&title=${encodeURIComponent(title)}`}${body && `&body=${encodeURIComponent(body)}`}`;
  if (isGitLab(host)) return `https://${host}/${path}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${a}&merge_request%5Btarget_branch%5D=${b}${title && `&merge_request%5Btitle%5D=${encodeURIComponent(title)}`}${body && `&merge_request%5Bdescription%5D=${encodeURIComponent(body)}`}`;
  if (host === 'bitbucket.org') return `https://${host}/${path}/pull-requests/new?source=${a}&dest=${b}`;
  return null;
};

/** A page that lists the pull requests of a branch. It can be linked to before there is one, because it finds them when it is opened. */
export const requestsUrl = (remote: string, branch: string): string | null => {
  const at = parse(remote.trim());
  if (!at) return null;
  const azure = azureRepo(at);
  if (azure) return `${azure.web}/pullrequests?_a=active`;
  const base = `https://${at.host}/${encoded(at.path)}`;
  if (isGitHub(at.host)) return `${base}/pulls?q=${encodeURIComponent(`is:pr head:${branch}`)}`;
  if (isGitLab(at.host)) return `${base}/-/merge_requests?scope=all&state=all&source_branch=${encodeURIComponent(branch)}`;
  return at.host === 'bitbucket.org' ? `${base}/pull-requests/` : null;
};
/** The description of one of several pull requests that belong together, with links to the others. */
export const describeTogether = (body: string, others: { name: string; url: string }[]) => [body.trim(), others.length && `Belongs together with:\n${others.map((o) => `- [${o.name.replace(/[[\]\\]/g, '\\$&')}](${o.url.replace(/\)/g, '%29')})`).join('\n')}`].filter(Boolean).join('\n\n');
