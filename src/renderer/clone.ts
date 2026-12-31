import { h, button, openDialog, asError, plural, toast } from './ui.js';
import { store, api, report, workspace, loadConfig, redrawAll, refreshAll } from './store.js';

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
  toast(`Cloning ${plural(waiting.length, 'repo')}. Large ones take a while, and you can go on working.`);
  // A few at a time, so a long list doesn't overload the connection.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { address, i } = next;
      try { results[i] = { good: true, name: (await api('cloneRepo', { workspaceId: ws.id, address, folder })).name, text: 'Cloned' }; } catch (e) { results[i] = { good: false, name: address.replace(/^(https?:\/\/)[^/@]*@/i, '$1'), text: asError(e).message }; }
      await loadConfig();
      redrawAll();
      refreshAll();
    }
  }));
  if (results.every((r) => r.good)) { toast(`Cloned ${results.map((r) => r.name).join(', ')}.`); return; }
  await openDialog({ title: 'Clone repos', cancel: 'Close', body: h('ul', { class: 'results' }, results.map((r) => h('li', { class: r.good ? 'ok' : 'error' }, h('b', { dir: 'auto' }, r.name), h('span', {}, r.text)))) });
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
