import { fail } from './run';
import { commitOf, listCommits } from './read';
import type { Commit, FindWhere } from '../../shared/types';

/** Finds commits in every branch: by words in the message, by author, or by text that the commit added or removed. */
export const findCommits = async (repo: string, text: string, where: FindWhere, limit = 50): Promise<Commit[]> => {
  const words = String(text ?? '').trim();
  if (!words) return fail('NO_TEXT', 'Type what to look for first.');
  if (where === 'message' && /^[0-9a-f]{7,64}$/i.test(words)) {
    const one = await commitOf(repo, words);
    if (one) return listCommits(repo, ['--no-walk', one]);
  }
  const how = where === 'code' ? [`-S${words}`] : ['--fixed-strings', `--${where === 'author' ? 'author' : 'grep'}=${words}`];
  return listCommits(repo, [`--max-count=${limit}`, '--regexp-ignore-case', ...how, '--branches', '--remotes']);
};
