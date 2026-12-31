import { h, plural, openDialog, asError, toast } from './ui.js';
import { store, uiOf, act, redraw, selectedIds, clearCommit } from './store.js';
import { partsOf } from './parts.js';
import { KIND } from './work.js';

/** One message, one commit in each ticked repo that has changes. */
export const commitTogether = async () => {
  const left: string[] = [];
  const repos = selectedIds().flatMap((id) => {
    const state = store.repos[id];
    const { name } = store.config.repos[id];
    if (state?.state !== 'ok') { left.push(`${name}: the folder is not available.`); return []; }
    if (state.operation) { left.push(`${name}: a ${state.operation} is in progress.`); return []; }
    const files = state.changes.filter((c) => c.kind !== 'conflict');
    if (!files.length) { left.push(`${name}: no uncommitted changes.`); return []; }
    return [{ id, name, branch: state.head.branch ?? 'no branch', files, chosen: new Set(files.map((f) => f.path).filter((p) => uiOf(id).fixing || !uiOf(id).skip.has(p))) }];
  });
  if (!repos.length) { toast('None of the ticked repos has changes to commit.', 'error'); return; }
  const typed = repos.map((r) => (uiOf(r.id).fixing ? '' : uiOf(r.id).message)).find((m) => m.trim()) ?? '';
  const message = h('textarea', { rows: 3, placeholder: 'What changed, and why', 'aria-label': 'Commit message', dir: 'auto', value: typed });
  const section = (r: typeof repos[number]) => {
    const count = h('span', { class: 'soft' });
    const boxes = r.files.map((f) => h('input', { type: 'checkbox', checked: r.chosen.has(f.path), onchange: (e) => { if (e.target.checked) r.chosen.add(f.path); else r.chosen.delete(f.path); tell(); } }));
    const all = h('input', { type: 'checkbox', 'aria-label': `Every file in ${r.name}`, onchange: (e) => { r.files.forEach((f, i) => { boxes[i].checked = e.target.checked; if (e.target.checked) r.chosen.add(f.path); else r.chosen.delete(f.path); }); tell(); } });
    const tell = () => { count.textContent = `${r.branch}, ${r.chosen.size} of ${plural(r.files.length, 'file')}`; all.checked = r.chosen.size === r.files.length; all.indeterminate = r.chosen.size > 0 && r.chosen.size < r.files.length; };
    tell();
    const partly = partsOf(uiOf(r.id), [...r.chosen]);
    return h('section', {}, h('label', { class: 'check' }, all, h('h3', { dir: 'auto' }, r.name), count),
      h('ul', { class: 'joint-files' }, r.files.map((f, i) => h('li', {}, h('label', { class: 'check' }, boxes[i], h('span', { class: `kind ${f.kind}` }, KIND[f.kind]), h('span', { class: 'path', dir: 'auto' }, f.path), partly[f.path] && h('span', { class: 'soft' }, 'Only the parts you ticked'))))));
  };
  const ok = await openDialog({ title: 'Commit in several repos', action: 'Commit', wide: true, body: [...repos.map(section), left.length > 0 && h('p', { class: 'soft' }, `Not included. ${left.join(' ')}`), h('label', { class: 'field' }, 'Message for every commit', message)],
    submit: () => { if (!repos.some((r) => r.chosen.size)) throw new Error('Tick at least one file.'); if (!message.value.trim()) throw new Error('Write a commit message first.'); return true; } });
  if (!ok) return;
  const results = await Promise.all(repos.filter((r) => r.chosen.size).map(async (r) => {
    const paths = [...r.chosen];
    try {
      await act(r.id, 'Committing', 'commit', { paths, message: message.value, parts: partsOf(uiOf(r.id), paths) });
      clearCommit(r.id);
      redraw(r.id);
      return { name: r.name, good: true, text: `Committed ${plural(paths.length, 'file')} to ${r.branch}.` };
    } catch (e) { return { name: r.name, good: false, text: asError(e).message }; }
  }));
  if (results.every((r) => r.good)) { toast(`Committed in ${results.map((r) => r.name).join(', ')}.`); return; }
  await openDialog({ title: 'Commit in several repos', cancel: 'Close', body: h('ul', { class: 'results' }, results.map((r) => h('li', { class: r.good ? 'ok' : 'error' }, h('b', {}, r.name), h('span', {}, r.text)))) });
};
