import type { ConfirmOption, Diff } from '../shared/types.js';

/** Anything that can go inside an element. Empty values are left out, so `condition && h(…)` works. */
export type Child = Node | string | number | null | undefined | false | Child[];
type On<E extends Event, T> = (e: E & { target: T; currentTarget: T }) => unknown;
/** Attributes, properties and `on…` listeners. In listeners `e.target` is the element itself, which holds for form fields. */
export interface Props<T = HTMLElement> {
  [name: string]: unknown;
  class?: string | null;
  onclick?: On<MouseEvent, T>;
  onchange?: On<Event, T>;
  oninput?: On<Event, T>;
  onsubmit?: On<SubmitEvent, T>;
  oncancel?: On<Event, T>;
  onkeydown?: On<KeyboardEvent, T>;
  onpointerdown?: On<PointerEvent, T>;
}

/** The system the window runs on, for the few texts that differ. */
export const os = /Windows/.test(navigator.userAgent) ? 'windows' : /Mac/.test(navigator.userAgent) ? 'mac' : 'linux';

/** Builds an element. Text always goes in as text, so git content can never become markup. */
export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<HTMLElementTagNameMap[K]> | null = {}, ...children: Child[]): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  const fields = el as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && k !== 'list' && typeof v !== 'string') fields[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const flat = (list: Child[]): (Node | string)[] => list.flatMap((c) => (Array.isArray(c) ? flat(c) : c === null || c === undefined || c === false ? [] : [typeof c === 'number' ? String(c) : c]));
  el.append(...flat(children));
  // As a property and after the options exist: a textarea or select ignores the attribute.
  if (['select', 'textarea', 'input'].includes(tag) && props?.value !== undefined) fields.value = props.value;
  return el;
};
export const button = (label: Child, onclick: Props<HTMLButtonElement>['onclick'], props: Props<HTMLButtonElement> = {}) => h('button', { type: 'button', onclick, ...props }, label);

const parts: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
export const ago = (iso: string) => {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  const [unit, size] = parts.find(([, s]) => Math.abs(seconds) >= s) ?? ([null, 1] as const);
  return unit ? relative.format(Math.round(seconds / size), unit) : 'just now';
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Swaps an element's content but keeps scroll positions, focus and the text cursor. */
export const replaceKeeping = (root: HTMLElement, ...children: (Node | string)[]) => {
  const scrolls = [...root.querySelectorAll<HTMLElement>('[data-scroll]')].map((e) => [e.dataset.scroll ?? '', e.scrollTop, e.scrollLeft] as const);
  const active = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
  const key = active?.dataset.key;
  const range = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] as const : null;
  root.replaceChildren(...children);
  for (const [name, top, left] of scrolls) {
    const el = root.querySelector(`[data-scroll="${CSS.escape(name)}"]`);
    if (el) { el.scrollTop = top; el.scrollLeft = left; }
  }
  if (key) {
    const el = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    el?.focus({ preventScroll: true });
    if (range && range[0] !== null && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) try { el.setSelectionRange(...range); } catch { /* not a text field */ }
  }
};

export const toast = (message: string, kind: 'ok' | 'error' = 'ok') => {
  const el: HTMLDivElement = h('div', { class: `toast ${kind}` }, h('span', {}, message), button('Close', () => el.remove(), { class: 'quiet' }));
  document.getElementById('toasts')!.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 15000 : 5000);
};

