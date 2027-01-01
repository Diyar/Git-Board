import { createHash } from 'node:crypto';

/** A changed block of a diff, from one `@@` line to the next. */
interface Block { id: string; text: string }
const HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Splits the diff of one file. Every content line starts with a space, + or -, so `@@` at the start is always a new block. */
export const splitBlocks = (diff: string): { header: string; blocks: Block[] } => {
  const [header, ...texts] = diff.split(/^(?=@@ )/m);
  return { header, blocks: texts.map((text) => ({ text, id: createHash('sha1').update(text).digest('hex').slice(0, 16) })) };
};
/**
 * One block with only some of its changed lines, counted from 0. A line that is left out of what was added disappears,
 * and one left out of what was removed stays. Null when the lines don't exist, or the block can't be divided.
 */
export const withLines = ({ text }: Block, wanted: Set<number>): string | null => {
  const [head, ...body] = text.split('\n');
  const at = HEAD.exec(head);
  if (!at || body.some((l) => l.startsWith('\\'))) return null; // a missing last line break belongs to one exact line
  let n = 0;
  let after = 0;
  const kept: string[] = [];
  for (const line of body) {
    const changed = line[0] === '+' || line[0] === '-';
    const on = changed && wanted.has(n);
    if (changed) n++;
    if (line[0] === '+' && !on) continue;
    const now = line[0] === '-' && !on ? ` ${line.slice(1)}` : line;
    if (now[0] === ' ' || now[0] === '+') after++;
    kept.push(now);
  }
  if ([...wanted].some((i) => !(i >= 0 && i < n))) return null;
  return [`@@ -${at[1]},${at[2] ?? '1'} +${at[3]},${after} @@${head.slice(at[0].length)}`, ...kept].join('\n');
};
/** The chosen parts of a file, each a whole block by its id or one changed line as `id:number`. Null when one no longer exists. */
export const chooseParts = (blocks: Block[], wanted: string[]): Block[] | null => {
  const lines = new Map<string, Set<number> | 'all'>();
  for (const part of wanted) {
    const [id, n] = part.split(':');
    if (n === undefined) lines.set(id, 'all');
    else { const so = lines.get(id) ?? new Set<number>(); if (so !== 'all') lines.set(id, so.add(Number(n))); }
  }
  if (!lines.size || [...lines.keys()].some((id) => !blocks.some((b) => b.id === id))) return null;
  const chosen = blocks.flatMap((b) => { const some = lines.get(b.id); return some ? [{ ...b, text: some === 'all' ? b.text : withLines(b, some) }] : []; });
  return chosen.some((b) => b.text === null) ? null : chosen as Block[];
};
/** A patch with only the wanted blocks. Their line numbers are worked out again, so git never has to guess where one belongs. */
export const patchOf = (header: string, blocks: Block[]) => {
  let shift = 0;
  return header + blocks.map(({ text }) => {
    const [whole, oldStart, oldCount = '1', , newCount = '1'] = HEAD.exec(text)!;
    const [start, before, after] = [Number(oldStart), Number(oldCount), Number(newCount)];
    const at = start + shift + (before === 0 ? 1 : 0) - (after === 0 ? 1 : 0);
    shift += after - before;
    return `@@ -${start},${before} +${at},${after} @@${text.slice(whole.length)}`;
  }).join('');
};
