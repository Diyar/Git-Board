import { h, button, ago, ask, openDialog, openMenu, asError, toast } from './ui.js';
import { store, uiOf, api, act, run, report, redraw, selectedIds } from './store.js';
import type { RepoView, Tag } from '../shared/types.js';

/** Tags are read when they are shown, not with every look at a repo. */
const forget = (id: string) => { const ui = uiOf(id); ui.tags = null; ui.history = null; redraw(id); };
const pushTag = async (id: string, tag: string) => {
  const yes = await ask({ title: `Push the tag “${tag}”?`, action: 'Push tag', message: `Others will get it, and it may start a release if ${store.config.repos[id].name} is set up that way.` });
  if (yes && await run(id, 'Pushing the tag', 'pushTag', { tag }, `Pushed the tag ${tag}.`)) forget(id);
};
const fields = () => {
  const name = h('input', { type: 'text', spellcheck: 'false', placeholder: 'v1.2.0' });
  const message = h('textarea', { rows: 2, dir: 'auto' });
  const push = h('input', { type: 'checkbox' });
  return { name, message, push, body: [h('label', { class: 'field' }, 'Name', name), h('label', { class: 'field' }, 'Message (optional)', message, h('small', {}, 'With a message, the tag also keeps who made it and when.'))] };
};

/** Tags one commit. `from` is a full ref or a commit id, and `where` is how the user knows it. */
export const newTag = async (id: string, from: string, where: string) => {
  const { name, message, push, body } = fields();
  const made = await openDialog({ title: `Tag ${where}`, action: 'Create tag', body: [body, store.config.repos[id].remote && h('label', { class: 'check' }, push, 'Push the tag too')],
    submit: () => act(id, 'Tagging', 'createTag', { name: name.value, from, message: message.value }) });
  if (!made) return;
  forget(id);
  if (!push.checked) { toast(`Tagged ${where} as ${made.tag}.`); return; }
  if (await run(id, 'Pushing the tag', 'pushTag', { tag: made.tag }, `Tagged ${where} as ${made.tag} and pushed the tag.`)) forget(id);
};

/** Asks for one tag for every ticked repo. Returns what to do in each, or null. */
export const tagForAll = async () => {
  const { name, message, push, body } = fields();
  const names = [...new Set(selectedIds().flatMap((id) => (store.repos[id]?.branches ?? []).map((b) => b.name)))].sort();
  const from = h('select', {}, h('option', { value: '' }, 'The branch each repo is on'), names.map((n) => h('option', { value: n }, n)));
  const ok = await openDialog({ title: 'Tag selected repos', action: 'Create tags', body: [body, h('label', { class: 'field' }, 'On the latest commit of', from), h('label', { class: 'check' }, push, 'Push the tags too')],
    submit: () => { if (!name.value.trim()) throw new Error('Give the tag a name.'); return true; } });
  if (!ok) return null;
  return { name: name.value.trim(), branch: from.value, tag: async (id: string, branch: string) => {
    const made = await act(id, 'Tagging', 'createTag', { name: name.value, from: `refs/heads/${branch}`, message: message.value });
    forget(id);
    if (!push.checked) return `Tagged ${branch}`;
    try { await act(id, 'Pushing the tag', 'pushTag', { tag: made.tag }); } catch (e) { throw new Error(`Tagged ${branch}, but the tag was not pushed. ${asError(e).message}`); }
    forget(id);
    return `Tagged ${branch} and pushed the tag`;
  } };
};

/** The Tags list under Branches. */
export const tagRows = (id: string, state: RepoView, newBranch: (id: string, from: string) => unknown) => {
  const ui = uiOf(id);
  const key = [...state.branches, ...state.remoteBranches].map((b) => b.oid).join(' ');
  if (ui.tags?.key !== key) {
    const slot = ui.tags = { key, list: ui.tags?.list ?? null, onRemote: null as string[] | null };
    const current = () => ui.tags === slot;
    report(api('tags', { repoId: id })).then((list) => {
      if (!current()) return;
      slot.list = list ?? [];
      redraw(id);
      if (store.config.repos[id].remote && slot.list.length) report(api('tagsOnRemote', { repoId: id })).then((names) => { if (current()) { slot.onRemote = names ?? null; redraw(id); } });
    });
  }
  const { list, onRemote } = ui.tags;
  if (!list) return [h('li', { class: 'empty' }, 'Loading')];
  const found = list.filter((t) => t.name.toLowerCase().includes(ui.search.trim().toLowerCase()));
  if (!found.length) return [h('li', { class: 'empty' }, list.length ? 'No tag matches.' : 'No tags yet. Open a commit in History to tag it.')];
  const missing = (t: Tag) => !!onRemote && !onRemote.includes(t.name);
  const remote = store.config.repos[id].remote;
  return [...found.slice(0, 300).map((t) => h('li', {},
    h('span', { class: 'branch-name', dir: 'auto', title: t.subject }, t.name), h('span', { class: 'soft tag-subject grow', dir: 'auto' }, t.subject),
    missing(t) && h('span', { class: 'soft' }, 'Not on remote'), h('span', { class: 'soft when' }, ago(t.date)),
    button('⋯', (e) => openMenu(e.currentTarget, [
      { label: 'Show in History', run: () => { Object.assign(ui, { tab: 'history', historyRef: 'all', historySide: undefined, historySearch: t.oid, historyTyped: t.oid.slice(0, 10), filter: null, filterTyped: {}, incoming: null, commit: null }); redraw(id); } },
      { label: 'Push tag', disabled: !remote || (!!onRemote && !missing(t)), run: () => pushTag(id, t.name) },
      { label: 'New branch from here', run: () => newBranch(id, t.oid) },
      { label: 'Delete tag', danger: true, run: async () => { if (await run(id, 'Deleting', 'deleteTag', { tag: t.name }, `Deleted the tag ${t.name}.`)) forget(id); } },
    ]), { class: 'quiet more', 'aria-label': `Actions for ${t.name}`, 'data-key': `tag-${t.name}` }))),
  found.length > 300 && h('li', { class: 'empty' }, `${found.length - 300} more. Type part of a name to find them.`)].filter((x) => !!x);
};
