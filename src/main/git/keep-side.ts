import { git, fail } from './run';
import type { Target } from './actions';
import type { ConflictSide, MarkResult } from '../../shared/types';

const STAGE: Record<ConflictSide, string> = { ours: '2', theirs: '3' };
/** Settles a whole conflicted file with one of its two versions. Where that side deleted the file, it is deleted. */
export const keepSide = async (repo: Target, file: string, side: ConflictSide): Promise<MarkResult> => {
  const { stdout } = await git(repo.path, ['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', file], { quiet: true });
  const stages = stdout.split('\0').filter(Boolean).flatMap((l) => { const [info, name] = l.split('\t'); return name === file ? [info.split(' ')[2]] : []; });
  if (!stages.length || !Object.hasOwn(STAGE, side)) fail('NO_FILE', 'That file has no conflict any more.');
  if (stages.includes(STAGE[side])) {
    await git(repo.path, ['--literal-pathspecs', 'checkout', `--${side}`, '--', file]);
    await git(repo.path, ['--literal-pathspecs', 'add', '--', file]);
  } else await git(repo.path, ['--literal-pathspecs', 'rm', '-q', '-f', '--', file]);
  return { markers: [], resolved: [file] };
};
