import { h, openDialog } from './ui.js';
import { store, api, loadConfig, redrawAll, refresh, report } from './store.js';

const withoutLogin = (address: string) => address.replace(/^(https?:\/\/)[^/@]*@/i, '$1');
export const repoSettings = async (id: string) => {
  const repo = store.config.repos[id];
  const state = store.repos[id];
  const setup = await report(api('repoSetup', { repoId: id }));
  if (!setup) return;
  const text = (value: string, placeholder = '') => h('input', { type: 'text', value, placeholder, spellcheck: 'false' });
  const name = text(repo.name);
  const remote = h('select', { value: repo.remote ?? '' }, h('option', { value: '' }, 'None'), setup.remotes.map((r) => h('option', { value: r.name }, r.name)));
  const [who, email] = [text(setup.own.name, setup.own.name ? '' : setup.name), text(setup.own.email, setup.own.email ? '' : setup.email)];
  // Shown without a password that may be in it, and only saved when it was changed.
  const addresses = setup.remotes.map((r) => ({ name: r.name, shown: withoutLogin(r.address), input: text(withoutLogin(r.address)) }));
  const [newName, newAddress] = [text(setup.remotes.length ? '' : 'origin', 'Name'), text('', 'https://github.com/company/shop.git')];
  newName.setAttribute('aria-label', 'Name of the new remote'); newAddress.setAttribute('aria-label', 'Address of the new remote');
  const chosen = new Set(repo.protected);
  const names = [...new Set([...repo.protected, ...(state?.branches ?? []).map((b) => b.name)])];
  const save = async () => {
    if (who.value.trim() !== setup.own.name || email.value.trim() !== setup.own.email) await api('setIdentity', { repoId: id, name: who.value, email: email.value });
    for (const a of addresses) if (a.input.value.trim() !== a.shown) { await api('setRemote', { repoId: id, name: a.name, address: a.input.value }); a.shown = a.input.value.trim(); }
    let use = remote.value || null;
    if (newAddress.value.trim()) {
      const added = await api('setRemote', { repoId: id, name: newName.value, address: newAddress.value });
      if (!setup.remotes.length) use = added.name;
      newAddress.value = ''; // so trying again after another problem doesn't add it twice
    }
    await api('updateRepo', { repoId: id, name: name.value.trim() || repo.name, remote: use, protected: [...chosen] });
    return true;
  };
  const ok = await openDialog({ title: `Settings for ${repo.name}`, action: 'Save settings', body: [
    h('p', { class: 'soft' }, repo.path),
    h('label', { class: 'field' }, 'Name on the board', name),
    h('fieldset', { class: 'fields' }, h('legend', {}, 'Your commits here'), h('small', {}, 'Leave empty to use the name and email of this computer, shown in grey.'),
      h('label', { class: 'field' }, 'Name', who), h('label', { class: 'field' }, 'Email', email)),
    h('fieldset', { class: 'fields' }, h('legend', {}, 'Remotes'), setup.remotes.length > 0 && h('label', { class: 'field' }, 'Fetch from and push to', remote),
      addresses.map((a) => h('label', { class: 'field' }, `Address of ${a.name}`, a.input)),
      h('div', { class: 'field' }, 'Add a remote', h('div', { class: 'row new-remote' }, newName, newAddress))),
    h('fieldset', {}, h('legend', {}, 'Protected branches'), h('small', {}, 'Merging into or pushing these always asks first.'),
      h('div', { class: 'scroll' }, names.map((n) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(n), onchange: (e) => (e.target.checked ? chosen.add(n) : chosen.delete(n)) }), n)))),
  ], submit: save });
  await loadConfig();
  await refresh(id);
  if (ok) redrawAll();
};
