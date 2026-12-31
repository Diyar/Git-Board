import type { RepoUi } from './store.js';

/** Which blocks of a file are left out of the next commit. Files that aren't listed are taken whole. */
export type LeftOut = Map<string, { all: string[]; off: Set<string> }>;
type Picks = Pick<RepoUi, 'skip' | 'left'>;

export const blockIsOn = ({ skip, left }: Picks, path: string, id: string) => !skip.has(path) && !left.get(path)?.off.has(id);
/** Ticks or unticks one block. With none left the file itself is unticked; with all of them it is taken whole again. */
export const toggleBlock = (ui: Picks, path: string, all: string[], id: string) => {
  const off = new Set(all.filter((b) => !blockIsOn(ui, path, b)));
  if (off.has(id)) off.delete(id); else off.add(id);
  if (off.size === all.length) ui.skip.add(path); else ui.skip.delete(path);
  if (off.size && off.size < all.length) ui.left.set(path, { all, off }); else ui.left.delete(path);
};
/** What the commit action needs for files that are only partly ticked. */
export const partsOf = ({ left }: Pick<RepoUi, 'left'>, paths: string[]) => Object.fromEntries(paths.flatMap((p) => { const x = left.get(p); return x ? [[p, x.all.filter((b) => !x.off.has(b))]] : []; }));
