import type { WorkItem } from '../shared/types.js';

export interface RepoWork { repo: string; items: WorkItem[] }
export interface WorkDay { title: string; repos: { repo: string; subjects: string[] }[] }
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Groups commits by local day, newest day first, then by repo. */
export const byDay = (work: RepoWork[], now = new Date()): WorkDay[] => {
  const days = new Map<string, { date: Date; repos: Map<string, WorkItem[]> }>();
  for (const { repo, items } of work) {
    for (const item of items) {
      const date = new Date(item.date);
      const day = days.get(dayKey(date)) ?? { date, repos: new Map<string, WorkItem[]>() };
      day.repos.set(repo, [...(day.repos.get(repo) ?? []), item]);
      days.set(dayKey(date), day);
    }
  }
  const title = (d: Date) => `${dayKey(d) === dayKey(now) ? 'Today, ' : ''}${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`;
  return [...days.values()].sort((a, b) => b.date.getTime() - a.date.getTime()).map(({ date, repos }) => ({
    title: title(date),
    // Within a day, in the order the work was done. Commits arrive newest first, also within one second.
    repos: [...repos].map(([repo, items]) => ({ repo, subjects: [...items].reverse().sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map((i) => i.subject) })),
  }));
};
export const asText = (days: WorkDay[]) => days.map((d) => [d.title, ...d.repos.flatMap((r) => [`  ${r.repo}`, ...r.subjects.map((s) => `  - ${s}`)])].join('\n')).join('\n\n');
/** The start of the day `back` days ago, in local time. */
export const daysAgo = (back: number, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
