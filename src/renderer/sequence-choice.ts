import { plural } from './ui.js';
import type { RepoConfig, Step, StepForecast, StepPreview } from '../shared/types.js';

/** Which of a repo's sequences the Merge tab shows: the chosen one, or the first. */
export const chosenIndex = ({ sequences, sequence }: Pick<RepoConfig, 'sequences' | 'sequence'>) => Math.max(sequences.findIndex((s) => s.id === sequence), 0);

/** What a whole sequence would do now: commits to merge, and files expected to conflict. */
export const outlook = (previews: StepPreview[], forecast: StepForecast[] = []) => ({
  count: previews.reduce((sum, p) => sum + p.count, 0),
  files: forecast.reduce((sum, f) => sum + (f?.files.length ?? 0), 0),
});

/** The same in a few words, to compare sequences by. */
export const summary = (steps: Step[], previews: StepPreview[] | undefined, forecast?: StepForecast[]): [tone: string, text: string] => {
  if (steps.every((s) => s.off)) return ['off', 'Every step is turned off'];
  if (!previews) return ['clear', ''];
  const missing = previews.find((p) => p.missing)?.missing;
  if (missing) return ['stuck', `No branch “${missing}”`];
  const { count, files } = outlook(previews, forecast);
  if (!count) return ['clear', 'Up to date'];
  return files ? ['stuck', `${plural(count, 'commit')} to merge, conflict expected in ${plural(files, 'file')}`] : ['waiting', `${plural(count, 'commit')} to merge`];
};

/** A name for a new sequence that no other one has. */
export const freeName = (names: string[]) => {
  let n = names.length + 1;
  while (names.includes(`Sequence ${n}`)) n++;
  return `Sequence ${n}`;
};
