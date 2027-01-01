import fs from 'node:fs';
import path from 'node:path';
import { git, GitError } from './run';
import type { Target } from './actions';

/** Programs of the repo that can refuse a commit or a push. */
const COMMIT = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'pre-merge-commit'];
const hasHook = async (repo: string, names: string[]) => {
  const folder = (await git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'hooks'], { quiet: true })).stdout.trim();
  if (names.some((n) => fs.existsSync(path.join(folder, n)))) return true;
  return !!(await git(repo, ['config', '--get-regexp', '^hook\\..*\\.command$'], { quiet: true, okCodes: [0, 1] })).stdout.trim();
};
const clean = (text: string) => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[^\n]*\r(?!\n)/g, '').trim();
/**
 * When a repo with hooks refuses, everything they printed is what the user needs to read. Git doesn't say whether a hook
 * or git itself refused, so the error only says that there are hooks.
 */
export const withHooks = async <T>(repo: Target, kind: 'commit' | 'push', work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (e) {
    if (!(e instanceof GitError) || e.code !== 'GIT') throw e;
    const remote = kind === 'push' && /hook declined/.test(e.stderr);
    if (!remote && !(await hasHook(repo.path, kind === 'push' ? ['pre-push'] : COMMIT))) throw e;
    throw new GitError(clean([e.stdout.trim(), e.stderr.trim()].filter(Boolean).join('\n')) || e.message, { code: 'HOOK', exitCode: e.exitCode, stdout: e.stdout, stderr: e.stderr });
  }
};
