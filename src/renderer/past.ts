import { h, button, ago, closeDialog, openDialog } from './ui.js';
import { store, api, report } from './store.js';
import type { PastSpot } from '../shared/types.js';

const EVERYWHERE = '';
/** Where a branch was before, and a way to get back to it without moving anything: a new branch. */
export const showPast = async (id: string, branch: string | null, newBranch: (id: string, from: string) => unknown) => {
  const list = h('ul', { class: 'folders past' });
  const names = (store.repos[id]?.branches ?? []).map((b) => b.name);
  let turn = 0;
  const row = (p: PastSpot) => h('li', {}, h('div', { class: 'grow' }, h('b', { dir: 'auto' }, p.subject), h('small', { dir: 'auto' }, `${ago(p.date)}, ${p.oid.slice(0, 10)}. ${p.what}`), p.lost && h('small', { class: 'check-this' }, 'In no branch now')),
    button('New branch here', () => { closeDialog(list); newBranch(id, p.oid); }, { 'aria-label': `New branch at ${p.subject}` }));
  const load = async () => {
    const mine = ++turn;
    list.replaceChildren(h('li', { class: 'empty' }, 'Loading'));
    const found = await report(api('past', { repoId: id, branch: pick.value === EVERYWHERE ? null : pick.value }));
    if (mine === turn) list.replaceChildren(...(found?.length ? found.map(row) : [h('li', { class: 'empty' }, 'Git has no notes about this.')]));
  };
  const pick = h('select', { value: branch ?? EVERYWHERE, onchange: () => load() }, h('option', { value: EVERYWHERE }, 'Wherever you were, deleted branches too'), names.map((n) => h('option', { value: n }, n)));
  load();
  await openDialog({ title: `Earlier work in ${store.config.repos[id].name}`, cancel: 'Close', wide: true, body: [
    h('p', { class: 'soft' }, 'Git keeps notes for some weeks about where branches were. To get something back, make a branch there. Nothing that exists now is changed.'), h('label', { class: 'field' }, 'Show', pick), list] });
};
