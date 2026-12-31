import { h } from './ui.js';
import type { GraphRow, Lane } from './graph.js';
import type { RepoView } from '../shared/types.js';

const COLOURS = 8;
const MIDDLE = 15; // where the dot sits, level with the first line of text
const BEND = 13; // how far a curve reaches above and below it
const WIDEST = 190;
const svg = (tag: 'svg' | 'path' | 'line' | 'circle', fields: Record<string, string | number>, ...children: SVGElement[]) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(fields)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
};
const step = (lanes: number) => (lanes <= 12 ? 14 : Math.max(6, 170 / lanes));
export const graphWidth = (lanes: number) => Math.min(WIDEST, Math.ceil(lanes * step(lanes)) + 4);

/** The part of the graph beside one commit. It is as tall as its row, also when the row is opened, so the lines join up. */
export const graphCell = (row: GraphRow, lanes: number, isMerge: boolean, isHere: boolean) => {
  const x = (lane: number) => (lane + 0.5) * step(lanes) + 1;
  const tone = ({ colour }: Lane) => `g${colour % COLOURS}`;
  const own = x(row.lane);
  const down = (l: Lane, from: number, to: number | string) => svg('line', { class: tone(l), x1: x(l.lane), x2: x(l.lane), y1: from, y2: to });
  const curve = (l: Lane, [x1, y1]: [number, number], [x2, y2]: [number, number]) => svg('path', { class: tone(l), d: `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}` });
  return svg('svg', { class: 'graph', width: graphWidth(lanes), 'aria-hidden': 'true' },
    ...row.past.map((l) => down(l, 0, '100%')),
    ...row.into.map((l) => (l.lane === row.lane ? down(l, 0, MIDDLE) : curve(l, [x(l.lane), MIDDLE - BEND], [own, MIDDLE]))),
    ...row.into.filter((l) => l.lane !== row.lane).map((l) => down(l, 0, MIDDLE - BEND)),
    ...row.out.flatMap((l) => (l.lane === row.lane ? [down(l, MIDDLE, '100%')] : [curve(l, [own, MIDDLE], [x(l.lane), MIDDLE + BEND]), ...(row.past.some((p) => p.lane === l.lane) ? [] : [down(l, MIDDLE + BEND, '100%')])])),
    svg('circle', { class: `${tone(row)}${isMerge ? ' joined' : ''}${isHere ? ' here' : ''}`, cx: own, cy: MIDDLE, r: isHere ? 5 : isMerge ? 3.5 : 4 }));
};

type TipKind = 'current' | 'local' | 'remote' | 'tag';
/** The branches whose latest commit is this one, and its tags. A remote copy at the same commit isn't named again. */
export const branchNames = (state: RepoView) => {
  const names = new Map<string, { name: string; kind: TipKind }[]>();
  const add = (oid: string, name: string, kind: TipKind) => names.set(oid, [...(names.get(oid) ?? []), { name, kind }]);
  for (const b of [...state.branches].sort((a, b) => Number(b.current) - Number(a.current))) add(b.oid, b.name, b.current ? 'current' : 'local');
  for (const r of state.remoteBranches) if (!state.branches.some((b) => b.oid === r.oid && (b.upstreamRef === r.ref || b.name === r.short))) add(r.oid, r.name, 'remote');
  return (oid: string, tags: string[] = []) => {
    const found = [...(names.get(oid) ?? []), ...tags.map((name) => ({ name, kind: 'tag' as TipKind }))];
    if (!found.length) return null;
    const shown = found.slice(0, 3);
    return h('span', { class: 'names', title: found.length > 3 ? found.map((n) => n.name).join(', ') : null },
      shown.map(({ name, kind }) => h('span', { class: `tip ${kind}`, dir: 'auto', title: kind === 'current' ? 'The branch you are on' : kind === 'remote' ? 'On the remote' : kind === 'tag' ? 'Tag' : null }, name)), found.length > 3 && h('span', { class: 'soft' }, `+${found.length - 3}`));
  };
};
