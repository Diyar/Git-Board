import { h, type Props } from './ui.js';

interface DragOptions extends Props<HTMLButtonElement> { item?: 'li' | 'article'; sideways?: boolean; onStay?: () => void }

const EDGE = 48; // how close to the edge, in pixels, the pointer has to be to scroll

/**
 * A handle that moves its row (or column, with `sideways`) by dragging, or with the arrow keys when focused.
 * Calls `onMove(from, to)` once, when it has a new place, or `onStay()` when a drag ends where it began.
 */
export const dragHandle = (label: string, onMove: (from: number, to: number) => void, { item = 'li', sideways = false, onStay = () => {}, ...props }: DragOptions = {}) => {
  const [lead, trail, point, scroll] = sideways ? ['left', 'right', 'clientX', 'scrollLeft'] as const : ['top', 'bottom', 'clientY', 'scrollTop'] as const;
  const place = (row: HTMLElement) => [...row.parentElement!.children].indexOf(row);
  const start = (e: PointerEvent & { currentTarget: HTMLButtonElement }) => {
    if (e.button !== 0) return;
    const handle = e.currentTarget;
    const row = handle.closest<HTMLElement>(item)!;
    const list = row.parentElement!;
    const scroller = sideways ? list : row.closest('dialog') ?? list;
    const box = (el: Element) => el.getBoundingClientRect();
    const middle = (el: Element) => (box(el)[lead] + box(el)[trail]) / 2;
    const from = place(row);
    const grip = e[point] - box(row)[lead];
    let at = e[point];
    let shift = 0;
    let frame = 0;
    e.preventDefault(); // no text selection
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(e.pointerId);
    row.classList.add('dragging');
    const follow = () => {
      const size = box(row)[trail] - box(row)[lead];
      const rest = (el: Element, side: typeof lead | typeof trail) => box(el)[side] - (el === row ? shift : 0);
      const target = Math.max(rest(list.firstElementChild!, lead), Math.min(at - grip, rest(list.lastElementChild!, trail) - size));
      shift += target - box(row)[lead];
      row.style.transform = `translate${sideways ? 'X' : 'Y'}(${shift}px)`;
    };
    const update = () => {
      follow();
      // The neighbours move, never the row itself: taking it out of the page would end the drag.
      while (row.previousElementSibling && box(row)[lead] < middle(row.previousElementSibling)) { row.after(row.previousElementSibling); follow(); }
      while (row.nextElementSibling && box(row)[trail] > middle(row.nextElementSibling)) { row.before(row.nextElementSibling); follow(); }
    };
    const scrollAtEdge = () => {
      const by = at < box(scroller)[lead] + EDGE ? -10 : at > box(scroller)[trail] - EDGE ? 10 : 0;
      const before = scroller[scroll];
      if (by && moved) { scroller[scroll] += by; if (scroller[scroll] !== before) update(); }
      frame = requestAnimationFrame(scrollAtEdge);
    };
    let moved = false;
    const stop = new AbortController();
    const end = () => {
      stop.abort();
      cancelAnimationFrame(frame);
      row.classList.remove('dragging');
      row.style.transform = '';
      if (place(row) !== from) onMove(from, place(row)); else onStay();
    };
    const move = (ev: PointerEvent) => { moved = true; at = ev[point]; update(); };
    handle.addEventListener('pointermove', move, { signal: stop.signal });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) handle.addEventListener(name, end, { signal: stop.signal });
    frame = requestAnimationFrame(scrollAtEdge);
  };
  const key = (e: KeyboardEvent & { currentTarget: HTMLButtonElement }) => {
    const steps: Record<string, number> = sideways ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
    const by = steps[e.key];
    if (!by) return;
    e.preventDefault();
    const row = e.currentTarget.closest<HTMLElement>(item)!;
    const from = place(row);
    if (!row.classList.contains('dragging') && row.parentElement!.children[from + by]) onMove(from, from + by);
  };
  return h('button', { type: 'button', class: 'handle', title: 'Drag to reorder, or use the arrow keys', 'aria-label': label, onpointerdown: start, onkeydown: key, ...props });
};