interface DialogOptions<T> { title: string; body: Child; action?: string; danger?: boolean; submit?: () => T | Promise<T>; wide?: boolean | string; cancel?: string }
/** What was thrown, as an error. */
export const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e))) as Error & { code?: string; skip?: boolean };
/** An error in a list. Long output is folded away behind its first line. */
export const problemText = (message: string): Child => {
  const lines = message.split('\n');
  return lines.length < 5 ? h('span', {}, message) : h('details', {}, h('summary', {}, lines.find((l) => l.trim()) ?? 'Show the output'), h('pre', { class: 'output', dir: 'auto' }, message));
};
/** Tells the user what went wrong. What the checks of a repo printed stays until it is closed, because it has to be read. */
export const complain = (problem: unknown, where = '') => {
  const e = asError(problem);
  if (e.code !== 'HOOK') { toast(`${where && `${where}: `}${e.message}`, 'error'); return; }
  const copied = h('span', { class: 'soft', role: 'status' });
  openDialog({ title: where ? `Refused in ${where}` : 'This was refused', cancel: 'Close', wide: true, body: [
    h('p', { class: 'soft' }, 'This repo has checks (git hooks) that run before a commit or push goes through. This is what they and git said:'),
    h('pre', { class: 'output', dir: 'auto', tabindex: '0' }, e.message),
    h('div', { class: 'row' }, button('Copy', async () => { const r = await window.board.call('copyText', { text: e.message }); copied.textContent = r.ok ? 'Copied.' : 'That could not be copied.'; }, { class: 'i-copy' }), copied)] });
};
/** Opens a dialog. Resolves with what `submit` returns, or null when dismissed. */
export const openDialog = <T = boolean>({ title, body, action, danger = false, submit = () => true as T, wide = false, cancel = 'Cancel' }: DialogOptions<T>) => new Promise<T | null>((resolve) => {
  const error = h('p', { class: 'field-error', role: 'alert' });
  const done = (value: T | null) => { dialog.close(); dialog.remove(); resolve(value); };
  const dialog: HTMLDialogElement = h('dialog', { class: wide === true ? 'wide' : wide || '', oncancel: (e) => { e.preventDefault(); done(null); } },
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      try { done(await submit()); } catch (problem) { error.textContent = asError(problem).message; }
    } },
    h('h2', {}, title), h('div', { class: 'dialog-body' }, body), error,
    h('div', { class: 'dialog-actions' }, button(cancel, () => done(null)),
      action && h('button', { type: 'submit', class: danger ? 'danger' : 'primary' }, action))));
  document.body.append(dialog);
  dialog.showModal();
  (dialog.querySelector<HTMLElement>('input[type=radio]:checked') ?? dialog.querySelector<HTMLElement>('input:not([type=checkbox]), select, .primary') ?? (danger ? dialog.querySelector<HTMLElement>('.dialog-actions button') : null))?.focus();
});
/** Closes the dialog that holds this element, as its Cancel button would. */
export const closeDialog = (inside: HTMLElement) => inside.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
export const ask = ({ title, message, action, danger = false }: { title: string; message: string; action: string; danger?: boolean }) => openDialog({ title, body: h('p', {}, message), action, danger });
/** Like `ask`, with a checkbox that starts unticked. Resolves with whether it was ticked, or null when dismissed. */
export const askWithOption = ({ title, message, action, danger = false, option }: { title: string; message: string; action: string; danger?: boolean; option: ConfirmOption }) => {
  const box = h('input', { type: 'checkbox' });
  return openDialog({ title, action, danger, body: [h('p', {}, message), h('div', {}, h('label', { class: 'check' }, box, option.label), h('small', {}, option.hint))], submit: () => ({ ticked: box.checked }) });
};
export const askText = ({ title, label, value = '', action, hint, required = true }: { title: string; label: string; value?: string; action: string; hint?: string; required?: boolean }) => {
  const input = h('input', { type: 'text', value, spellcheck: 'false' });
  return openDialog({ title, action, body: h('label', { class: 'field' }, label, input, hint && h('small', {}, hint)),
    submit: () => { if (required && !input.value.trim()) throw new Error('Fill this in first.'); return { text: input.value.trim() }; } });
};

export interface MenuItem { label: string; run: () => unknown; disabled?: boolean; danger?: boolean }
/** From inside a dialog the menu has to go in there too, because everything outside an open dialog can't be used. */
export const openMenu = (anchor: HTMLElement, items: (MenuItem | null | undefined | false)[], within: HTMLElement | null = null) => {
  document.querySelector('.menu')?.remove();
  const close = () => { menu.remove(); removeEventListener('pointerdown', outside, true); removeEventListener('blur', close); };
  const outside = (e: PointerEvent) => { if (!menu.contains(e.target as Node)) close(); };
  const menu: HTMLDivElement = h('div', { class: 'menu', role: 'menu', onkeydown: (e) => {
    const all = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); anchor.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % all.length)?.focus(); }
  } }, items.filter((i) => !!i).map((i) => button(i.label, () => { close(); i.run(); }, { role: 'menuitem', class: i.danger ? 'danger-text' : '', disabled: !!i.disabled })));
  (within ?? document.body).append(menu);
  const a = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(a.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${a.bottom + menu.offsetHeight + 8 > innerHeight ? Math.max(8, a.top - menu.offsetHeight - 4) : a.bottom + 4}px`;
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  addEventListener('pointerdown', outside, true);
  addEventListener('blur', close);
};
