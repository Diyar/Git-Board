/** Works out where a git host creates pull requests. Only builds the address; nothing is sent. */

const parse = (remote: string): { host: string; path: string } | null => {
  const clean = (p: string) => p.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const web = /^(?:https?|ssh):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(remote);
  const short = /^(?:[^/@\s]+@)?([^/:\s]{2,}):(?!\/\/)(.+)$/.exec(remote); // git@host:owner/repo, not C:\folder
  const found = web ?? short;
  return found ? { host: found[1].toLowerCase(), path: clean(found[2]) } : null;
};
const encoded = (path: string) => path.split('/').map((p) => { try { return encodeURIComponent(decodeURIComponent(p)); } catch { return encodeURIComponent(p); } }).join('/');

/** The page for a new pull request with both branches filled in, or null for a host this doesn't know. */
export const pullRequestUrl = (remote: string, from: string, into: string): string | null => {
  const at = parse(remote.trim());
  if (!at) return null;
  const { host } = at;
  const path = encoded(at.path);
  const [a, b] = [encodeURIComponent(from), encodeURIComponent(into)];
  const azure = (base: string) => `${base}/pullrequestcreate?sourceRef=${a}&targetRef=${b}`;
  if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
    const [, org, project, repo] = path.split('/'); // v3/org/project/repo
    return repo ? azure(`https://dev.azure.com/${org}/${project}/_git/${repo}`) : null;
  }
  if (host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) return path.includes('_git/') ? azure(`https://${host}/${path}`) : null;
  if (/(^|\.)github\./.test(host)) return `https://${host}/${path}/compare/${encoded(into)}...${encoded(from)}?expand=1`;
  if (/(^|\.)gitlab\./.test(host)) return `https://${host}/${path}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${a}&merge_request%5Btarget_branch%5D=${b}`;
  if (host === 'bitbucket.org') return `https://${host}/${path}/pull-requests/new?source=${a}&dest=${b}`;
  return null;
};
