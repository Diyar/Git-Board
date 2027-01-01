import fs from 'node:fs';
import path from 'node:path';
import { git, GitError } from './run';
import { splitBlocks } from './blocks';
import { imagesOf } from './images';
import type { Branch, Change, ChangeKind, Commit, CommitDetail, CommitFile, Diff, DiffHow, Head, Operation, Ref, RemoteBranch, RepoRead, RepoUnusable, Stash } from '../../shared/types';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_DIFF = 400_000;
const quiet = { quiet: true };
const nul = (text: string) => text.split('\0').filter((x) => x !== '');

const readRefs = async (repo: string): Promise<Ref[]> => {
  const fields = ['refname', 'objectname', 'upstream:short', 'upstream', 'upstream:track,nobracket', 'committerdate:iso-strict', 'HEAD', 'worktreepath', 'symref', 'subject'];
  const { stdout } = await git(repo, ['for-each-ref', '--sort=-committerdate',
    `--format=${fields.map((f) => `%(${f})`).join('%00')}`, 'refs/heads', 'refs/remotes'], quiet);
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [ref, oid, upstream, upstreamRef, track, date, head, worktree, symref, ...subject] = line.split('\0');
    return {
      ref, oid, upstream: upstream || null, upstreamRef: upstreamRef || null, date, symref, subject: subject.join(' '),
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0), behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
      gone: track === 'gone', current: head === '*', worktree: worktree || null,
    };
  });
};

const KINDS: Partial<Record<string, ChangeKind>> = { M: 'modified', T: 'modified', A: 'new', D: 'deleted', R: 'renamed', C: 'new' };
const parseStatus = (stdout: string) => {
  const head: Head = { branch: null, detached: false, unborn: false, oid: null };
  const changes: Change[] = [];
  const parts = stdout.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (line.startsWith('# branch.oid ')) { head.oid = line.slice(13); head.unborn = head.oid === '(initial)'; }
    else if (line.startsWith('# branch.head ')) { const b = line.slice(14); if (b === '(detached)') head.detached = true; else head.branch = b; }
    else if (line.startsWith('? ')) changes.push({ path: line.slice(2), kind: 'new', untracked: true, staged: false });
    else if (line.startsWith('u ')) changes.push({ path: line.split(' ').slice(10).join(' '), kind: 'conflict', staged: false });
    else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const f = line.split(' ');
      const [x, y] = f[1];
      const change: Change = { path: f.slice(line[0] === '1' ? 8 : 9).join(' '), staged: x !== '.', kind: y === 'D' ? 'deleted' : KINDS[x !== '.' ? x : y] ?? 'modified' };
      if (line[0] === '2') change.from = parts[++i];
      if (change.kind === 'new' && change.from) delete change.from; // a copy leaves its source alone
      changes.push(change);
    }
  }
  return { head, changes };
};

