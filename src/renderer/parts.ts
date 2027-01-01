import type { RepoUi } from './store.js';

/** Which blocks of a file are left out of the next commit. Files that aren't listed are taken whole. */
export type LeftOut = Map<string, { all: string[]; off: Set<string> }>;
type Picks = Pick<RepoUi, 'skip' | 'left'>;

export const blockIsOn = ({ skip, left }: Picks, path: string, id: string) => !skip.has(path) && !left.get(path)?.off.has(id);
/** The parts each block can be split into: its changed lines, as `id:number`. One that touches a missing last line break stays whole. */
export const unitsOf = (text: string, blocks: string[]): string[][] => {
  const texts = text.split(/^(?=@@ )/m).slice(1);
  return blocks.map((id, i) => {
    const lines = (texts[i] ?? '').split('\n').slice(1);
    return lines.some((l) => l.startsWith('\\')) ? [id] : lines.filter((l) => l[0] === '+' || l[0] === '-').map((_, n) => `${id}:${n}`);
  });
};
/** Ticks or unticks parts together: off when all of them were on. With none left the file itself is unticked; with all of them it is taken whole again. */
export const toggleParts = (ui: Picks, path: string, all: string[], ids: string[]) => {
  const off = new Set(all.filter((b) => !blockIsOn(ui, path, b)));
  const on = ids.every((id) => !off.has(id));
  for (const id of ids) if (on) off.add(id); else off.delete(id);
  if (off.size === all.length) ui.skip.add(path); else ui.skip.delete(path);
  if (off.size && off.size < all.length) ui.left.set(path, { all, off }); else ui.left.delete(path);
};
export const toggleBlock = (ui: Picks, path: string, all: string[], id: string) => toggleParts(ui, path, all, [id]);
/** What the commit action needs for files that are only partly ticked. */
export const partsOf = ({ left }: Pick<RepoUi, 'left'>, paths: string[]) => Object.fromEntries(paths.flatMap((p) => { const x = left.get(p); return x ? [[p, x.all.filter((b) => !x.off.has(b))]] : []; }));
