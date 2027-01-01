import { h, button, os, asError, openDialog, toast, type Child } from './ui.js';
import { store, api, report, loadConfig, refreshAll } from './store.js';
import { aiPage } from './ai.js';
import { diffLook } from './diff.js';
import { shortcutList } from './shortcuts.js';
import { updateText, watchUpdate } from './update.js';
import type { ApiArgs, ApiName, ApiValue, Prefs, UpdateState } from '../shared/types.js';

/** Puts the saved look on the page. Light and dark come from the main process, which also recolours the window frame. */
export const applyPrefs = () => {
  const { accent, darkAccent, dark, density, text, sideBySide } = store.config.prefs;
  diffLook.sideBySide = sideBySide;
  diffLook.save = (on) => { store.config.prefs.sideBySide = on; return report(api('setPrefs', { prefs: { sideBySide: on } })); };
  Object.assign(document.documentElement.dataset, { accent, darkAccent, dark, density, text });
};
const save = async (prefs: Partial<Prefs>) => { await report(api('setPrefs', { prefs })); await loadConfig(); applyPrefs(); };

export type PageName = 'Appearance' | 'General' | 'Fetching' | 'Editor' | 'Shortcuts' | 'AI' | 'Backup' | 'About';
/** A set of choices where one is always on. Saves as soon as it is picked. */
const choice = <K extends keyof Prefs>(label: string, key: K, options: [value: Prefs[K], name: string][], { hint, swatch = false }: { hint?: string; swatch?: boolean } = {}) => h('fieldset', { class: 'setting' },
  h('legend', {}, label), hint && h('small', {}, hint),
  h('div', { class: swatch ? 'swatches' : 'segments' }, options.map(([value, name]) => h('label', { 'data-swatch': swatch && `${key}-${value}` },
    h('input', { type: 'radio', name: key, checked: store.config.prefs[key] === value, onchange: () => save({ [key]: value } as Partial<Prefs>) }), h('span', {}, name)))));

const toggle = (key: 'tray' | 'startup' | 'updates' | 'pullRequests', title: string, text: string) => h('label', { class: 'switch' }, h('span', {}, h('b', {}, title), h('small', {}, text)),
  h('input', { type: 'checkbox', role: 'switch', checked: store.config.prefs[key], onchange: (e) => save({ [key]: e.target.checked }) }));

