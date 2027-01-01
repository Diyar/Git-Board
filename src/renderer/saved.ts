import type { RepoUi, TabName } from './store.js';

/** What is typed and ticked in one repo, in a form that can be stored. */
interface SavedRepo { tab: TabName; message: string; skip: string[]; left: [path: string, all: string[], off: string[]][] }
export interface SavedView { repos: Record<string, SavedRepo>; collapsed: string[]; unselected: string[] }
type Kept = Pick<RepoUi, 'tab' | 'message' | 'skip' | 'left'>;

const TABS: TabName[] = ['changes', 'branches', 'merge', 'history', 'stashes'];
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
/** While the last commit is being changed, the form holds that commit's message, and what was there before is what counts. */
export const packRepo = (ui: Kept & Pick<RepoUi, 'fixing'>): SavedRepo => {
  const { message, skip, left } = ui.fixing ?? ui;
  return { tab: ui.tab, message, skip: [...skip], left: [...left].map(([path, { all, off }]) => [path, all, [...off]]) };
};
/** Reads what was stored. Anything that doesn't make sense is left out. */
export const unpackView = (text: string | null): { repos: Record<string, Kept>; collapsed: string[]; unselected: string[] } => {
  let raw: Partial<SavedView> | null = null;
  try { raw = JSON.parse(text ?? 'null') as Partial<SavedView> | null; } catch { /* starts empty */ }
  const repos: Record<string, Kept> = {};
  for (const [id, r] of Object.entries(raw?.repos ?? {})) {
    if (!r || typeof r !== 'object') continue;
    const left = (Array.isArray(r.left) ? r.left : []).flatMap((x) => (Array.isArray(x) && typeof x[0] === 'string' ? [[x[0], { all: texts(x[1]), off: new Set(texts(x[2])) }] as const] : []));
    repos[id] = { tab: TABS.includes(r.tab) ? r.tab : 'changes', message: typeof r.message === 'string' ? r.message : '', skip: new Set(texts(r.skip)), left: new Map(left) };
  }
  return { repos, collapsed: texts(raw?.collapsed), unselected: texts(raw?.unselected) };
};
