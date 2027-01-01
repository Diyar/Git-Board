import { h, button, ago, closeDialog, openDialog, plural } from './ui.js';
import { store, api, report, showInHistory } from './store.js';
import { highlight } from './highlight.js';

/** Every line of a file with who last changed it. */
export const showBlame = async (id: string, path: string) => {
  const found = await report(api('blame', { repoId: id, path }));
  if (!found) return;
  const body = h('div', { class: 'blame', tabindex: '0' });
  const line = ({ oid, text }: typeof found.lines[number], i: number) => {
    const commit = oid ? found.commits[oid] : null;
    const first = i === 0 || found.lines[i - 1].oid !== oid; // named once for lines that belong together
    return h('div', { class: first ? 'first' : '' },
      h('span', { class: 'who' }, first && (commit && oid ? button(`${commit.author}, ${ago(commit.date)}`, () => { closeDialog(body); showInHistory(id, oid); }, { class: 'quiet', title: `${commit.subject}\nShow in History` }) : h('span', { class: 'soft' }, 'Not committed yet'))),
      h('span', { class: 'number' }, i + 1), h('code', { dir: 'auto' }, highlight(text, path).map(([t, kind]) => (kind ? h('span', { class: `code-${kind}` }, t) : t))));
  };
  body.append(...found.lines.map(line));
  if (!found.lines.length) body.append(h('p', { class: 'empty' }, 'This file is empty.'));
  await openDialog({ title: 'Who changed each line', cancel: 'Close', wide: 'review', body: [h('p', { class: 'soft', dir: 'auto' }, `${path}, in ${store.config.repos[id].name}. Choose a name to see that commit in History.`), body, found.more > 0 && h('p', { class: 'soft' }, `${plural(found.more, 'more line')} not shown.`)] });
};
