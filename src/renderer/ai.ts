import { h, button, asError, openDialog, toast, plural, type Child } from './ui.js';
import { store, uiOf, api, act, report, redraw } from './store.js';
import { openSettings } from './settings.js';
import type { AiFields, FixSuggestion, ProviderId } from '../shared/types.js';

const ready = () => store.ai.provider !== 'none';
/** Marks a repo as waiting for the AI while `work` runs. What it waits for is shown on the matching button. */
const waiting = async <T>(id: string, what: string, work: () => Promise<T>) => {
  const ui = uiOf(id);
  ui.asking = what;
  redraw(id);
  try { return await work(); } finally { if (ui.asking === what) ui.asking = null; redraw(id); }
};
const stopButton = (id: string) => button('Stop AI', () => api('stopAi', { repoId: id }), { 'data-key': 'stop-ai' });
const failed = (problem: unknown) => { const e = asError(problem); if (e.code !== 'AI_STOPPED') toast(e.message, 'error'); };

export const writeButton = (id: string, paths: string[], disabled: boolean) => {
  const ui = uiOf(id);
  if (ui.asking === 'commit') return [h('span', { class: 'busy' }, 'Writing a message'), stopButton(id)];
  return button('Write with AI', async () => {
    if (!ready()) { openSettings('AI'); return; }
    try {
      const r = await waiting(id, 'commit', () => api('suggestCommit', { repoId: id, paths, notes: ui.message }));
      ui.message = r.message;
      redraw(id);
      const left = [r.notSent.length && `Not sent, because they may hold secrets: ${r.notSent.join(', ')}.`, r.shortened.length && `Too long to send in full: ${r.shortened.join(', ')}.`].filter(Boolean);
      if (left.length) toast(left.join('\n'));
    } catch (e) { failed(e); }
  }, { class: 'i-ai', disabled: disabled || !!ui.asking, 'data-key': 'write-ai', title: 'Suggest a message for the ticked files. Anything you typed is used as a hint.' });
};

