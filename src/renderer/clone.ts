import { h, button, openDialog, asError, plural, toast } from './ui.js';
import { store, api, report, workspace, loadConfig, redrawAll, refreshAll } from './store.js';

/** What is being cloned now, each with how far it is and a way to stop it. */
const going = new Map<string, HTMLElement>();
export const showCloning = ({ address, text }: { address: string; text: string }) => { const el = going.get(address); if (el) el.textContent = text; };
const shareable = (address: string) => address.replace(/^(https?:\/\/)[^/@]*@/i, '$1');

/** Clones one or many repos into a folder and adds them to the open workspace. */
export const cloneRepos = async () => {
  const ws = workspace();
  if (!ws) return;
  const list = h('textarea', { rows: 5, spellcheck: 'false', placeholder: 'https://github.com/company/shop.git' });
  let folder = '';
  const place = h('span', { class: 'soft grow', dir: 'auto' }, 'No folder chosen');
  const pick = button('Choose folder', async () => { const found = await report(api('pickFolder', { title: 'Where should the repos go?' })); if (found) { folder = found; place.textContent = found; } });
  const addresses = () => [...new Set(list.value.split('\n').map((l) => l.trim()).filter(Boolean))];
  const ok = await openDialog({ title: `Clone repos into ${ws.name}`, action: 'Clone', body: [
    h('label', { class: 'field' }, 'Addresses, one per line', list, h('small', {}, 'A colleague can copy theirs with “Copy repo addresses” in the ⋯ menu beside the workspace.')),
    h('div', { class: 'setting' }, h('b', {}, 'Folder'), h('div', { class: 'row' }, place, pick), h('small', {}, 'Each repo gets a folder of its own inside it.'))],
  submit: () => { if (!addresses().length) throw new Error('Paste at least one address.'); if (!folder) throw new Error('Choose a folder first.'); return true; } });
  if (!ok) return;
  const waiting = addresses().map((address, i) => ({ address, i }));
  const results: { good: boolean; name: string; text: string }[] = [];
  const rows = h('ul', {});
  const panel = h('div', { class: 'toast cloning' }, h('div', { class: 'grow' }, h('b', {}, `Cloning ${plural(waiting.length, 'repo')}`), h('small', {}, 'You can go on working.'), rows));
  document.getElementById('toasts')!.append(panel);
  // A few at a time, so a long list doesn't overload the connection.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { address, i } = next;
      const now = h('span', { class: 'soft' }, 'Connecting');
      const row = h('li', {}, h('span', { class: 'grow', dir: 'auto' }, shareable(address).replace(/\/+$/, '').split(/[\\/:]/).at(-1)), now, button('Stop', () => report(api('stopClone', { address, folder })), { class: 'quiet' }));
      rows.append(row);
      going.set(address, now);
      try { const done = await api('cloneRepo', { workspaceId: ws.id, address, folder }); results[i] = done.problem ? { good: false, name: done.name, text: `Cloned, but its submodules are missing. ${done.problem}` } : { good: true, name: done.name, text: 'Cloned' }; } catch (e) { results[i] = { good: false, name: shareable(address), text: asError(e).message }; }
      going.delete(address);
      row.remove();
      await loadConfig();
      redrawAll();
      refreshAll();
    }
  }));
  panel.remove();
  if (results.every((r) => r.good)) { toast(`Cloned ${results.map((r) => r.name).join(', ')}.`); return; }
  await openDialog({ title: 'Clone repos', cancel: 'Close', body: h('ul', { class: 'results' }, results.map((r) => h('li', { class: r.good ? 'ok' : 'error' }, h('b', { dir: 'auto' }, r.name), h('span', {}, r.text)))) });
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
