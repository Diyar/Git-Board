import { h, openDialog, openMenu, plural, toast } from './ui.js';
import { store, uiOf, api, redraw, report, run } from './store.js';
import { withCoAuthors } from './co-authors.js';

const useTemplate = async (id: string) => {
  const help = await report(api('commitHelp', { repoId: id }));
  if (!help) return;
  if (!help.template) { toast('This repo has no commit template. Git’s setting commit.template names the file that holds one.'); return; }
  const ui = uiOf(id);
  ui.message = ui.message.trim() ? `${ui.message.trimEnd()}\n\n${help.template}` : help.template;
  redraw(id);
};
/** Lets the user choose people who committed in these repos. Null when nobody was chosen. */
export const pickCoAuthors = async (ids: string[]) => {
  const found = await report(Promise.all(ids.map((id) => api('commitHelp', { repoId: id }))));
  if (!found) return null;
  const people = [...new Map(found.flatMap((x) => x.people).map((p) => [p.email.toLowerCase(), p])).values()];
  if (!people.length) { toast('Nobody else has committed here yet, so there is no one to choose.'); return null; }
  const chosen = new Set<string>();
  const list = h('div', { class: 'scroll' });
  const draw = (words: string) => {
    const found = people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(words.trim().toLowerCase()));
    list.replaceChildren(...(found.length ? found.map((p) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(p.email), onchange: (e) => (e.target.checked ? chosen.add(p.email) : chosen.delete(p.email)) }), h('span', { dir: 'auto' }, p.name), h('span', { class: 'soft' }, p.email))) : [h('p', { class: 'empty' }, 'Nobody matches.')]));
  };
  draw('');
  const ok = await openDialog({ title: 'Add co-authors', action: 'Add to the message', body: [h('p', { class: 'soft' }, ids.length > 1 ? 'People who committed in these repos.' : 'People who committed in this repo, most active first.'), h('input', { type: 'search', placeholder: 'Find by name or email', 'aria-label': 'Find a person', spellcheck: 'false', oninput: (e) => draw(e.target.value) }), list],
    submit: () => { if (!chosen.size) throw new Error('Tick at least one person.'); return true; } });
  return ok ? people.filter((p) => chosen.has(p.email)) : null;
};
const addCoAuthors = async (id: string) => {
  const people = await pickCoAuthors([id]);
  if (!people) return;
  const ui = uiOf(id);
  ui.message = withCoAuthors(ui.message, people);
  redraw(id);
};
/** Takes changes out of the files. They stay in a stash until the user deletes that. */
export const discard = async (id: string, paths: string[]) => {
  if (!await run(id, 'Discarding', 'discard', { paths }, 'Discarded. You find it under Stashes until you delete it there.')) return;
  const ui = uiOf(id);
  ui.open = null;
  for (const p of paths) { ui.skip.delete(p); ui.left.delete(p); }
  redraw(id);
};
export const commitMenu = (id: string, ticked: string[]) => (e: MouseEvent & { currentTarget: HTMLElement }) => openMenu(e.currentTarget, [
  { label: 'Add co-authors', run: () => addCoAuthors(id) }, { label: 'Use the repo’s template', run: () => useTemplate(id) },
  { label: `Discard ${plural(ticked.length, 'ticked file')}`, danger: true, disabled: !ticked.length || !!store.busy[id] || !store.repos[id]?.head || !!store.repos[id].head?.unborn, run: () => discard(id, ticked) }]);