const readOperation = (gitDir: string): Operation | null => {
  const has = (f: string) => fs.existsSync(path.join(gitDir, f));
  if (has('MERGE_HEAD')) return 'merge';
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase';
  if (has('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (has('REVERT_HEAD')) return 'revert';
  return null;
};
const gitDirOf = async (repo: string) => (await git(repo, ['rev-parse', '--absolute-git-dir'], quiet)).stdout.trim();

/** Everything the board shows for one repo. A missing folder is a state, not an error. */
const readRepo = async (repo: string): Promise<RepoRead | RepoUnusable> => {
  if (!fs.existsSync(repo)) return { state: 'missing' };
  let gitDir: string;
  try { gitDir = await gitDirOf(repo); } catch (e) {
    if (!(e instanceof GitError) || e.code === 'NO_GIT') throw e;
    return { state: 'not-a-repo', message: e.message };
  }
  const [refs, status, remotes, stashList] = await Promise.all([
    readRefs(repo),
    git(repo, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'], quiet),
    git(repo, ['remote'], quiet),
    stashes(repo),
  ]);
  const remoteNames = remotes.stdout.split('\n').map((x) => x.trim()).filter(Boolean);
  const defaultBranches: Record<string, string> = {};
  const branches: Branch[] = [];
  const remoteBranches: RemoteBranch[] = [];
  for (const r of refs) {
    if (r.ref.startsWith('refs/heads/')) { branches.push({ ...r, name: r.ref.slice(11) }); continue; }
    const name = r.ref.slice(13);
    const remote = remoteNames.filter((x) => name.startsWith(`${x}/`)).sort((a, b) => b.length - a.length)[0] ?? name.split('/')[0];
    const short = name.slice(remote.length + 1);
    if (r.symref) { if (short === 'HEAD') defaultBranches[remote] = r.symref.slice(`refs/remotes/${remote}/`.length); continue; }
    remoteBranches.push({ ...r, name, remote, short });
  }
  return { state: 'ok', ...parseStatus(status.stdout), branches, remoteBranches, remotes: remoteNames, defaultBranches, stashes: stashList, operation: readOperation(gitDir), hasSubmodules: fs.existsSync(path.join(repo, '.gitmodules')) };
};

const asDiff = (text: string): Diff => ({ text: text.slice(0, MAX_DIFF), truncated: text.length > MAX_DIFF });
/** Fixed options, so the user's own diff settings can't change what is read back as a patch. */
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color', '-U3', '--src-prefix=a/', '--dst-prefix=b/'];
/** What the user asked to see differently. Parts of a file are only chosen from the plain diff. */
const asked = ({ noSpace, more }: DiffHow = {}) => [...(noSpace ? ['--ignore-all-space'] : []), ...(more ? ['--unified=25'] : [])];
/** The whole diff of an edited file, for committing parts of it. */
const plainDiff = async (repo: string, file: string) => (await git(repo, ['--literal-pathspecs', 'diff', ...PLAIN, 'HEAD', '--', file], quiet)).stdout;
const fileDiff = async (repo: string, change: Change, how?: DiffHow): Promise<Diff> => {
  const [diff, images] = await Promise.all([textDiff(repo, change, how), imagesOf(repo, change.path, { before: 'HEAD', from: change.from })]);
  return { ...diff, ...(images && { images }) };
};
const textDiff = async (repo: string, change: Change, how?: DiffHow): Promise<Diff> => {
  if (change.untracked) {
    const r = await git(repo, ['diff', '--no-index', '--no-ext-diff', '--', '/dev/null', change.path], { ...quiet, okCodes: [0, 1] });
    return asDiff(r.stdout);
  }
  if (change.kind === 'conflict') return asDiff((await git(repo, ['--literal-pathspecs', 'diff', '--no-ext-diff', ...asked(how), '--', change.path], quiet)).stdout);
  const born = await git(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { ...quiet, okCodes: [0, 1] });
  if (change.kind === 'modified' && !change.from && !born.exitCode && !asked(how).length) {
    const text = await plainDiff(repo, change.path);
    const { blocks } = splitBlocks(text);
    // Text that isn't UTF-8 can't be written back unharmed, so it can only be committed whole.
    const changed = blocks.reduce((sum, b) => sum + b.text.split('\n').filter((l) => /^[+-]/.test(l)).length, 0);
    const divisible = text.length <= MAX_DIFF && changed > 1 && !text.includes('\uFFFD');
    return { ...asDiff(text), ...(divisible && { blocks: blocks.map((b) => b.id) }) };
  }
  const paths = [change.path, change.from].filter((p) => p !== undefined);
  return asDiff((await git(repo, ['--literal-pathspecs', 'diff', '--no-ext-diff', '-M', ...asked(how), born.exitCode ? EMPTY_TREE : 'HEAD', '--', ...paths], quiet)).stdout);
};

const commitOf = async (repo: string, ref: string) =>
  (await git(repo, ['rev-parse', '-q', '--verify', '--end-of-options', `${ref}^{commit}`], { ...quiet, okCodes: [0, 1] })).stdout.trim();
/** Runs git log. `input` holds commit ids to start from, one per line, which may be too many for a command line. */
const listCommits = async (repo: string, args: string[], input?: string, files: string[] = []): Promise<Commit[]> => {
  const { stdout } = await git(repo, ['log', '-z', '--format=%H%x1f%P%x1f%an%x1f%cI%x1f%s', ...args, ...(input === undefined ? [] : ['--stdin']), '--', ...files], { ...quiet, input });
  return nul(stdout).map((row) => {
    const [oid, parents, author, date, ...subject] = row.split('\x1f');
    return { oid, parents: parents.split(' ').filter(Boolean), author, date, subject: subject.join(' ') };
  });
};
/**
 * Commits of a branch, newest first, or of every branch with ref 'all'. With `notIn`, only those that branch
 * doesn't have yet. `search` finds words in the message, or one commit by its id.
 */
const log = async (repo: string, ref: string, { skip = 0, limit = 50, notIn, search = '' }: { skip?: number; limit?: number; notIn?: string; search?: string } = {}): Promise<Commit[]> => {
  const all = ref === 'all';
  const [tip, base] = await Promise.all([all ? 'all' : commitOf(repo, ref), notIn && commitOf(repo, notIn)]);
  if (!tip || (notIn && !base)) return [];
  const words = search.trim();
  let range = [...(all ? ['--branches', '--remotes'] : [tip]), ...(base ? [`^${base}`] : [])];
  let find = words ? ['--fixed-strings', '--regexp-ignore-case', `--grep=${words}`] : [];
  if (/^[0-9a-f]{6,64}$/i.test(words)) {
    const one = await commitOf(repo, words);
    const inside = one && (all || (await git(repo, ['merge-base', '--is-ancestor', one, tip], { ...quiet, okCodes: [0, 1] })).exitCode === 0);
    if (inside) { range = ['--no-walk', one]; find = []; if (skip) return []; }
  }
  return listCommits(repo, [`--skip=${Number(skip)}`, `--max-count=${Number(limit)}`, ...find, ...range]);
};
/** Reads the output of `--name-status -z`. */
const parseNames = (stdout: string): CommitFile[] => {
  const parts = nul(stdout);
  const files: CommitFile[] = [];
  for (let i = 0; i < parts.length;) {
    const kind = parts[i++][0];
    const from = kind === 'R' || kind === 'C' ? parts[i++] : undefined;
    files.push({ kind: KINDS[kind] ?? 'modified', path: parts[i++], from });
  }
  return files;
};
const SHOW = ['show', '--no-ext-diff', '--diff-merges=first-parent', '--format='];
const commitDetail = async (repo: string, oid: string): Promise<CommitDetail> => {
  const [body, names] = await Promise.all([
    git(repo, ['show', '-s', '--format=%B', oid], quiet),
    git(repo, [...SHOW, '-M', '--name-status', '-z', oid], quiet),
  ]);
  return { message: body.stdout.trim(), files: parseNames(names.stdout) };
};
const commitDiff = async (repo: string, oid: string, file: string, from?: string, how?: DiffHow): Promise<Diff> => {
  const [text, images] = await Promise.all([git(repo, ['--literal-pathspecs', ...SHOW, '-M', ...asked(how), oid, '--', ...[file, from].filter((p) => p !== undefined)], quiet), imagesOf(repo, file, { before: `${oid}^`, after: oid, from })]);
  return { ...asDiff(text.stdout), ...(images && { images }) };
};

const stashes = async (repo: string): Promise<Stash[]> => {
  const { stdout } = await git(repo, ['stash', 'list', '-z', '--format=%H%x1f%cI%x1f%gs'], quiet);
  return nul(stdout).map((row, index) => {
    const [oid, date, ...message] = row.split('\x1f');
    return { index, oid, date, message: message.join(' ') };
  });
};
const stashDiff = async (repo: string, { oid }: { oid: string }, how?: DiffHow) =>
  asDiff((await git(repo, ['stash', 'show', '-p', '--include-untracked', '--no-ext-diff', ...asked(how), oid], quiet)).stdout);

export { readRepo, readRefs, gitDirOf, readOperation, EMPTY_TREE, asDiff, asked, parseNames, plainDiff, fileDiff, listCommits, commitOf, log, commitDetail, commitDiff, stashes, stashDiff };
