import { h, button } from './ui.js';
import { store, api, report, loadConfig, uiOf, run, pull, redrawAll, refreshAll } from './store.js';
import { mayPush } from './push.js';
import { chooseSequence } from './sequence.js';
import { checkOutRequest, requestsOf, showRequest } from './pull-requests.js';
import { todayItems, type TodayItem } from './today-items.js';

export const showToday = (on: boolean) => { store.today = on; redrawAll(); refreshAll(); };
const open = async (workspaceId: string, id: string, item?: TodayItem) => {
  if (store.config.activeWorkspace !== workspaceId) { await report(api('selectWorkspace', { workspaceId })); await loadConfig(); }
  if (item?.tab) uiOf(id).tab = item.tab;
  if (item?.sequence !== undefined) await chooseSequence(id, item.sequence);
  store.collapsed.delete(id);
  showToday(false);
  document.querySelector(`[data-repo="${CSS.escape(id)}"]`)?.scrollIntoView({ inline: 'nearest' });
};
type Do = [label: string, act: (id: string, item: TodayItem) => unknown];
const doItem: Partial<Record<TodayItem['kind'], Do>> = {
  request: ['Open page', (id, item) => showRequest(id, item.number!)],
  pull: ['Pull', async (id, item) => { for (const b of item.branches ?? []) await pull(id, b); }],
  push: ['Push', async (id, item) => { if (await mayPush([{ id, branches: item.branches ?? [] }])) for (const b of item.branches ?? []) await run(id, 'Pushing', 'push', { branch: b }, `Pushed ${b}.`); }],
};

/** All workspaces at once, showing only what needs attention. */
export const todayView = () => {
  const quietRepos: string[] = [];
  const seen = new Set<string>();
  const groups = store.config.workspaces.map((ws) => {
    const cards = ws.repoIds.filter((id) => !seen.has(id)).map((id) => {
      seen.add(id);
      const repo = store.config.repos[id];
      const state = store.repos[id];
      if (!state) return h('section', { class: 'card' }, h('h3', { dir: 'auto' }, repo.name), h('p', { class: 'empty' }, 'Reading'));
      const items = todayItems(state, { sequences: repo.sequences, forecast: store.forecast[id], requests: requestsOf(id) });
      if (!items.length) { quietRepos.push(repo.name); return null; }
      const busy = store.busy[id];
      return h('section', { class: 'card', 'data-today': repo.name },
        h('div', { class: 'row' }, h('h3', { dir: 'auto' }, repo.name), h('span', { class: 'soft' }, state.head?.branch ?? ''), h('span', { class: 'grow' }), busy && h('span', { class: 'busy' }, busy),
          button('Open', () => open(ws.id, id), { class: 'quiet', 'data-key': `open-${id}` })),
        h('ul', {}, items.map((item) => {
          const [label, act]: Do = doItem[item.kind] ?? ['Show', () => open(ws.id, id, item)];
          return h('li', {}, h('span', { class: `mark ${item.tone}` }), h('span', { class: 'grow', dir: 'auto' }, item.text), item.forMe && button('Check out', () => checkOutRequest(id, item.number!), { disabled: !!busy, title: 'Get its branch and switch to it', 'data-key': `checkout-${item.number}-${id}` }), button(label, () => act(id, item), { disabled: !!busy, 'data-key': `${item.kind}-${item.sequence ?? item.number ?? ''}-${id}` }));
        })));
    }).filter(Boolean);
    return cards.length > 0 && h('div', { class: 'today-group' }, h('h2', {}, ws.name), h('div', { class: 'cards' }, cards));
  }).filter(Boolean);
  return h('div', { class: 'today', 'data-scroll': 'today' },
    groups.length ? groups : h('div', { class: 'welcome' }, h('h2', {}, 'Nothing needs you right now'), h('p', {}, 'Every repo is up to date, committed and pushed.')),
    groups.length > 0 && quietRepos.length > 0 && h('p', { class: 'soft' }, `Nothing to do in ${quietRepos.join(', ')}.`));
};
