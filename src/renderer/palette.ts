import { h, openDialog } from './ui.js';
import { store, uiOf, repoIds, redraw, report, switchBranch, pull, pullAll, type TabName } from './store.js';
import { findItems, type Findable } from './search.js';
import { compareBranches } from './branch-tools.js';
import { pickFile } from './file-history.js';
import { showWorktrees } from './places.js';
import { checkOutRequest, requestsOf } from './pull-requests.js';

export interface Command extends Findable { run: () => unknown }
const TABS: [TabName, string][] = [['changes', 'Changes'], ['branches', 'Branches'], ['merge', 'Merge'], ['history', 'History'], ['stashes', 'Stashes']];
const goTo = (id: string, tab: TabName, change: Partial<ReturnType<typeof uiOf>> = {}) => {
  store.collapsed.delete(id);
  Object.assign(uiOf(id), { tab, ...change });
  redraw(id);
  document.querySelector(`[data-repo="${CSS.escape(id)}"]`)?.scrollIntoView({ inline: 'nearest' });
};
const commands = (): Command[] => repoIds().flatMap((id) => {
  const { name } = store.config.repos[id];
  const state = store.repos[id];
  if (state?.state !== 'ok') return [];
  return [
    ...TABS.map(([tab, label]) => ({ label: `${label} of ${name}`, run: () => goTo(id, tab) })),
    { label: `Tags of ${name}`, run: () => goTo(id, 'branches', { scope: 'tags', search: '', tags: null }) },
    { label: `Pull all branches of ${name}`, run: () => pullAll(id) },
    { label: `Compare branches of ${name}`, run: () => compareBranches(id) },
    { label: `File history in ${name}`, run: () => pickFile(id) },
    { label: `Who changed each line in ${name}`, run: () => pickFile(id, 'lines') },
    { label: `Worktrees of ${name}`, run: () => showWorktrees(id) },
    ...state.branches.flatMap((b) => [
      { label: b.name, hint: `Branch in ${name}`, run: () => goTo(id, 'branches', { scope: 'local', search: b.name }) },
      !b.current && { label: `Switch to ${b.name}`, hint: name, run: () => report(switchBranch(id, b.name), `Switched to ${b.name}.`) },
      { label: `History of ${b.name}`, hint: name, run: () => goTo(id, 'history', { historyRef: b.ref, incoming: null, commit: null }) },
      b.behind > 0 && { label: `Pull ${b.name}`, hint: name, run: () => pull(id, b.name) },
    ].filter((x) => !!x)),
    ...state.remoteBranches.filter((r) => !state.branches.some((b) => b.name === r.short)).map((r) => ({ label: `Switch to ${r.short}`, hint: `On the remote of ${name}`, run: () => report(switchBranch(id, r.name, true), `Switched to ${r.short}.`) })),
    ...requestsOf(id).filter((p) => p.forMe).map((p) => ({ label: `Check out #${p.number} ${p.title}`, hint: name, run: () => checkOutRequest(id, p.number) })),
  ];
});
/** Finds a branch, repo or action by typing a few letters of it. */
export const openPalette = async (general: Command[]) => {
  const all = [...general, ...(store.today ? [] : commands())];
  let found: Command[] = [];
  let at = 0;
  const list = h('ul', { class: 'found', role: 'listbox', id: 'found' });
  const draw = () => {
    list.replaceChildren(...(found.length ? found.map((c, i) => h('li', { role: 'option', id: `found-${i}`, 'aria-selected': String(i === at),
      onclick: () => { at = i; input.form?.requestSubmit(); } }, h('span', { class: 'grow', dir: 'auto' }, c.label), c.hint && h('span', { class: 'soft' }, c.hint))) : [h('li', { class: 'empty' }, 'Nothing matches')]));
    input.setAttribute('aria-activedescendant', `found-${at}`);
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const input = h('input', { type: 'text', placeholder: 'Branch, repo or action', 'aria-label': 'Search', role: 'combobox', 'aria-controls': 'found', 'aria-expanded': 'true', spellcheck: 'false', autocomplete: 'off',
    oninput: () => { found = findItems(all, input.value); at = 0; draw(); },
    onkeydown: (e) => { const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (by && found.length) { e.preventDefault(); at = (at + by + found.length) % found.length; draw(); } } });
  found = findItems(all, '');
  draw();
  const chosen = await openDialog({ title: 'Search', cancel: 'Close', wide: 'palette', body: [input, list], submit: () => found[at] ?? (() => { throw new Error('Nothing matches. Try fewer letters.'); })() });
  await chosen?.run();
};