const pages: Record<PageName, (parts: { page: HTMLElement; close: () => void }) => Child[]> = {
  Appearance: () => [
    choice('Theme', 'theme', [['system', 'Same as system'], ['light', 'Light'], ['dark', 'Dark']]),
    choice('Dark mode background', 'dark', [['black', 'Black'], ['grey', 'Grey'], ['blue', 'Blue']]),
    choice('Dark mode accent', 'darkAccent', [['yellow', 'Yellow'], ['blue', 'Blue'], ['teal', 'Teal'], ['violet', 'Violet'], ['graphite', 'Graphite']], { swatch: true }),
    choice('Light mode accent', 'accent', [['blue', 'Blue'], ['teal', 'Teal'], ['violet', 'Violet'], ['graphite', 'Graphite']], { swatch: true }),
    choice('Text size', 'text', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]),
    choice('Spacing', 'density', [['comfortable', 'Comfortable'], ['compact', 'Compact']], { hint: 'Compact fits more branches on the screen.' }),
  ],
  General: () => [
    toggle('tray', os === 'mac' ? 'Keep running in the menu bar' : 'Keep running beside the clock', `Closing the window hides it, and Git Board goes on checking for new commits. To close it for real, ${os === 'mac' ? 'click its icon in the menu bar' : 'right-click its icon beside the clock'} and choose Quit.${os === 'linux' ? ' If your desktop shows no such icons, start Git Board again to bring the window back.' : ''}`),
    os !== 'linux' && toggle('startup', os === 'mac' ? 'Open at login' : 'Start with Windows', 'Starts hidden when the setting above is on.'),
    choice('Before pushing, show what goes out', 'pushReview', [['always', 'Every time'], ['problems', 'Only problems']], { hint: 'Problems are conflict markers, what looks like passwords or keys, and commits you have not pulled yet.' }),
  ],
  Fetching: () => {
    const often = choice('How often', 'fetchMinutes', [[5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']]);
    often.disabled = !store.config.prefs.autoFetch;
    return [
      h('label', { class: 'switch' }, h('span', {}, h('b', {}, 'Fetch automatically'), h('small', {}, 'Checks the remotes of the open workspace for new commits. Your branches and files are not changed.')),
        h('input', { type: 'checkbox', role: 'switch', checked: store.config.prefs.autoFetch, onchange: (e) => { often.disabled = !e.target.checked; save({ autoFetch: e.target.checked }); } })),
      often,
      h('label', { class: 'switch' }, h('span', {}, h('b', {}, 'Notify me'), h('small', {}, 'A notification when automatic fetching finds new commits for one of your branches, when a merge sequence is newly expected to conflict, and when pull requests are shown below, when one fails its checks, gets a review or waits for yours. Only while Git Board is running and another window is in front.')),
        h('input', { type: 'checkbox', role: 'switch', checked: store.config.prefs.notify, onchange: (e) => save({ notify: e.target.checked }) })),
      toggle('pullRequests', 'Show pull requests', 'Shows the open pull requests of your branches, with their checks and reviews, beside each branch and under Today, and those that wait for your review. For this, Git Board asks GitHub, GitLab, Azure DevOps or Bitbucket with the sign-in git already uses for that repo. It only reads, and sends that sign-in nowhere else.'),
    ];
  },
  Editor: ({ page }) => {
    const { editorProgram } = store.config.prefs;
    const own = editorProgram.split(/[\\/]/).at(-1)!.replace(/\.(exe|app)$/i, '');
    return [choice('Open files and repos in', 'editor', [['vscode', 'VS Code'], ['cursor', 'Grok Build'], ...(own ? [['custom', own] as [Prefs['editor'], string]] : [])], { hint: 'Grok Build is the new name of Cursor. Used by Open beside a changed file, and by the ⋯ menu of a repo.' }),
      h('div', { class: 'setting' }, h('b', {}, 'Another program'), h('small', { dir: 'auto' }, editorProgram || 'Any editor that can open a file or folder you drop on it.'),
        h('div', {}, button('Choose program', async () => { if (await report(api('pickEditor'))) { await loadConfig(); page.replaceChildren(...h('div', {}, pages.Editor({ page, close: () => undefined })).childNodes); } })))];
  },
  Shortcuts: () => [h('dl', { class: 'shortcuts' }, shortcutList(os === 'mac').flatMap(([keys, what]) => [h('dt', {}, keys), h('dd', {}, what)]))],
  AI: ({ page }) => aiPage(page),
  Backup: ({ close }) => [
    h('div', { class: 'setting' }, h('b', {}, 'Export settings'), h('small', {}, 'Saves your workspaces, sequences and preferences to a file. No passwords are included.'),
      h('div', {}, button('Export settings', () => report(api('exportSettings')).then((v) => v && toast('Settings exported.'))))),
    h('div', { class: 'setting' }, h('b', {}, 'Import settings'), h('small', {}, 'Replaces everything on this board with the contents of an exported file. Repos on disk are not touched.'),
      h('div', {}, button('Import settings', async () => { if (await update('importSettings', {}) === true) { applyPrefs(); close(); toast('Settings imported.'); } }))),
  ],
  About: () => {
    const facts = h('dl', {}, h('dt', {}, 'Loading'));
    api('getInfo').then((i) => facts.replaceChildren(...[['Git Board', i.version], ['Git', i.git], ['Settings file', i.settingsFile]].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])), (e) => { facts.textContent = asError(e).message; });
    const found = h('p', { class: 'soft', role: 'status' });
    const look = button('Check for updates', async () => {
      look.disabled = true;
      const state = await report(api('checkUpdate')); // where updates install themselves, this includes the download
      look.disabled = false;
      show(state);
    });
    const show = (state?: UpdateState) => { found.textContent = state ? updateText(state) : ''; look.hidden = state?.status === 'off'; };
    watchUpdate(show);
    api('getUpdate').then(show, () => {});
    return [facts, found, h('div', {}, look, ' ', button('Open settings folder', () => report(api('openSettingsFolder')))),
      toggle('updates', os === 'mac' ? 'Tell me about new versions' : 'Update automatically', os === 'mac' ? 'Looks for a new version now and then. You download and install it yourself.' : 'Downloads new versions in the background. They are installed when you restart Git Board.')];
  },
};

/** Runs an action that changes the board, then draws it again. */
export type Update = <K extends ApiName>(name: K, args: ApiArgs<K>) => Promise<ApiValue<K> | true | undefined>;
let update: Update;
/** The board tells this module once how to reload itself after an import. */
export const onImport = (fn: Update) => { update = fn; };
export const openSettings = async (first: PageName = 'Appearance') => {
  const page = h('div', { class: 'settings-page' });
  const close = () => page.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
  const show = (name: PageName) => {
    for (const b of nav.children) b.setAttribute('aria-selected', String(b.textContent === name));
    page.replaceChildren(...h('div', {}, pages[name]({ page, close })).childNodes);
  };
  const nav: HTMLDivElement = h('div', { class: 'settings-nav', role: 'tablist' }, (Object.keys(pages) as PageName[]).map((name) => button(name, () => show(name), { role: 'tab' })));
  show(first);
  await openDialog({ title: 'Settings', cancel: 'Done', wide: true, body: h('div', { class: 'settings' }, nav, page) });
  refreshAll();
};
