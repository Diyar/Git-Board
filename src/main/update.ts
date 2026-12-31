import type { UpdateState } from '../shared/types';

export const RELEASES = 'https://github.com/Diyar/Git-Board/releases/latest';
const FIRST = 10_000;
const EVERY = 4 * 60 * 60_000;

/** The part of electron-updater that is used here. */
export interface Engine {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string }; downloadPromise?: Promise<unknown> | null } | null>;
  quitAndInstall(silent: boolean, runAfter: boolean): void;
  on(event: 'download-progress', fn: (progress: { percent: number }) => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
}
/**
 * `byHand`: only says that there is a new version (Mac: replacing an app there needs a paid Apple certificate).
 * `asksPassword`: installing needs the user's password (deb), so it only happens after a click and never while quitting.
 */
interface Options { engine: Engine; byHand: boolean; asksPassword: boolean; onState: (state: UpdateState) => void }

export interface Updates {
  readonly state: UpdateState;
  /** Never throws: what went wrong is in the state. */
  check(): Promise<UpdateState>;
  /** Closes the app, installs the update and opens the app again. */
  install(): void;
  /** Looks for updates now and then, or stops doing so. */
  auto(on: boolean): void;
}
/** For a copy that can't update itself, such as one that runs from the code. */
export const noUpdates: Updates = { state: { status: 'off' }, check: async () => ({ status: 'off' }), install: () => {}, auto: () => {} };

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);

export const createUpdates = ({ engine, byHand, asksPassword, onState }: Options): Updates => {
  let state: UpdateState = { status: 'idle' };
  let checking: Promise<UpdateState> | null = null;
  let timers: NodeJS.Timeout[] = [];
  const set = (next: UpdateState) => { state = next; onState(next); };

  engine.autoDownload = !byHand;
  engine.on('download-progress', ({ percent }) => { if (state.status === 'downloading') set({ ...state, percent: Math.round(percent) }); });
  // Failed checks and downloads also reject below. An install that fails, for example without the password, is only reported here.
  engine.on('error', (e) => { if (state.status === 'ready') set({ ...state, problem: reason(e) }); });

  const look = async (quiet: boolean) => {
    const before = state;
    if (before.status !== 'available') set({ status: 'checking' });
    try {
      const found = await engine.checkForUpdates();
      if (!found?.isUpdateAvailable) { set({ status: 'latest' }); return state; }
      const { version } = found.updateInfo;
      if (byHand) { set({ status: 'available', version }); return state; }
      set({ status: 'downloading', version, percent: 0 });
      await found.downloadPromise;
      set({ status: 'ready', version });
    } catch (e) {
      // Being offline isn't worth a message when nobody asked.
      set(quiet ? (before.status === 'available' ? before : { status: 'idle' }) : { status: 'failed', message: reason(e) });
    }
    return state;
  };
  const check = (quiet: boolean) => {
    if (state.status === 'ready') return Promise.resolve(state);
    return checking ??= look(quiet).finally(() => { checking = null; });
  };

  return {
    get state() { return state; },
    check: () => check(false),
    install: () => { if (state.status === 'ready') engine.quitAndInstall(true, true); },
    auto: (on) => {
      for (const timer of timers) clearTimeout(timer);
      engine.autoInstallOnAppQuit = on && !asksPassword && !byHand;
      timers = on ? [setTimeout(() => check(true), FIRST), setInterval(() => check(true), EVERY)] : [];
      for (const timer of timers) timer.unref();
    },
  };
};
