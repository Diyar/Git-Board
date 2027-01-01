import { h, button, ago, plural, openDialog, asError, toast } from './ui.js';
import { store, api, act, run, report } from './store.js';
import { diffView } from './diff.js';
import { pushBranch } from './push.js';
import { branchOptions } from './sequence.js';
import { KIND } from './work.js';
import type { CleanupBranch, Comparison, RepoView } from '../shared/types.js';

const stateOf = (id: string): RepoView | null => { const s = store.repos[id]; return s?.state === 'ok' ? s : null; };
/** The branch work usually ends up in: the remote's default one, or a protected one. */
export const mainBranch = (id: string, state: RepoView) => {
  const { remote, protected: kept } = store.config.repos[id];
  return (remote && state.defaultBranches[remote]) || kept[0] || (state.branches.find((b) => ['main', 'master'].includes(b.name)) ?? state.branches[0])?.name;
};

/** What one repo adds to release notes. */
export interface NotesPart { id: string; from: string; into: string; c: Comparison }
const plainNotes = ({ c }: NotesPart) => [...new Set(c.commits.filter((x) => x.parents.length < 2).map((x) => x.subject))].map((s) => `- ${s}`).join('\n');
/** One text from several repos, each under its name. */
const joinNotes = (parts: NotesPart[], texts: string[]) => (parts.length === 1 ? texts[0] : parts.flatMap((p, i) => (texts[i].trim() ? [`## ${store.config.repos[p.id].name}\n\n${texts[i].trim()}`] : [])).join('\n\n'));
/** A list of what is new, to edit and copy. The AI can rewrite it for the people who use the software. */
export const releaseNotes = async (parts: NotesPart[]) => {
  const text = h('textarea', { rows: 14, 'aria-label': 'Release notes', dir: 'auto', value: joinNotes(parts, parts.map(plainNotes)) });
  const cut = parts.filter(({ c }) => c.count > c.commits.length);
  const stop = () => { for (const p of parts) api('stopAi', { repoId: p.id }); };
  const state = h('span', { class: 'soft grow', role: 'status' }, cut.length ? `From the newest ${cut[0].c.commits.length} commits${parts.length > 1 ? ` of ${cut.map((p) => store.config.repos[p.id].name).join(', ')}` : ''}` : '');
  let asking = false;
  const write = button('Write with AI', async () => {
    if (store.ai.provider === 'none') { state.textContent = 'Choose an AI provider under Settings, AI first.'; return; }
    if (asking) { stop(); return; }
    asking = true; write.textContent = 'Stop AI'; state.textContent = 'Writing';
    try { text.value = joinNotes(parts, (await Promise.all(parts.map((p) => api('releaseNotes', { repoId: p.id, from: p.from, into: p.into })))).map((x) => x.text)); state.textContent = 'Check it before you share it.'; } catch (e) { stop(); state.textContent = asError(e).message; }
    asking = false; write.textContent = 'Write with AI';
  }, { class: 'i-ai', title: 'Sends the commit messages, not the code' });
  await openDialog({ title: 'Release notes', cancel: 'Close', wide: true, body: [text, h('div', { class: 'row' }, write, state, button('Copy', async () => { await report(api('copyText', { text: text.value })); toast('Copied.'); }, { class: 'i-copy' }))] });
  if (asking) stop();
};

