import { h, button, openDialog, openMenu, plural, toast } from './ui.js';
import { store, act, api, editorName, loadConfig, redrawAll, refreshAll, report, run, workspace } from './store.js';
import type { Submodule, Worktree } from '../shared/types.js';

/** The folders a repo is checked out in, so two branches can be open at the same time. */
export const showWorktrees = async (id: string) => {
  const repo = store.config.repos[id];
  const list = h('ul', { class: 'folders' });
  const add = h('div', { class: 'setting' });
  let parent = repo.path.replace(/[\\/][^\\/]+[\\/]?$/, '');
  const onBoard = (path: string) => Object.values(store.config.repos).some((r) => r.path.toLowerCase() === path.toLowerCase() && workspace()?.repoIds.includes(r.id));
  const show = async (path: string) => { const ws = workspace(); if (!ws) return; await report(api('addRepos', { workspaceId: ws.id, paths: [path] })); await loadConfig(); redrawAll(); refreshAll(); };
  const row = (w: Worktree) => h('li', {}, h('div', { class: 'grow' }, h('b', { dir: 'auto' }, w.branch ?? 'Not on a branch'), h('small', { dir: 'auto' }, `${w.path}${w.here ? '. This repo' : w.missing ? '. The folder is gone' : ''}`)),
    !w.here && !w.missing && button('Open', (e) => openMenu(e.currentTarget, [
      { label: 'On this board', disabled: onBoard(w.path), run: async () => { await show(w.path); draw(); } },
      { label: `In ${editorName()}`, run: () => report(api('openWorktree', { repoId: id, path: w.path, with: 'editor' })) },
      { label: 'Folder', run: () => report(api('openWorktree', { repoId: id, path: w.path, with: 'folder' })) },
      { label: 'Terminal', run: () => report(api('openWorktree', { repoId: id, path: w.path, with: 'terminal' })) }], e.currentTarget.closest('dialog')), { 'aria-haspopup': 'menu' }),
    !w.here && !w.main && button('Remove', async () => { await run(id, 'Removing the worktree', 'removeWorktree', { path: w.path }, 'Worktree removed. Its branch is still here.'); await loadConfig(); redrawAll(); draw(); }, { class: 'danger-text', disabled: w.locked, title: w.locked ? 'This worktree is locked' : null }));
  const draw = async () => {
    const found = await report(api('worktrees', { repoId: id }));
    if (!found) return;
    list.replaceChildren(...found.map(row));
    const free = (store.repos[id]?.branches ?? []).filter((b) => !found.some((w) => w.branch === b.name));
    if (!free.length) { add.replaceChildren(h('p', { class: 'soft' }, 'Every local branch is already open in a folder.')); return; }
    const named = () => `${repo.name}-${branch.value}`.replace(/[<>:"/\\|?*]/g, '-');
    const branch = h('select', { onchange: () => { name.value = named(); } }, free.map((b) => h('option', { value: b.name }, b.name)));
    const name = h('input', { type: 'text', spellcheck: 'false' });
    name.value = named();
    const place = h('span', { class: 'soft grow', dir: 'auto' }, parent);
    const board = h('input', { type: 'checkbox', checked: true });
    add.replaceChildren(h('h3', {}, 'Open a branch in a folder of its own'), h('label', { class: 'field' }, 'Branch', branch), h('label', { class: 'field' }, 'New folder', name),
      h('div', { class: 'row' }, h('span', {}, 'Inside'), place, button('Choose folder', async () => { const to = await report(api('pickFolder', { title: 'Where should the new folder go?' })); if (to) { parent = to; place.textContent = to; } })),
      h('label', { class: 'check' }, board, 'Show it on this board'),
      h('div', {}, button('Add worktree', async (e) => {
        e.currentTarget.disabled = true;
        const made = await run(id, 'Adding a worktree', 'addWorktree', { branch: branch.value, parent, name: name.value }, `Opened ${branch.value} in ${name.value}.`);
        if (made && board.checked) await show(made.path);
        if (made) draw(); else e.target.disabled = false;
      }, { class: 'primary' })));
  };
  draw();
  await openDialog({ title: `Worktrees of ${repo.name}`, cancel: 'Close', wide: true, body: [h('p', { class: 'soft' }, 'A worktree is a second folder of the same repo, with another branch open in it. Commits made in one are in all of them.'), list, add] });
};

const STATES: Record<Submodule['state'], string> = { ok: 'Up to date', missing: 'Not downloaded yet', moved: 'At another commit than this repo asks for', conflict: 'Has a conflict' };
export const showSubmodules = async (id: string) => {
  const found = await report(api('submodules', { repoId: id }));
  if (!found) return;
  const off = found.filter((s) => s.state !== 'ok');
  const moved = off.some((s) => s.state === 'moved');
  const done = await openDialog({ title: `Submodules of ${store.config.repos[id].name}`, cancel: 'Close', action: off.length ? `Update ${plural(off.length, 'submodule')}` : undefined, body: [
    !found.length ? h('p', { class: 'empty' }, 'No submodules here.') : h('ul', { class: 'folders' }, found.map((s) => h('li', {}, h('div', { class: 'grow' }, h('b', { dir: 'auto' }, s.path), h('small', {}, STATES[s.state]))))),
    moved && h('p', { class: 'soft' }, 'Updating puts a submodule back at the commit this repo asks for. Commits you made in it without a branch become hard to find, so put those on a branch first. Git refuses where uncommitted changes would be overwritten.')],
  submit: () => act(id, 'Updating submodules', 'updateSubmodules') });
  if (done) toast('Submodules updated.');
};
