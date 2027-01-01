import { h, button, type Child } from './ui.js';
import { highlight } from './highlight.js';
import { unitsOf } from './parts.js';
import type { Diff, DiffHow, Images } from '../shared/types.js';

/** Two columns or one. The settings fill this in and keep what is chosen here. */
export const diffLook = { sideBySide: false, save: (_sideBySide: boolean): unknown => undefined };
/** Applies to every diff until the app closes, so spaces are never hidden without the user having just asked for it. */
const how: DiffHow = {};
/** Diffs that were read again in another way, by the one they replace. */
const others = new WeakMap<Diff, Map<string, Diff | Promise<Diff>>>();
/** Reads the same diff in another way. */
export type ReadAgain = (how: DiffHow) => Promise<Diff>;

/** Lets the user choose parts of a diff, each a whole block or one changed line. */
export interface PartPicker { isOn: (id: string) => boolean; toggle: (ids: string[]) => void }
/** One line of a diff. `units` are the parts its box ticks: one for a changed line, all of the block for its first line. */
interface Line { text: string; kind: 'hunk' | 'add' | 'del' | ''; units?: string[] }
const MAX_LINES = 4000;

const linesOf = (diff: Diff, canPick: boolean): Line[] => {
  const all = diff.text.split('\n');
  const start = Math.max(all.findIndex((l) => l.startsWith('@@') || l.startsWith('Binary')), 0);
  // Only when every block is on screen, so none is committed unseen.
  const units = canPick && diff.blocks && all.length <= MAX_LINES ? unitsOf(diff.text, diff.blocks) : null;
  let block = -1;
  let changed = 0;
  return all.slice(start, MAX_LINES).map((text) => {
    const kind = text.startsWith('@@') || text.startsWith('diff --git') ? 'hunk' : text[0] === '+' ? 'add' : text[0] === '-' ? 'del' : '';
    if (!units) return { text, kind };
    if (text.startsWith('@@ ')) { block++; changed = 0; return { text, kind, units: units[block] }; }
    const own = kind === 'add' || kind === 'del' ? units[block]?.[changed++] : undefined;
    // A block that can't be divided has one part, which its first line stands for.
    return { text, kind, ...(own?.includes(':') && { units: [own] }) };
  });
};
/** Puts what was removed beside what was added in its place. */
export const inPairs = <T extends { kind: string }>(lines: T[]): [left: T | null, right: T | null][] => {
  const pairs: [T | null, T | null][] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind !== 'add' && lines[i].kind !== 'del') { pairs.push([lines[i], lines[i]]); i++; continue; }
    const [gone, come]: [T[], T[]] = [[], []];
    while (lines[i]?.kind === 'del') gone.push(lines[i++]);
    while (lines[i]?.kind === 'add') come.push(lines[i++]);
    for (let n = 0; n < Math.max(gone.length, come.length); n++) pairs.push([gone[n] ?? null, come[n] ?? null]);
  }
  return pairs;
};

const pictures = ({ before, after }: Images) => h('div', { class: 'pictures' }, ([['Before', before], ['After', after]] as const).map(([name, src]) => h('figure', {},
  h('figcaption', {}, name), src ? h('img', { src, alt: `The picture ${name.toLowerCase()} this change` }) : h('p', { class: 'empty' }, name === 'Before' ? 'Not there yet' : 'Not there any more'))));

