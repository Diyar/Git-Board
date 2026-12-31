import { createHash } from 'node:crypto';

/** A changed block of a diff, from one `@@` line to the next. */
interface Block { id: string; text: string }
const HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Splits the diff of one file. Every content line starts with a space, + or -, so `@@` at the start is always a new block. */
export const splitBlocks = (diff: string): { header: string; blocks: Block[] } => {
  const [header, ...texts] = diff.split(/^(?=@@ )/m);
  return { header, blocks: texts.map((text) => ({ text, id: createHash('sha1').update(text).digest('hex').slice(0, 16) })) };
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
