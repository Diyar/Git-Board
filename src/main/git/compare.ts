import { git, fail } from './run';
import { asDiff, asked, listCommits, parseNames, readRefs } from './read';
import { withScratch } from './forecast';
import { imagesOf } from './images';
import type { Comparison, Diff, DiffHow } from '../../shared/types';

const quiet = { quiet: true };
const LIMIT = 200;

const tips = async (repo: string, from: string, into: string) => {
  const refs = await readRefs(repo);
  const oid = (ref: string) => refs.find((r) => r.ref === ref)?.oid ?? fail('NO_BRANCH', 'One of these branches no longer exists.');
  return [oid(from), oid(into)] as const;
};
/** The files as they would be after merging `a` into `b`. Unrelated branches are compared as they are. */
const mergedTree = async (repo: string, a: string, b: string, env: Record<string, string>) => {
  const r = await git(repo, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', b, a], { ...quiet, env, okCodes: [0, 1, 128] });
  const [tree, ...conflicts] = r.stdout.split('\0').filter(Boolean);
  return r.exitCode === 128 || !tree ? { tree: a, conflicts: [] } : { tree, conflicts: [...new Set(conflicts)] };
};

/** What `from` has that `into` doesn't: its commits, and the files that merging it would change. Nothing in the repo changes. */
export const compare = async (repo: string, from: string, into: string): Promise<Comparison> => {
  const [a, b] = await tips(repo, from, into);
  const [commits, counts, files] = await Promise.all([
    listCommits(repo, [`--max-count=${LIMIT}`, a, `^${b}`]),
    git(repo, ['rev-list', '--left-right', '--count', `${a}...${b}`], quiet),
    withScratch(repo, async (env) => {
      const { tree, conflicts } = await mergedTree(repo, a, b, env);
      const names = await git(repo, ['diff', '--no-ext-diff', '-M', '--name-status', '-z', b, tree, '--'], { ...quiet, env });
      return { files: parseNames(names.stdout), conflicts };
    }),
  ]);
  const [count, missing] = counts.stdout.trim().split(/\s+/).map(Number);
  return { commits, count, missing, ...files };
};
export const compareDiff = async (repo: string, from: string, into: string, file: string, was?: string, how?: DiffHow): Promise<Diff> => {
  const [a, b] = await tips(repo, from, into);
  const images = await imagesOf(repo, file, { before: b, after: a, from: was });
  return withScratch(repo, async (env) => {
    const { tree } = await mergedTree(repo, a, b, env);
    const diff = asDiff((await git(repo, ['--literal-pathspecs', 'diff', '--no-ext-diff', '-M', ...asked(how), b, tree, '--', ...[file, was].filter((p) => p !== undefined)], { ...quiet, env })).stdout);
    return { ...diff, ...(images && { images }) };
  });
};
