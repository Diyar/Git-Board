import { h, button, openDialog, asError, plural, toast } from './ui.js';
import { store, api, report, workspace, loadConfig, redrawAll, refreshAll } from './store.js';

/** What is being cloned now, each with how far it is and a way to stop it. */
const going = new Map<string, HTMLElement>();
export const showCloning = ({ address, text }: { address: string; text: string }) => { const el = going.get(address); if (el) el.textContent = text; };
const shareable = (address: string) => address.replace(/^(https?:\/\/)[^/@]*@/i, '$1');

interface Wanted { address: string; work: () => Promise<{ name: string; problem: string | null; isNew?: boolean }> }
/** Gets repos one after another, a few at a time, and shows how far each is. One that fails doesn't stop the others. */
const getAll = async (title: string, folder: string, wanted: Wanted[]) => {
  const waiting = wanted.map((w, i) => ({ ...w, i }));
  const results: { good: boolean; name: string; text: string }[] = [];
  const rows = h('ul', {});
  const panel = h('div', { class: 'toast cloning' }, h('div', { class: 'grow' }, h('b', {}, title), h('small', {}, 'You can go on working.'), rows));
  document.getElementById('toasts')!.append(panel);
  // A few at a time, so a long list doesn't overload the connection.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { address, work, i } = next;
      const now = h('span', { class: 'soft' }, 'Connecting');
      const row = h('li', {}, h('span', { class: 'grow', dir: 'auto' }, shareable(address).replace(/\/+$/, '').split(/[\\/:]/).at(-1)), now, button('Stop', () => report(api('stopClone', { address, folder })), { class: 'quiet' }));
      rows.append(row);
      going.set(address, now);
      try { const done = await work(); results[i] = done.problem ? { good: false, name: done.name, text: `Cloned, but its submodules are missing. ${done.problem}` } : { good: true, name: done.name, text: done.isNew === false ? 'Was here already' : 'Cloned' }; } catch (e) { results[i] = { good: false, name: shareable(address), text: asError(e).message }; }
      going.delete(address);
      row.remove();
      await loadConfig();
      redrawAll();
      refreshAll();
    }
  }));
  panel.remove();
  if (results.every((r) => r.good)) { toast(`Ready: ${results.map((r) => r.name).join(', ')}.`); return; }
  await openDialog({ title, cancel: 'Close', body: h('ul', { class: 'results' }, results.map((r) => h('li', { class: r.good ? 'ok' : 'error' }, h('b', { dir: 'auto' }, r.name), h('span', {}, r.text)))) });
};
const folderPicker = (title: string) => {
  const chosen = { folder: '' };
  const place = h('span', { class: 'soft grow', dir: 'auto' }, 'No folder chosen');
  const pick = button('Choose folder', async () => { const found = await report(api('pickFolder', { title })); if (found) { chosen.folder = found; place.textContent = found; } });
  return { chosen, row: h('div', { class: 'row' }, place, pick) };
};
/** Saves the open workspace for someone else: where its repos come from, their sequences and protected branches. */
export const saveWorkspace = async () => {
  const ws = workspace();
  const done = ws && await report(api('saveWorkspaceFile', { workspaceId: ws.id }));
  if (done?.saved) toast(`Saved. Someone else can open it with Add repos, Whole workspace from a file.${done.without.length ? ` Not in it, because they have no remote: ${done.without.join(', ')}.` : ''}`);
};
/** Makes a workspace from such a file: clones what isn't here yet and sets everything up. */
export const setUpWorkspace = async () => {
  const shared = await report(api('openWorkspaceFile'));
  if (!shared) return;
  const name = h('input', { type: 'text', value: shared.name, spellcheck: 'false' });
  const on = new Set(shared.repos);
  const { chosen, row } = folderPicker('Where should the repos go?');
  const ok = await openDialog({ title: 'Set up a workspace', action: 'Set up', wide: true, body: [
    h('label', { class: 'field' }, 'Name', name),
    h('div', { class: 'setting' }, h('b', {}, 'Repos'), h('small', {}, 'Only go on if you know these addresses. Repos that are on your board or in the folder already are used as they are.'),
      h('ul', { class: 'each-repo scroll' }, shared.repos.map((r) => h('li', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => (e.target.checked ? on.add(r) : on.delete(r)) }), h('b', { dir: 'auto' }, r.name)), h('span', { class: 'soft', dir: 'auto' }, `${shareable(r.address)}${r.sequences.length ? `, ${plural(r.sequences.length, 'merge sequence')}` : ''}`))))),
    h('div', { class: 'setting' }, h('b', {}, 'Folder'), row, h('small', {}, 'Each repo gets a folder of its own inside it.'))],
  submit: () => { if (!name.value.trim()) throw new Error('Give the workspace a name.'); if (!on.size) throw new Error('Tick at least one repo.'); if (!chosen.folder) throw new Error('Choose a folder first.'); return true; } });
  if (!ok) return;
  const ws = await report(api('addWorkspace', { name: name.value }));
  if (!ws) return;
  store.today = false;
  await loadConfig();
  redrawAll();
  await getAll(`Setting up ${ws.name}`, chosen.folder, shared.repos.filter((r) => on.has(r)).map((repo) => ({ address: repo.address, work: () => api('setUpRepo', { workspaceId: ws.id, folder: chosen.folder, repo }) })));
};

