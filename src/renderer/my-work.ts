import { h, button, openDialog, asError, toast } from './ui.js';
import { store, api, report } from './store.js';
import { asText, byDay, daysAgo, type RepoWork, type WorkDay } from './work-report.js';

/** The user's own commits in every repo on the board, by day. */
export const showMyWork = async () => {
  let days: WorkDay[] = [];
  let turn = 0;
  const list = h('div', { class: 'work-days' });
  const copy = button('Copy as text', async () => { await report(api('copyText', { text: asText(days) })); toast('Copied.'); }, { class: 'i-copy' });
  const load = async (back: number) => {
    const mine = ++turn;
    copy.disabled = true;
    list.replaceChildren(h('p', { class: 'empty' }, 'Looking for your commits'));
    const since = daysAgo(back).toISOString();
    const problems: string[] = [];
    const work = await Promise.all(Object.values(store.config.repos).map(async (r): Promise<RepoWork> => {
      if (store.repos[r.id]?.state === 'missing') return { repo: r.name, items: [] };
      try { return { repo: r.name, items: await api('myWork', { repoId: r.id, since }) }; } catch (e) { problems.push(`${r.name}: ${asError(e).message}`); return { repo: r.name, items: [] }; }
    }));
    if (mine !== turn) return;
    days = byDay(work);
    copy.disabled = !days.length;
    list.replaceChildren(...problems.map((p) => h('p', { class: 'field-error' }, p)), ...(days.length ? days.map((d) => h('section', {}, h('h3', {}, d.title),
      d.repos.map((r) => h('div', {}, h('b', { dir: 'auto' }, r.repo), h('ul', {}, r.subjects.map((s) => h('li', { dir: 'auto' }, s))))))) : [h('p', { class: 'empty' }, 'No commits of yours in this period.')]));
  };
  const period = h('select', { 'aria-label': 'Period', value: '6', onchange: (e) => load(Number(e.target.value)) },
    [['0', 'Today'], ['1', 'Since yesterday'], ['6', 'Last 7 days'], ['13', 'Last 14 days'], ['29', 'Last 30 days']].map(([v, n]) => h('option', { value: v }, n)));
  load(6);
  await openDialog({ title: 'My work', cancel: 'Close', wide: true, body: [h('div', { class: 'row' }, period, h('span', { class: 'soft grow' }, 'Your commits in every repo on the board, without merges'), copy), list] });
};