/** Shows what changed in a file. `path` decides how the code is coloured. */
export const diffView = (plain: Diff | null, options: { path?: string; picker?: PartPicker; again?: ReadAgain } = {}): HTMLElement => {
  const { path, picker, again } = options;
  if (!plain) return h('p', { class: 'empty' }, 'Loading');
  const changed = !!again && !!plain.text.trim() && !!(how.noSpace || how.more);
  const key = JSON.stringify([!!how.noSpace, !!how.more]);
  const known = others.get(plain) ?? new Map<string, Diff | Promise<Diff>>();
  let diff = plain;
  if (changed) {
    const found = known.get(key);
    if (found && !(found instanceof Promise)) diff = found;
    else {
      const place = h('p', { class: 'empty' }, 'Loading');
      const reading = found ?? again({ ...how }).catch((): Diff => ({ text: '' }));
      others.set(plain, known.set(key, reading));
      reading.then((d) => { known.set(key, d); if (place.isConnected) place.replaceWith(diffView(plain, options)); });
      return place;
    }
  }
  const isPicture = !!diff.images;
  if (!diff.text.trim() && !isPicture && !changed) return h('p', { class: 'empty' }, 'No text changes to show.');
  const lines = isPicture && !diff.text.includes('\n@@') ? [] : linesOf(diff, !!picker);
  const code = (l: Line): Child => (l.kind === 'hunk' || !path ? l.text || ' ' : [l.text[0] ?? ' ', highlight(l.text.slice(1), path).map(([text, kind]) => (kind ? h('span', { class: `code-${kind}` }, text) : text))]);
  const line = (l: Line | null, withBox = true) => {
    if (!l) return h('div', { class: 'none' });
    const { units } = l;
    if (!picker || !units?.length || !withBox) return h('div', { class: l.kind, dir: 'auto' }, code(l));
    const on = units.filter(picker.isOn).length;
    const box = h('input', { type: 'checkbox', checked: on === units.length, indeterminate: on > 0 && on < units.length, 'data-key': `part-${l.kind === 'hunk' ? 'block-' : ''}${units[0]}`,
      'aria-label': l.kind === 'hunk' ? 'Commit this part' : `Commit the line ${l.text.slice(0, 80)}`, onchange: () => picker.toggle(units) });
    // Only the first line of a block is a label: in the others, clicking the text should let the user select it.
    return h(l.kind === 'hunk' ? 'label' : 'div', { class: `${l.kind} pick` }, box, h('span', { dir: 'auto' }, code(l)));
  };
  const body = () => h('div', { class: `diff${diffLook.sideBySide ? ' beside' : ''}`, 'data-scroll': 'diff', tabindex: '0' },
    !diffLook.sideBySide ? lines.map((l) => line(l))
      : inPairs(lines).map(([a, b]) => (a && a.kind === 'hunk' ? line(a) : h('div', { class: 'pair' }, line(a), line(b, a !== b)))),
    (diff.truncated || diff.text.split('\n').length > MAX_LINES) && h('p', { class: 'empty' }, 'This diff is very long. Only the first part is shown.'));
  const both = button('Side by side', () => {
    diffLook.sideBySide = !diffLook.sideBySide;
    diffLook.save(diffLook.sideBySide);
    both.setAttribute('aria-pressed', String(diffLook.sideBySide));
    box.querySelector('.diff')?.replaceWith(body());
  }, { class: 'quiet', 'aria-pressed': String(diffLook.sideBySide), 'data-key': 'side-by-side' });
  const look = (field: keyof DiffHow, label: string, title: string) => again && button(label, () => { how[field] = !how[field]; box.replaceWith(diffView(plain, options)); }, { class: 'quiet', 'aria-pressed': String(!!how[field]), title, 'data-key': `diff-${field}` });
  const note = !changed ? (picker && plain.blocks ? 'Tick the parts or lines to commit' : null) : !diff.text.trim() ? 'Only spaces changed.' : how.noSpace && picker ? 'Changes in spaces are hidden, but still committed.' : picker && plain.blocks ? 'To tick parts, turn More lines off.' : null;
  const box: HTMLElement = h('div', { class: 'diff-box' }, diff.images && pictures(diff.images), (lines.length > 0 || changed) && [
    h('div', { class: 'row diff-tools' }, note && h('span', { class: 'soft grow' }, note), look('noSpace', 'Hide spaces', 'Leave out changes in spaces and tabs'), look('more', 'More lines', 'Show 25 lines around each change'), both), diff.text.trim() && body()]);
  return box;
};
