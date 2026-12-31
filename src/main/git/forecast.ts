import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git } from './run';
import { readRefs } from './read';
import type { Step, StepForecast } from '../../shared/types';

const cache = new Map<string, StepForecast[]>();

/** A place for git to put the results of trial merges, so the repo itself never grows from looking ahead. */
const withScratch = async <T>(repo: string, work: (env: Record<string, string>) => Promise<T>) => {
  const objects = (await git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'], { quiet: true })).stdout.trim();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-board-'));
  try {
    return await work({ GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
      GIT_AUTHOR_NAME: 'forecast', GIT_AUTHOR_EMAIL: 'forecast', GIT_COMMITTER_NAME: 'forecast', GIT_COMMITTER_EMAIL: 'forecast' });
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
};

/**
 * Plays merge steps through without changing anything. Per step: the files that would conflict,
 * or null when it can't be known because a branch is missing or an earlier step would stop.
 */
const forecast = async (repo: string, steps: Step[]): Promise<StepForecast[]> => {
  const refs = await readRefs(repo);
  const oidOf = (name: string | null) => refs.find((r) => r.ref === name)?.oid;
  const tips = new Map<string, string | null>();
  for (const name of new Set(steps.filter((s) => !s.off).flatMap((s) => [s.from, s.into]))) {
    const ref = refs.find((r) => r.ref === name);
    // A run first catches up branches that are only behind, so judge them as they will be then.
    tips.set(name, ref ? (ref.behind && !ref.ahead && !ref.gone && oidOf(ref.upstreamRef)) || ref.oid : null);
  }
  const key = JSON.stringify([repo, steps.map((s) => [s.from, s.into, !!s.off]), [...tips.values()]]);
  const known = cache.get(key);
  if (known) return known;

  const result = await withScratch(repo, async (env) => {
    const ask = (args: string[], okCodes = [0, 1]) => git(repo, args, { quiet: true, okCodes, env });
    const contains = async (a: string, b: string) => (await ask(['merge-base', '--is-ancestor', b, a])).exitCode === 0;
    const out: StepForecast[] = [];
    for (const { from, into, off } of steps) {
      if (off) { out.push({ files: [] }); continue; }
      const a = tips.get(from);
      const b = tips.get(into);
      if (!a || !b) { out.push(null); tips.set(into, null); continue; }
      if (await contains(b, a)) { out.push({ files: [] }); continue; }
      if (await contains(a, b)) { out.push({ files: [] }); tips.set(into, a); continue; }
      const merged = await ask(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', b, a]);
      const [tree, ...files] = merged.stdout.split('\0').filter(Boolean);
      if (merged.exitCode === 1) { out.push({ files: [...new Set(files)] }); tips.set(into, null); continue; }
      out.push({ files: [] });
      tips.set(into, (await ask(['commit-tree', '-p', b, '-p', a, '-m', 'forecast', tree], [0])).stdout.trim());
    }
    return out;
  });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
};
export { forecast, withScratch };
