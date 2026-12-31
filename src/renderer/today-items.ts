import { plural } from './ui.js';
import type { RepoState, Sequence, StepForecast } from '../shared/types.js';

/** One line in the Today view. */
export interface TodayItem {
  kind: 'missing' | 'unfinished' | 'operation' | 'merge' | 'pull' | 'push' | 'changes' | 'stashes';
  tone: 'stuck' | 'waiting' | 'done' | 'clear';
  text: string;
  /** Where Show leads to. */
  tab?: 'merge' | 'changes' | 'stashes';
  sequence?: number;
  branches?: string[];
}
interface Context { sequences?: Pick<Sequence, 'name'>[]; forecast?: StepForecast[][]; now?: Date }

const WEEK = 7 * 86_400_000;
const names = (list: string[]) => (list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', '));

/** What one repo needs from the user, most urgent first. Empty when there is nothing to do. */
export const todayItems = (state: RepoState, { sequences = [], forecast = [], now = new Date() }: Context = {}): TodayItem[] => {
  if (state.state !== 'ok') return [{ kind: 'missing', tone: 'stuck', text: state.state === 'missing' ? 'The folder was not found.' : state.message ?? 'This folder can’t be read.' }];
  const items: TodayItem[] = [];
  const { run } = state;
  const stopped = run?.status === 'conflict' || run?.status === 'resolving';
  const unfinished = stopped || state.operation === 'merge';
  if (unfinished) {
    const conflicts = state.changes.filter((c) => c.kind === 'conflict').length;
    items.push({ kind: 'unfinished', tone: 'stuck', tab: stopped && run?.status === 'conflict' ? 'merge' : 'changes',
      text: conflicts ? `A merge is waiting for you to resolve ${plural(conflicts, 'file')}.` : 'A merge is waiting for you to finish it.' });
  } else if (state.operation) items.push({ kind: 'operation', tone: 'stuck', tab: 'changes', text: `A ${state.operation} is in progress. Finish it in your editor or terminal.` });
  if (!unfinished) {
    state.previews.forEach((steps, i) => {
      const count = steps.reduce((sum, s) => sum + s.count, 0);
      if (!count) return;
      const files = (forecast?.[i] ?? []).reduce((sum, f) => sum + (f?.files.length ?? 0), 0);
      items.push({ kind: 'merge', tone: files ? 'stuck' : 'waiting', tab: 'merge', sequence: i,
        text: `${sequences[i]?.name ?? 'Merge sequence'}: ${plural(count, 'commit')} to merge${files ? `, with a conflict in ${plural(files, 'file')} expected` : ''}.` });
    });
  }
  const linked = state.branches.filter((b) => b.upstream && !b.gone);
  const behind = linked.filter((b) => b.behind).map((b) => b.name);
  const ahead = linked.filter((b) => b.ahead && !b.behind).map((b) => b.name);
  if (behind.length) items.push({ kind: 'pull', tone: 'waiting', branches: behind, text: `New commits to pull: ${names(behind)}.` });
  if (ahead.length) items.push({ kind: 'push', tone: 'done', branches: ahead, text: `Not pushed yet: ${names(ahead)}.` });
  if (state.changes.length && !unfinished) items.push({ kind: 'changes', tone: 'clear', tab: 'changes', text: `${plural(state.changes.length, 'uncommitted file')}${state.head.branch ? ` on ${state.head.branch}` : ''}.` });
  const old = state.stashes.filter((s) => now.getTime() - new Date(s.date).getTime() > WEEK).length;
  if (old) items.push({ kind: 'stashes', tone: 'clear', tab: 'stashes', text: `${plural(old, 'stash', 'stashes')} older than a week.` });
  return items;
};
