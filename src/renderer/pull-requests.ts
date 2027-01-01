import { h, button, toast } from './ui.js';
import { store, act, api, report, withStash, redraw, shownIds, tell } from './store.js';
import { requestText } from './today-items.js';
import { requestNews } from './news.js';

const readAt: Partial<Record<string, number>> = {};
/** Reads pull requests again where that was some time ago, or everywhere with `now`. Failures are kept to show in place, not as messages. */
export const readPullRequests = async ({ now = false, ids = shownIds() }: { now?: boolean; ids?: string[] } = {}) => {
  const { pullRequests: on, fetchMinutes } = store.config.prefs;
  if (!on) {
    const had = Object.keys(store.requests);
    store.requests = {};
    had.forEach((id) => { delete readAt[id]; if (store.config.repos[id]) redraw(id); });
    return;
  }
  const old = (id: string) => now || Date.now() - (readAt[id] ?? 0) >= fetchMinutes * 60_000 - 1000;
  await Promise.all(ids.filter((id) => store.config.repos[id]?.remote && old(id)).map(async (id) => {
    readAt[id] = Date.now();
    const found = await api('pullRequests', { repoId: id }).catch(() => undefined);
    if (!found || JSON.stringify(store.requests[id]) === JSON.stringify(found) || !store.config.repos[id]) return;
    const old = store.requests[id];
    const news = found.status === 'ok' ? requestNews(old?.status === 'ok' ? old.list : undefined, found.list) : [];
    if (news.length) tell(`${store.config.repos[id].name}: pull requests`, news.slice(0, 3).join('\n') + (news.length > 3 ? `\nand ${news.length - 3} more` : ''));
    store.requests[id] = found;
    redraw(id);
  }));
};
export const requestsOf = (id: string) => { const r = store.requests[id]; return r?.status === 'ok' ? r.list : []; };
export const showRequest = (id: string, number: number) => report(api('showPullRequest', { repoId: id, number }));

/** Switches to the branch of a pull request, so it can be tried here. */
export const checkOutRequest = async (id: string, number: number) => {
  const r = await report(withStash((stashFirst) => act(id, 'Getting the pull request', 'checkOutRequest', { number, stashFirst })));
  if (r) toast(r.diverged ? `Switched to ${r.branch}. It has commits of your own beside new ones on the remote, so it was not updated.` : `Switched to ${r.branch} in ${store.config.repos[id].name}.`);
};

/** Beside a branch: its open pull requests, coloured by whether they need something. */
export const requestLinks = (id: string, branch: string) => requestsOf(id).filter((p) => p.branch === branch).slice(0, 3).map((p) => {
  const { tone, text } = requestText(p);
  return button([h('span', { class: `mark ${tone}` }), `#${p.number}`], () => showRequest(id, p.number), { class: 'quiet request', title: `${p.title}\nInto ${p.into}. ${text}.`, 'aria-label': `Pull request ${p.number}: ${text}`, 'data-key': `request-${p.number}` });
});
export const requestProblem = (id: string) => { const r = store.requests[id]; return r?.status === 'problem' && h('p', { class: 'soft request-problem' }, `Pull requests aren’t shown. ${r.message}`); };
