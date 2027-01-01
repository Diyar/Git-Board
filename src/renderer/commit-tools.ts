import { h, openDialog, openMenu, toast } from './ui.js';
import { uiOf, api, redraw, report } from './store.js';
import { withCoAuthors } from './co-authors.js';

const useTemplate = async (id: string) => {
  const help = await report(api('commitHelp', { repoId: id }));
  if (!help) return;
  if (!help.template) { toast('This repo has no commit template. Git’s setting commit.template names the file that holds one.'); return; }
  const ui = uiOf(id);
  ui.message = ui.message.trim() ? `${ui.message.trimEnd()}\n\n${help.template}` : help.template;
  redraw(id);
};
const addCoAuthors = async (id: string) => {
  const help = await report(api('commitHelp', { repoId: id }));
  if (!help) return;
  if (!help.people.length) { toast('Nobody else has committed here yet, so there is no one to choose.'); return; }
  const chosen = new Set<string>();
  const list = h('div', { class: 'scroll' });
  const draw = (words: string) => {
    const found = help.people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(words.trim().toLowerCase()));
    list.replaceChildren(...(found.length ? found.map((p) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(p.email), onchange: (e) => (e.target.checked ? chosen.add(p.email) : chosen.delete(p.email)) }), h('span', { dir: 'auto' }, p.name), h('span', { class: 'soft' }, p.email))) : [h('p', { class: 'empty' }, 'Nobody matches.')]));
  };
  draw('');
  const ok = await openDialog({ title: 'Add co-authors', action: 'Add to the message', body: [h('p', { class: 'soft' }, 'People who committed in this repo, most active first.'), h('input', { type: 'search', placeholder: 'Find by name or email', 'aria-label': 'Find a person', spellcheck: 'false', oninput: (e) => draw(e.target.value) }), list],
    submit: () => { if (!chosen.size) throw new Error('Tick at least one person.'); return true; } });
  if (!ok) return;
  const ui = uiOf(id);
  ui.message = withCoAuthors(ui.message, help.people.filter((p) => chosen.has(p.email)));
  redraw(id);
};
export const commitMenu = (id: string) => (e: MouseEvent & { currentTarget: HTMLElement }) => openMenu(e.currentTarget, [
  { label: 'Add co-authors', run: () => addCoAuthors(id) }, { label: 'Use the repo’s template', run: () => useTemplate(id) }]);