const review = async (id: string, s: FixSuggestion, place: string) => {
  const state = store.repos[id];
  if (state?.state !== 'ok') return null;
  const { head, run } = state;
  const from = run?.status === 'resolving' ? run.steps[run.index].from.replace(/^refs\/(heads|remotes)\//, '') : 'the branch being merged';
  const fields = s.regions.map((r) => h('textarea', { value: r.suggestion, spellcheck: 'false', dir: 'auto', rows: Math.min(16, Math.max(2, r.suggestion.split('\n').length + 1)), 'aria-label': `New text for the conflict at line ${r.line}` }));
  const side = (title: string, text: string, i: number) => h('div', {}, h('div', { class: 'side-head' }, h('b', { dir: 'auto' }, title), button('Use this', () => { fields[i].value = text; }, { class: 'quiet' })), h('pre', { dir: 'auto' }, text || '(nothing)'));
  return openDialog({
    title: `Fix ${s.path}${place}`, wide: 'review', action: 'Use this fix', cancel: 'Not now',
    body: [
      h('p', { class: 'soft' }, `Suggested by ${store.ai.providers.find((p) => p.id === store.ai.provider)?.name}. Check it and edit it if needed. Using it changes ${plural(s.regions.length, 'conflict')} in this file and marks it resolved. Nothing is committed yet.`),
      !s.whole && h('p', { class: 'soft' }, 'This file is very long, so the AI only saw the parts around the conflicts.'),
      s.regions.map((r, i) => h('section', { class: 'conflict' },
        h('div', { class: 'row' }, h('h3', {}, `Line ${r.line}`), !r.sure && h('span', { class: 'check-this' }, 'Check this one carefully')),
        r.note && h('p', { dir: 'auto' }, r.note),
        h('div', { class: 'sides' }, side(`Yours, ${head.branch}`, r.ours, i), side(`Theirs, ${from}`, r.theirs, i)),
        h('div', { class: 'side-head' }, h('b', {}, 'Result'), button('Use the suggestion', () => { fields[i].value = r.suggestion; }, { class: 'quiet' })), fields[i])),
    ],
    submit: async () => { await act(id, 'Applying the fix', 'applyFix', { path: s.path, stamp: s.stamp, texts: fields.map((f) => f.value) }); return true; },
  });
};
/** Asks for a fix for each file in turn. Every one is shown for approval before it is written. */
export const fixWithAi = async (id: string, paths: string[]) => {
  if (!ready()) { openSettings('AI'); return; }
  let fixed = 0;
  for (const [i, path] of paths.entries()) {
    try {
      const s = await waiting(id, path, () => api('suggestFix', { repoId: id, path }));
      if (!(await review(id, s, paths.length > 1 ? ` (${i + 1} of ${paths.length})` : ''))) break;
      fixed++;
    } catch (problem) {
      const e = asError(problem);
      failed(paths.length > 1 && e.code !== 'AI_STOPPED' ? Object.assign(new Error(`${path}: ${e.message}`), { code: e.code }) : e);
      if (/^AI_(?!ANSWER|PRIVATE|REFUSED)/.test(e.code ?? '')) break; // the next file would fail the same way
    }
  }
  if (fixed) toast(`${plural(fixed, 'file')} fixed. Continue the merge when you are ready.`);
};
export const fixButton = (id: string, path: string, disabled: boolean): Child => (uiOf(id).asking === path ? [h('span', { class: 'busy' }, 'Asking AI'), stopButton(id)]
  : button('Fix with AI', () => fixWithAi(id, [path]), { class: 'i-ai', disabled: disabled || !!uiOf(id).asking, 'data-key': `fix-${path}` }));

const NOTES: Record<ProviderId, string> = {
  claude: 'Anthropic keeps requests to Claude Opus 5.6 for 30 days. Without a key here, Git Board uses ANTHROPIC_API_KEY or your “ant auth login” sign-in if this computer has one.',
  openai: 'Git Board asks OpenAI not to store the request as a saved response.',
  google: 'On Google’s free tier, Google may use what you send to improve its products and people may read it. The paid tier doesn’t.',
  compatible: 'For servers that speak the OpenAI format, such as Ollama, LM Studio or OpenRouter. A key is only used for the address it was saved for.',
};
export const loadAi = async () => { store.ai = await api('getAi'); };
export const aiPage = (page: HTMLElement): Child[] => {
  const refreshPage = async () => { await loadAi(); page.replaceChildren(...h('div', {}, aiPage(page)).childNodes); };
  const save = async (fields: AiFields) => { await report(api('setAi', fields)); await refreshPage(); };
  const { provider, providers, models, baseURL, hasKey } = store.ai;
  const info = providers.find((p) => p.id === provider);
  const pick = h('fieldset', { class: 'setting' }, h('legend', {}, 'Provider'), h('div', { class: 'segments' }, [{ id: 'none' as const, name: 'Off' }, ...providers].map((p) => h('label', {},
    h('input', { type: 'radio', name: 'ai', checked: provider === p.id, onchange: () => save({ provider: p.id }) }), h('span', {}, p.name)))));
  if (!info || provider === 'none') return [pick, h('p', { class: 'soft' }, 'Choose a provider to write commit messages and suggest fixes for merge conflicts. You need an account and an API key with that provider, and it charges you for use.')];
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: hasKey[provider] ? 'Saved' : 'Paste your key' });
  const saveKey = async (value: string) => { if (await report(api('setAiKey', { provider, key: value }).then(() => true))) { toast(value ? 'Key saved.' : 'Key removed.'); await refreshPage(); } };
  const known = h('datalist', { id: 'ai-models' });
  const model = h('input', { type: 'text', spellcheck: 'false', list: 'ai-models', value: models[provider], placeholder: info.model || 'Model name', onchange: (e) => save({ models: { [provider]: e.target.value } }) });
  const state = h('p', { class: 'soft', role: 'status' });
  const check = button('Check connection', async () => {
    state.textContent = 'Checking'; state.className = 'soft';
    try { const names = await api('aiModels', { provider }); known.replaceChildren(...names.map((n) => h('option', { value: n }))); state.textContent = `Connected. ${plural(names.length, 'model')} to choose from in the Model box.`; } catch (e) { state.textContent = asError(e).message; state.className = 'field-error'; }
  });
  return [pick,
    provider === 'compatible' && h('label', { class: 'field' }, 'Server address', h('input', { type: 'text', spellcheck: 'false', value: baseURL, onchange: (e) => save({ baseURL: e.target.value }) })),
    h('div', { class: 'setting' }, h('label', { class: 'field' }, provider === 'openai' || provider === 'google' ? 'API key' : 'API key (optional)', key),
      h('small', {}, 'Encrypted by your system and kept on this computer. It is not part of exported settings.'),
      h('div', { class: 'row' }, button('Save key', () => { if (key.value.trim()) saveKey(key.value); else toast('Paste a key first.', 'error'); }), hasKey[provider] && button('Remove key', () => saveKey(''), { class: 'danger-text' }))),
    h('div', { class: 'setting' }, h('label', { class: 'field' }, 'Model', model), known, info.model && h('small', {}, `Leave empty to use ${info.model}.`), h('div', { class: 'row' }, check, state)),
    h('div', { class: 'setting' }, h('b', {}, 'What is sent'),
      h('small', {}, 'Only when you click an AI button: the changes in the ticked files and recent commit subjects, or the conflicted file and the commits behind it. Files that usually hold secrets, such as .env and appsettings.json, are never sent, and values that look like passwords are masked. That check can miss some, so keep secrets out of your code.'),
      h('small', {}, NOTES[provider]))];
};
