import fs from 'node:fs/promises';
import path from 'node:path';
import { git } from './run';
import type { CommitHelp } from '../../shared/types';

const quiet = { quiet: true, okCodes: [0, 1] };
/** The commit template the repo is set up with, without its comments, and who else committed here, most active first. */
export const commitHelp = async (repo: string): Promise<CommitHelp> => {
  const [file, email, log] = await Promise.all([
    git(repo, ['config', '--type=path', '--get', 'commit.template'], quiet).then((r) => r.stdout.trim()),
    git(repo, ['config', '--get', 'user.email'], quiet).then((r) => r.stdout.trim().toLowerCase()),
    git(repo, ['log', '--branches', '--remotes', '--max-count=2000', '--format=%aN%x1f%aE', '--'], { ...quiet, okCodes: [0, 128] }).then((r) => r.stdout),
  ]);
  let template: string | null = null;
  if (file) {
    const text = await fs.readFile(path.resolve(repo, file), 'utf8').catch(() => null);
    template = text === null ? null : text.slice(0, 20_000).split(/\r?\n/).filter((l) => !l.startsWith('#')).join('\n').trim() || null;
  }
  const people = new Map<string, { name: string; email: string; count: number }>();
  for (const line of log.split('\n').filter(Boolean)) {
    const [name, address] = line.split('\x1f');
    const key = address.toLowerCase();
    if (!name || !address || key === email) continue;
    const known = people.get(key);
    if (known) known.count++; else people.set(key, { name, email: address, count: 1 });
  }
  return { template, people: [...people.values()].sort((a, b) => b.count - a.count).slice(0, 200).map(({ name, email: address }) => ({ name, email: address })) };
};
