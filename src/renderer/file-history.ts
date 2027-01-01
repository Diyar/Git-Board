import { h, button, ago, openDialog, asError } from './ui.js';
import { diffView } from './diff.js';
import { showBlame } from './blame.js';
import { store, api, report } from './store.js';
import type { FileCommit } from '../shared/types.js';

/** Every commit that changed one file, each with what it changed. */
export const showFileHistory = async (id: string, path: string) => {
  const list = h('ul', { class: 'commits file-commits' }, h('li', { class: 'empty' }, 'Loading'));
  const row = (c: FileCommit) => {
    const place = h('div', {});
    const open = button([h('span', { class: 'subject', dir: 'auto' }, c.subject), h('span', { class: 'soft' }, `${c.author}, ${ago(c.date)}`),
      c.from ? h('span', { class: 'only soft' }, `Renamed from ${c.from}`) : c.path !== path && h('span', { class: 'only soft' }, `Then called ${c.path}`)], async () => {
      const shown = !!place.childNodes.length;
      open.setAttribute('aria-expanded', String(!shown));
      if (shown) { place.replaceChildren(); return; }
      place.replaceChildren(diffView(null));
      const args = { repoId: id, oid: c.oid, path: c.path, from: c.from };
      try { place.replaceChildren(diffView(await api('commitDiff', args), { path: c.path, again: (how) => api('commitDiff', { ...args, how }) })); } catch (e) { place.replaceChildren(h('p', { class: 'field-error' }, asError(e).message)); }
    }, { class: 'commit-row', title: c.oid, 'aria-expanded': 'false' });
    return h('li', {}, open, place);
  };
  const load = async (skip: number) => {
    const found = await report(api('fileHistory', { repoId: id, path, skip }));
    if (!skip) list.replaceChildren(); else list.lastElementChild?.remove();
    list.append(...(found ?? []).map(row));
    if (found?.length === 50) list.append(h('li', {}, button('Show more', () => load(skip + 50))));
    if (!list.children.length) list.append(h('li', { class: 'empty' }, 'No commit on the current branch has changed this file.'));
  };
  load(0);
  await openDialog({ title: 'File history', cancel: 'Close', wide: true, body: [h('p', { class: 'soft', dir: 'auto' }, `${path}, in ${store.config.repos[id].name}`), list] });
};
/** Lets the user find any file of the repo by part of its name, and shows its history or who changed each line. */
export const pickFile = async (id: string, what: 'history' | 'lines' = 'history') => {
  const files = await report(api('listFiles', { repoId: id }));
  if (!files) return;
  let chosen = '';
  const list = h('ul', { class: 'found' });
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = files.filter((f) => words.every((w) => f.toLowerCase().includes(w))).sort((a, b) => a.length - b.length);
    chosen = words.length ? found[0] ?? '' : '';
    list.replaceChildren(...(!words.length ? [h('li', { class: 'empty' }, 'Type part of the name')] : !found.length ? [h('li', { class: 'empty' }, 'No file matches')]
      : found.slice(0, 50).map((f, i) => h('li', { 'aria-selected': String(!i), onclick: () => { chosen = f; input.form?.requestSubmit(); } }, h('span', { dir: 'auto' }, f)))));
  };
  const input = h('input', { type: 'text', placeholder: 'Part of the file name', 'aria-label': 'File', spellcheck: 'false', autocomplete: 'off', oninput: () => draw() });
  draw();
  const file = await openDialog({ title: `${what === 'history' ? 'File history' : 'Who changed each line'} in ${store.config.repos[id].name}`, action: what === 'history' ? 'Show history' : 'Show lines', wide: 'palette', body: [input, list], submit: () => { if (!chosen) throw new Error('Type part of a file name first.'); return chosen; } });
  if (file) await (what === 'history' ? showFileHistory : showBlame)(id, file);
};
