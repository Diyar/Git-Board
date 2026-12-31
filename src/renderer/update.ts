import { h, button } from './ui.js';
import { api, report } from './store.js';
import type { UpdateState } from '../shared/types.js';

/** What is known about new versions, in one sentence. */
export const updateText = (state: UpdateState) => {
  switch (state.status) {
    case 'off': return 'This copy does not update itself.';
    case 'idle': return '';
    case 'checking': return 'Checking for updates';
    case 'latest': return 'This is the newest version.';
    case 'available': return `Git Board ${state.version} is available.`;
    case 'downloading': return `Downloading Git Board ${state.version}: ${state.percent}%`;
    case 'ready': return state.problem ? `Git Board ${state.version} could not be installed: ${state.problem}` : `Git Board ${state.version} is ready. Restart to use it.`;
    case 'failed': return `Couldn't check for updates: ${state.message}`;
  }
};

const bar = document.getElementById('update')!;
/** The version the user doesn't want to hear about until the next start. */
let later = '';
let watcher = (_state: UpdateState) => {};
/** The settings page follows a check or download while it is open. */
export const watchUpdate = (fn: typeof watcher) => { watcher = fn; };
/** A bar under the header, only while there is something to do. */
export const showUpdate = (state: UpdateState) => {
  watcher(state);
  bar.hidden = !(state.status === 'available' || state.status === 'ready') || state.version === later;
  if (bar.hidden || !('version' in state)) { bar.replaceChildren(); return; }
  bar.replaceChildren(h('span', { class: 'grow' }, updateText(state)),
    state.status === 'ready' ? button('Restart now', () => report(api('installUpdate')), { class: 'primary' })
      : button('Download', () => report(api('openReleases')), { class: 'primary' }),
    ...(state.status === 'ready' ? [button("What's new", () => report(api('openReleases')))] : []),
    button('Later', () => { later = state.version; showUpdate(state); }, { class: 'quiet' }));
};
