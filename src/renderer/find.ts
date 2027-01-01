import { h, button, ago, asError, closeDialog, openDialog, plural } from './ui.js';
import { store, api, repoIds, showInHistory } from './store.js';
import type { Commit, FindWhere } from '../shared/types.js';

const HINTS: Record<FindWhere, string> = { message: 'Words from the message, or a commit id', code: 'Text that was added or removed', author: 'Name or email' };
/** Looks for commits in every branch of every repo of the open workspace. */
export const findEverywhere = async () => {
  const ids = repoIds().filter((id) => store.repos[id]?.state === 'ok');
  let turn = 0;
  const results = h('div', { class: 'find-results', role: 'status' });
  const where = h('select', { 'aria-label': 'Where to look', onchange: () => { text.placeholder = HINTS[where.value as FindWhere]; if (text.value.trim()) look(); } },
    h('option', { value: 'message' }, 'Message'), h('option', { value: 'code' }, 'Changed code'), h('option', { value: 'author' }, 'Author'));
  const text = h('input', { type: 'search', class: 'grow', placeholder: HINTS.message, 'aria-label': 'What to look for', spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); look(); } } });
  const row = (id: string, c: Commit) => h('li', {}, button([h('span', { class: 'subject', dir: 'auto' }, c.subject), h('span', { class: 'soft' }, `${c.author}, ${ago(c.date)}`)],
    () => { closeDialog(results); showInHistory(id, c.oid); }, { class: 'commit-row', title: c.oid }));
  const look = async () => {
    const mine = ++turn;
    if (!text.value.trim()) { results.replaceChildren(h('p', { class: 'empty' }, 'Type what to look for first.')); return; }
    results.replaceChildren(h('p', { class: 'empty' }, 'Looking in every branch. Changed code takes longest.'));
    const args = { text: text.value, where: where.value as FindWhere };
    const found = await Promise.all(ids.map(async (id) => { try { return { id, commits: await api('findCommits', { repoId: id, ...args }), problem: '' }; } catch (e) { return { id, commits: [], problem: asError(e).message }; } }));
    if (mine !== turn) return;
    const shown = found.filter((f) => f.commits.length || f.problem);
    results.replaceChildren(...(shown.length ? shown.map((f) => h('section', {}, h('h3', { dir: 'auto' }, store.config.repos[f.id].name, ' ', h('span', { class: 'soft' }, f.problem ? '' : f.commits.length === 50 ? 'The newest 50' : plural(f.commits.length, 'commit'))),
      f.problem ? h('p', { class: 'field-error' }, f.problem) : h('ul', { class: 'commits' }, f.commits.map((c) => row(f.id, c))))) : [h('p', { class: 'empty' }, 'No commit matches in any repo.')]));
  };
  results.append(h('p', { class: 'empty' }, `Searches ${plural(ids.length, 'repo')} of this workspace, as of the last fetch.`));
  await openDialog({ title: 'Find commits', cancel: 'Close', wide: true, body: [h('div', { class: 'row find-head' }, where, text, button('Find', () => look(), { class: 'primary' })), results] });
};