/** What one branch has that another doesn't: commits, and the files that merging would change. */
export const compareBranches = async (id: string, from?: string, into?: string) => {
  const state = stateOf(id);
  if (!state) return;
  const first = from ?? `refs/heads/${state.head.branch ?? state.branches[0]?.name}`;
  const target = `refs/heads/${mainBranch(id, state)}`;
  const all = [...state.branches, ...state.remoteBranches].map((b) => b.ref);
  const other = [into, target, ...all].find((r): r is string => !!r && r !== first && all.includes(r));
  if (!all.includes(first) || !other) { toast('There is only one branch here, so there is nothing to compare.', 'error'); return; }
  let turn = 0;
  let showing: 'commits' | 'files' = 'commits';
  const a = h('select', { 'aria-label': 'Branch with the commits', value: first, onchange: () => load() }, branchOptions(state, first));
  const b = h('select', { 'aria-label': 'Branch to compare with', value: other, onchange: () => load() }, branchOptions(state, other));
  const result = h('div', { class: 'comparison' });
  const files = (c: Comparison) => h('ul', { class: 'file-list' }, c.files.map((f) => {
    const [ref, into] = [a.value, b.value];
    const place = h('div', {});
    const open = button([h('span', { class: `kind ${f.kind}` }, KIND[f.kind]), h('span', { class: 'path', dir: 'auto' }, f.from ? `${f.path} (was ${f.from})` : f.path), c.conflicts.includes(f.path) && h('span', { class: 'check-this' }, 'Would conflict')], async () => {
      if (place.childNodes.length) { place.replaceChildren(); open.setAttribute('aria-expanded', 'false'); return; }
      open.setAttribute('aria-expanded', 'true');
      place.replaceChildren(diffView(null));
      const args = { repoId: id, from: ref, into, path: f.path, was: f.from };
      try { place.replaceChildren(diffView(await api('compareDiff', args), { path: f.path, again: (how) => api('compareDiff', { ...args, how }) })); } catch (e) { place.replaceChildren(h('p', { class: 'field-error' }, asError(e).message)); }
    }, { class: 'file', 'aria-expanded': 'false' });
    return h('li', {}, open, place);
  }));
  const draw = (c: Comparison) => {
    const names = [a, b].map((s) => s.selectedOptions[0].text);
    const tab = (key: typeof showing, label: string) => button(label, () => { showing = key; draw(c); }, { role: 'tab', 'aria-selected': String(showing === key) });
    result.replaceChildren(
      !c.count ? h('p', { class: 'notice done' }, `${names[1]} already has every commit of ${names[0]}.`) : h('div', { class: 'tabs small', role: 'tablist' }, tab('commits', `Commits (${c.count})`), tab('files', `Files (${c.files.length})`), h('span', { class: 'grow' }), button('Release notes', () => releaseNotes([{ id, from: a.value, into: b.value, c }]), { class: 'quiet' })),
      ...(c.conflicts.length ? [h('p', { class: 'notice stuck' }, `Merging would conflict in ${plural(c.conflicts.length, 'file')}: ${c.conflicts.slice(0, 6).join(', ')}${c.conflicts.length > 6 ? ` and ${c.conflicts.length - 6} more` : ''}.`)] : []),
      ...(!c.count ? [] : showing === 'files' ? [c.files.length ? files(c) : h('p', { class: 'empty' }, `No file would change. ${names[1]} has the same changes in other commits.`)]
        : [h('ul', { class: 'commits' }, c.commits.map((x) => h('li', {}, h('div', { class: `commit-row${x.parents.length > 1 ? ' merge' : ''}`, title: x.oid }, h('span', { class: 'subject', dir: 'auto' }, x.subject), h('span', { class: 'soft' }, `${x.author}, ${ago(x.date)}`)))),
          c.count > c.commits.length && h('li', { class: 'empty' }, `and ${c.count - c.commits.length} older ones`))]),
      ...(c.missing ? [h('p', { class: 'soft' }, `The other way round, ${names[1]} has ${plural(c.missing, 'commit')} that ${names[0]} doesn’t. Swap to see them.`)] : []));
  };
  const load = async () => {
    const mine = ++turn;
    if (a.value === b.value) { result.replaceChildren(h('p', { class: 'empty' }, 'Choose two different branches.')); return; }
    result.replaceChildren(h('p', { class: 'empty' }, 'Comparing'));
    try { const c = await api('compare', { repoId: id, from: a.value, into: b.value }); if (mine === turn) draw(c); } catch (e) { if (mine === turn) result.replaceChildren(h('p', { class: 'field-error' }, asError(e).message)); }
  };
  load();
  await openDialog({ title: `Compare branches in ${store.config.repos[id].name}`, cancel: 'Close', wide: true, body: [
    h('div', { class: 'row compare-head' }, h('span', {}, 'What'), a, h('span', {}, 'has that'), b, h('span', {}, 'doesn’t'), button('Swap', () => { [a.value, b.value] = [b.value, a.value]; load(); })), result] });
};

