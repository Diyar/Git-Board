import { git, fail } from './run';
import { listCommits, parseNames, readRefs, EMPTY_TREE } from './read';
import { isPrivateFile, looksSecret } from '../ai/privacy';
import type { Target } from './actions';
import type { PushPreview, PushWarning } from '../../shared/types';

const quiet = { quiet: true };
const SHOWN = 100;
const SCANNED = 300;

/** Looks through every commit going out, because something added and removed again would still be sent. */
const problemsIn = async (repo: string, range: string[]) => {
  const { stdout } = await git(repo, ['log', '-p', '-U0', `--max-count=${SCANNED}`, '--no-merges', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '--format=', ...range, '--'], quiet);
  const found = new Map<string, PushWarning>();
  const add = (path: string, text: string) => { if (path) found.set(`${path}\0${text}`, { path, text }); };
  let file = '';
  let inHeader = true;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('diff --git ')) { inHeader = true; file = ''; continue; }
    if (inHeader) {
      if (line.startsWith('+++ ') && line !== '+++ /dev/null') {
        file = line.slice(4).replace(/\t$/, '').replace(/^"?b\//, '').replace(/"$/, '');
        if (isPrivateFile(file)) add(file, 'This kind of file often holds passwords or keys');
      } else if (line.startsWith('@@')) inHeader = false;
      continue;
    }
    if (line[0] !== '+') continue;
    if (/^\+(<{7}|>{7}) /.test(line)) add(file, 'Conflict markers were left in');
    else if (looksSecret(line.slice(1), file)) add(file, 'Looks like it contains a password or key');
  }
  return [...found.values()];
};

/** What pushing a branch would send, compared with the last fetch. */
export const pushPreview = async (repo: Target, branch: string): Promise<PushPreview> => {
  if (!repo.remote) return fail('NO_REMOTE', 'This repo has no remote to push to.');
  const refs = await readRefs(repo.path);
  const tip = refs.find((r) => r.ref === `refs/heads/${branch}`)?.oid ?? fail('NO_BRANCH', `There is no local branch named “${branch}”.`);
  const copy = refs.find((r) => r.ref === `refs/remotes/${repo.remote}/${branch}`)?.oid;
  const range = copy ? [tip, `^${copy}`] : [tip, '--not', `--remotes=${repo.remote}`];
  const fresh = [tip, '--not', `--remotes=${repo.remote}`]; // what no branch on the remote has yet
  const others = refs.filter((r) => r.ref.startsWith(`refs/remotes/${repo.remote}/`) && !r.symref).map((r) => r.oid);
  const start = async (from: string[]) => (from.length ? (await git(repo.path, ['merge-base', tip, ...from], { ...quiet, okCodes: [0, 1] })).stdout.trim() : '') || EMPTY_TREE;
  const count = async (r: string[]) => Number((await git(repo.path, ['rev-list', '--count', ...r, '--'], quiet)).stdout);
  const [commits, total, behind, names, warnings] = await Promise.all([
    listCommits(repo.path, [`--max-count=${SHOWN}`, ...range]), count(range), copy ? count([copy, `^${tip}`]) : 0,
    start(copy ? [copy] : others.slice(0, 200)).then((base) => git(repo.path, ['diff', '--no-ext-diff', '-M', '--name-status', '-z', base, tip, '--'], quiet)),
    problemsIn(repo.path, fresh),
  ]);
  return { branch, isNew: !copy, commits, count: total, behind, files: parseNames(names.stdout), warnings };
};