/** Clones one or many repos into a folder and adds them to the open workspace. */
export const cloneRepos = async () => {
  const ws = workspace();
  if (!ws) return;
  const list = h('textarea', { rows: 5, spellcheck: 'false', placeholder: 'https://github.com/company/shop.git' });
  const { chosen, row } = folderPicker('Where should the repos go?');
  const addresses = () => [...new Set(list.value.split('\n').map((l) => l.trim()).filter(Boolean))];
  const ok = await openDialog({ title: `Clone repos into ${ws.name}`, action: 'Clone', body: [
    h('label', { class: 'field' }, 'Addresses, one per line', list, h('small', {}, 'A colleague can copy theirs with “Copy repo addresses” in the ⋯ menu beside the workspace.')),
    h('div', { class: 'setting' }, h('b', {}, 'Folder'), row, h('small', {}, 'Each repo gets a folder of its own inside it.'))],
  submit: () => { if (!addresses().length) throw new Error('Paste at least one address.'); if (!chosen.folder) throw new Error('Choose a folder first.'); return true; } });
  if (!ok) return;
  const wanted = addresses().map((address) => ({ address, work: () => api('cloneRepo', { workspaceId: ws.id, address, folder: chosen.folder }) }));
  await getAll(`Cloning ${plural(wanted.length, 'repo')}`, chosen.folder, wanted);
};
/** Makes a new, empty repo and puts it on the open workspace. */
export const newRepo = async () => {
  const ws = workspace();
  if (!ws) return;
  const name = h('input', { type: 'text', spellcheck: 'false' });
  let folder = '';
  const place = h('span', { class: 'soft grow', dir: 'auto' }, 'No folder chosen');
  const pick = button('Choose folder', async () => { const found = await report(api('pickFolder', { title: 'Where should the repo go?' })); if (found) { folder = found; place.textContent = found; } });
  const made = await openDialog({ title: `New repo in ${ws.name}`, action: 'Create repo', body: [h('label', { class: 'field' }, 'Name', name), h('div', { class: 'setting' }, h('b', {}, 'Folder'), h('div', { class: 'row' }, place, pick), h('small', {}, 'The repo gets a folder of its own inside it. Connect it to a remote later under Repo settings.'))],
    submit: () => { if (!name.value.trim()) throw new Error('Give the repo a name.'); if (!folder) throw new Error('Choose a folder first.'); return api('initRepo', { workspaceId: ws.id, folder, name: name.value }); } });
  if (made) { await loadConfig(); redrawAll(); refreshAll(); toast(`Created ${made.name}.`); }
};
/** A list a colleague can paste into Clone repos. */
export const copyAddresses = async () => {
  const ws = workspace();
  const found = ws && await report(api('workspaceAddresses', { workspaceId: ws.id }));
  if (!found) return;
  if (!found.addresses.length) { toast('None of these repos has a remote, so there is no address to copy.', 'error'); return; }
  await report(api('copyText', { text: found.addresses.join('\n') }));
  toast(`Copied ${plural(found.addresses.length, 'address', 'addresses')}.${found.without.length ? ` No remote: ${found.without.join(', ')}.` : ''}`);
};