/** Lists finished branches of one or several repos, and deletes the ticked ones. */
export const cleanUp = async (...ids: string[]) => {
  const lists = await Promise.all(ids.map(async (id) => ({ id, chosen: new Set<string>(), found: await run(id, 'Looking for finished branches', 'cleanupList') ?? null })));
  if (lists.every((l) => !l.found)) return;
  const shown = lists.flatMap(({ id, chosen, found }) => (found?.length ? [{ id, chosen, found }] : []));
  const nameOf = (id: string) => store.config.repos[id].name;
  if (!shown.length) { toast('No finished branches here. Every branch has work of its own or is in use.'); return; }
  const why = (b: CleanupBranch) => (b.mergedInto || b.copiedInto ? `${b.gone ? 'Deleted on the remote. ' : ''}${b.mergedInto ? `All its commits are in ${b.mergedInto}` : `All its changes are in ${b.copiedInto}, in other commits, as after a squash merge`}` : 'Deleted on the remote, but its commits are in no other branch, so it stays');
  const done = await openDialog({ title: `Clean up branches in ${ids.length > 1 ? 'several repos' : nameOf(ids[0])}`, action: 'Delete ticked branches', danger: true, body: [
    h('p', { class: 'soft' }, 'These local branches look finished. Branches on the remote are not touched. Protected branches and those in a merge sequence are not listed.'),
    shown.map(({ id, found, chosen }) => [ids.length > 1 && h('h3', { dir: 'auto' }, nameOf(id)), h('ul', { class: 'cleanup' }, found.map((b) => h('li', {}, h('label', { class: 'check' },
      h('input', { type: 'checkbox', disabled: !b.mergedInto && !b.copiedInto, onchange: (e) => (e.target.checked ? chosen.add(b.name) : chosen.delete(b.name)) }),
      h('span', { class: 'grow' }, h('span', { dir: 'auto' }, b.name), h('small', {}, `${why(b)}. Last commit ${ago(b.date)}.`))))))])],
  submit: () => { const wanted = shown.filter((s) => s.chosen.size); if (!wanted.length) throw new Error('Tick at least one branch.'); return Promise.all(wanted.map(async (s) => ({ id: s.id, ...await act(s.id, 'Deleting', 'deleteBranches', { branches: [...s.chosen] }) }))); } });
  if (!done) return;
  const deleted = done.flatMap((d) => d.deleted.map((b) => (ids.length > 1 ? `${b} in ${nameOf(d.id)}` : b)));
  if (deleted.length) toast(`Deleted ${deleted.join(', ')}. Undo brings ${deleted.length > 1 ? 'them' : 'it'} back.`);
  for (const k of done.flatMap((d) => d.kept)) toast(k.message, 'error');
};

/** Whether a pull request page would miss commits. Judged by the copy with the same name, because that is what the page will use. */
export const needsPush = (id: string, state: RepoView, name: string) => {
  const branch = state.branches.find((b) => b.name === name);
  const copy = state.remoteBranches.find((b) => b.remote === store.config.repos[id].remote && b.short === name);
  return !copy || copy.oid !== branch?.oid && !(branch?.upstreamRef === copy.ref && !branch.ahead);
};
/** Pushes the branch if needed, then opens the git host's page with both branches filled in. */
export const createPullRequest = async (id: string, name: string) => {
  const state = stateOf(id);
  const { remote } = store.config.repos[id];
  const branch = state?.branches.find((b) => b.name === name);
  if (!state || !remote || !branch) return;
  const targets = state.remoteBranches.filter((b) => b.remote === remote && b.short !== name).map((b) => b.short);
  if (!targets.length) { toast('There is no other branch on the remote to merge into.', 'error'); return; }
  const main = mainBranch(id, state);
  const into = h('select', { value: main && targets.includes(main) ? main : targets[0] }, targets.map((t) => h('option', { value: t }, t)));
  const push = needsPush(id, state, name);
  const ok = await openDialog({ title: `Pull request for ${name}`, action: push ? 'Push and open page' : 'Open page', body: [h('label', { class: 'field' }, 'Merge into', into),
    h('p', { class: 'soft' }, `${push ? `${name} has commits that are not on the remote, so it is pushed first. ` : ''}The page opens in your browser. Nothing is created until you confirm it there.`)] });
  if (!ok) return;
  if (push && !(await pushBranch(id, name))) return;
  await report(api('openPullRequest', { repoId: id, from: name, into: into.value }));
};
