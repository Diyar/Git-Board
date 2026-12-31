import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { git, fail } from './run';
import { parseConflicts } from '../ai/conflicts';
import type { Target } from './actions';

/**
 * Git can remember how a conflict was fixed and fill the same fix in next time (rerere). Turned on per command,
 * so no setting of the repo changes, and left off where the user turned it off.
 */
export const remembering = async (repo: Target): Promise<Record<string, string>> => {
  const { stdout } = await git(repo.path, ['config', '--type=bool', '--get', 'rerere.enabled'], { quiet: true, okCodes: [0, 1] });
  return stdout.trim() === 'false' ? {} : { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'rerere.enabled', GIT_CONFIG_VALUE_0: 'true' };
};
/** The files git says it filled in. Needs output in English. */
export const filledIn = (output: string) => [...output.matchAll(/^Resolved '(.+)' using previous resolution\.\r?$/gm)].map((m) => m[1]);

/** Git's name for a conflict: a hash of both sides of every block. Read as bytes, because that is how git reads it. */
const nameOf = (file: string) => {
  const hash = createHash('sha1');
  const blocks = parseConflicts(fs.readFileSync(file, 'latin1'));
  for (const { ours, theirs } of blocks) for (const side of [ours, theirs].sort((a, b) => Buffer.compare(Buffer.from(a, 'latin1'), Buffer.from(b, 'latin1')))) hash.update(`${side}\0`, 'latin1');
  return blocks.length ? hash.digest('hex') : null;
};
/** Brings the conflict back in one file and forgets its remembered fix. `git rerere forget` can't find it when line endings are converted, as on Windows. */
export const startOver = async (repo: Target, file: string) => {
  await git(repo.path, ['--literal-pathspecs', 'checkout', '--conflict=merge', '--', file]);
  const name = nameOf(path.join(repo.path, file)) ?? fail('NO_MARKERS', 'This conflict is not about lines of text, so there is nothing to start over.');
  const cache = (await git(repo.path, ['rev-parse', '--path-format=absolute', '--git-path', `rr-cache/${name}`], { quiet: true })).stdout.trim();
  if (fs.existsSync(cache)) for (const f of fs.readdirSync(cache)) if (/^postimage(\.\d+)?$/.test(f)) fs.rmSync(path.join(cache, f));
  await git(repo.path, ['rerere'], { env: await remembering(repo) }); // so the new fix is remembered instead
  return { status: 'started-over' as const };
};
