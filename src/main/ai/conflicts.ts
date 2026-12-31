import { fail } from '../git/run';

type Side = 'ours' | 'base' | 'theirs';
/** One conflict block. `base` is null when git left out the original text. */
export interface Region { start: number; end: number; ours: string; base: string | null; theirs: string }

const isMark = (line: string, char: string) => new RegExp(`^\\${char}{7}(?!\\${char})`).test(line);
const splitLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Finds the conflict blocks git left in a file, in both the normal and the diff3 marker style. */
const parseConflicts = (text: string) => {
  const lines = splitLines(text);
  const found: Region[] = [];
  let open: Omit<Region, 'end'> & { part: Side } | null = null;
  for (const [i, line] of lines.entries()) {
    if (!open) { if (isMark(line, '<')) open = { start: i, part: 'ours', ours: '', base: null, theirs: '' }; continue; }
    if (isMark(line, '|') && open.part === 'ours') { open.part = 'base'; open.base = ''; }
    else if (/^={7}\r?\n?$/.test(line) && open.part !== 'theirs') open.part = 'theirs';
    else if (isMark(line, '>') && open.part === 'theirs') { const { part, ...done } = open; found.push({ ...done, end: i }); open = null; }
    else if (isMark(line, '<')) fail('MARKERS', 'The conflict markers in this file are incomplete. Fix it in your editor.');
    else open[open.part] += line;
  }
  if (open) fail('MARKERS', 'The conflict markers in this file are incomplete. Fix it in your editor.');
  return found;
};

/** Puts one text in place of each conflict block. Every other line stays exactly as it was. */
const applyResolutions = (text: string, resolutions: string[]) => {
  const regions = parseConflicts(text);
  if (resolutions.length !== regions.length || resolutions.some((r) => typeof r !== 'string')) fail('AI_ANSWER', 'There must be one answer for every conflict in the file.');
  if (resolutions.some((r) => /^(<{7}|>{7}|\|{7})(\s|$)/m.test(r))) fail('MARKERS', 'The new text still contains conflict markers.');
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = splitLines(text);
  let out = '';
  let at = 0;
  regions.forEach((region, i) => {
    out += lines.slice(at, region.start).join('');
    const body = resolutions[i].replace(/\r\n/g, '\n').replace(/\n$/, '');
    if (resolutions[i] !== '') out += body.replace(/\n/g, eol) + (lines[region.end].endsWith('\n') ? eol : '');
    at = region.end + 1;
  });
  return out + lines.slice(at).join('');
};
export { parseConflicts, applyResolutions, splitLines };
