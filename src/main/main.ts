import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, Menu, Notification, Tray, clipboard, nativeImage, ipcMain, dialog, nativeTheme, safeStorage, screen, shell, session } from 'electron';
import { Config } from './config';
import { createApi } from './api';
import { openEditor, openTerminal } from './open';
import { readPlace, type Place } from './window-place';
import { identityOf, keepStartEntry } from './identity';
import { onActivity } from './git/run';
import { createProviders } from './ai/providers';
import { KeyStore } from './ai/keys';
import { createUpdates, noUpdates } from './update';
import { createQuitGuard } from './quit';
import type { Dialogs } from './api';
import type { Emit, Prefs } from '../shared/types';

// Dev mode keeps its own settings, so trying things out can't change the real board. A built app is never in dev mode.
const isDev = !app.isPackaged && process.argv.includes('--dev');
const title = isDev ? 'Git Board (dev)' : 'Git Board';
if (process.env.GIT_BOARD_DATA) app.setPath('userData', process.env.GIT_BOARD_DATA); // automated checks
else if (isDev) app.setPath('userData', path.join(app.getPath('appData'), 'Git Board Dev'));

// Compiled files are in out/src/main. Pages, styles and pictures are used from where they are.
const root = path.join(__dirname, '../../..');
const page = path.join(root, 'src/renderer');
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
// Apps opened from the Dock don't get the shell's PATH, so git and its credential helpers from Homebrew would not be found.
if (mac) process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(':');
const automated = !!process.env.GIT_BOARD_DATA;
const identity = identityOf({ exe: process.execPath, root, packaged: app.isPackaged, dev: isDev });
const keepEntry = () => { if (windows && !automated) keepStartEntry(shell, path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs'), identity); };
/** Dev mode and the normal app share Electron's entry, so the other one may have changed it since the start. */
const newNotification = (options: Electron.NotificationConstructorOptions) => { if (!app.isPackaged) keepEntry(); return new Notification(options); };
let win: BrowserWindow | null = null;
const emit: Emit = (name, data) => { if (win && !win.isDestroyed()) win.webContents.send('event', name, data); };
const first = (result: Electron.OpenDialogReturnValue) => (result.canceled ? null : result.filePaths[0]);
const jsonFilter = { filters: [{ name: 'Git Board settings', extensions: ['json'] }] };
/** Keeps notifications from being cleaned up while they can still be clicked. */
const shownNotes = new Set<Notification>();
const dialogs: Dialogs = {
  pickFolder: async (title) => first(await dialog.showOpenDialog(win!, { title, properties: ['openDirectory'] })),
  openFile: async () => first(await dialog.showOpenDialog(win!, { properties: ['openFile'], ...jsonFilter })),
  saveFile: async (defaultPath) => (await dialog.showSaveDialog(win!, { defaultPath, ...jsonFilter })).filePath || null,
  openFolder: (folder) => shell.openPath(folder),
  openEditor: (editor, folder, file, program) => openEditor((link) => { try { return shell.readShortcutLink(link).target; } catch { return null; } }, editor, folder, file, program),
  pickProgram: async () => first(await dialog.showOpenDialog(win!, { title: 'Choose the program to open files with', properties: ['openFile'], ...(windows && { filters: [{ name: 'Programs', extensions: ['exe'] }] }), ...(mac && { defaultPath: '/Applications' }) })),
  openTerminal,
  openLink: (url) => { if (url.startsWith('https://')) return shell.openExternal(url); },
  copyText: (text) => clipboard.writeText(text),
  notify: (title, body) => {
    if (automated || !win || win.isDestroyed() || win.isFocused()) return; // it is already on screen
    const note = newNotification({ title, body });
    shownNotes.add(note);
    note.on('click', showWindow);
    for (const end of ['click', 'close', 'failed'] as const) note.on(end as 'close', () => shownNotes.delete(note));
    note.show();
  },
};

// The app's header is the title bar. The system still draws its own window buttons over it, so snap layouts keep working.
const TITLE_BAR = 48;
const titleBar = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e4eaf2' : '#1a2738', height: TITLE_BAR });

const guard = createQuitGuard({
  quit: () => app.quit(),
  ask: async (names) => {
    showWindow();
    const { response } = await dialog.showMessageBox(win!, { type: 'warning', title, buttons: ['Keep working', 'Quit anyway'], defaultId: 0, cancelId: 0, noLink: true,
      message: 'Git Board is still working', detail: `It isn’t done yet in ${names.join(', ')}. If you quit now, that may be left half finished.` });
    return response === 1;
  },
});
/** Closing the window only hides it while there is an icon beside the clock to bring it back. */
let tray: Tray | null = null;
let quitting = false;
let startHidden = false;
/** Maximizing also shows a window, so it waits until the window may be seen. */
let maximize = false;
const reveal = (board: BrowserWindow) => { if (maximize) { maximize = false; board.maximize(); } board.show(); };
const showWindow = () => { startHidden = false; if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); reveal(win); win.focus(); };
const useTray = (on: boolean) => {
  if (!on || isDev) { tray?.destroy(); tray = null; if (win && !win.isVisible() && !startHidden) reveal(win); return; }
  if (tray) return;
  tray = new Tray(windows ? path.join(root, 'assets/icon.ico') : nativeImage.createFromPath(path.join(root, 'assets/icon.png')).resize({ width: mac ? 18 : 24 }));
  tray.setToolTip(title);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Git Board', click: showWindow }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]));
  if (!mac) tray.on('click', showWindow); // on a Mac a click opens the menu
};
/** Automated checks and dev mode must not change what the system starts. Electron can't do this on Linux. */
const useStartup = (on: boolean) => {
  if (isDev || automated || !(windows || mac)) return;
  app.setLoginItemSettings({ openAtLogin: on, name: 'Git Board', path: process.execPath, args: [...(app.isPackaged ? [] : [`"${root}"`]), '--hidden'] });
};

/** Only installed copies can update: the builder adds this file to them, and not to `npm run build`. Automated checks turn it on when they need it. */
const makeUpdates = () => {
  if (!app.isPackaged || (automated && !process.env.GIT_BOARD_UPDATES) || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return noUpdates;
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater');
  autoUpdater.logger = null;
  return createUpdates({ engine: autoUpdater, byHand: mac, asksPassword: !windows && !mac && !process.env.APPIMAGE, onState: (state) => emit('update', state) });
};

const createWindow = () => {
  const placeFile = path.join(app.getPath('userData'), 'window.json');
  const place = readPlace(placeFile, screen.getAllDisplays().map((d) => d.workArea));
  maximize = !!place?.maximized;
  const board = win = new BrowserWindow({
    ...(place ? { x: place.x, y: place.y, width: place.width, height: place.height } : { width: 1360, height: 900 }), minWidth: 560, minHeight: 480, title, show: false,
    icon: path.join(root, windows ? 'assets/icon.ico' : 'assets/icon.png'), titleBarStyle: 'hidden', titleBarOverlay: titleBar(), backgroundMaterial: 'mica',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (windows) win.setAppDetails(identity.window);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  const recolour = () => { if (!mac) board.setTitleBarOverlay(titleBar()); }; // a Mac colours its own buttons
  nativeTheme.on('updated', recolour);
  win.on('closed', () => nativeTheme.off('updated', recolour));
  win.once('ready-to-show', () => { if (!startHidden) reveal(board); });
  const keepPlace = () => {
    const now: Place = { ...board.getNormalBounds(), maximized: board.isMaximized() || maximize };
    try { fs.writeFileSync(placeFile, JSON.stringify(now)); } catch { /* it opens at the usual size next time */ }
  };
  let moved: NodeJS.Timeout | undefined;
  const later = () => { clearTimeout(moved); moved = setTimeout(() => { if (!board.isDestroyed()) keepPlace(); }, 500); };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) board.on(event as 'resize', later);
  board.on('close', keepPlace);
  board.on('closed', () => clearTimeout(moved));
  win.on('close', (e) => {
    if (quitting) return;
    if (!tray) { if (!guard.mayQuit()) e.preventDefault(); return; }
    e.preventDefault();
    board.hide();
    const told = path.join(app.getPath('userData'), 'tray-explained');
    if (automated || fs.existsSync(told)) return;
    fs.writeFileSync(told, '');
    newNotification({ title: 'Git Board is still running', body: mac ? 'It keeps checking for new commits. To close it, choose Quit in the Git Board menu.' : 'It keeps checking for new commits. To close it, right-click its icon beside the clock and choose Quit.' }).show();
  });
  win.on('page-title-updated', (e) => e.preventDefault());
  if (isDev) {
    win.webContents.openDevTools({ mode: 'detach' });
    let timer: NodeJS.Timeout | undefined;
    const reload = () => { clearTimeout(timer); timer = setTimeout(() => board.webContents.reloadIgnoringCache(), 150); };
    const watchers = [page, path.join(__dirname, '../renderer')].map((folder) => fs.watch(folder, (_event, file) => { if (!file?.endsWith('.ts')) reload(); }));
    win.on('closed', () => { clearTimeout(timer); for (const w of watchers) w.close(); });
  }
  win.loadFile(path.join(page, 'index.html'));
};

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, args) => { if (!args.includes('--hidden')) showWindow(); });
  // Without a window there is nothing to go back to, so then it doesn't ask.
  app.on('before-quit', (e) => { if (!win || win.isDestroyed() || guard.mayQuit()) quitting = true; else e.preventDefault(); });
  app.on('activate', showWindow); // a click on the Dock icon
  app.setAppUserModelId(identity.id);
  app.whenReady().then(() => {
    keepEntry();
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
    const config = new Config(path.join(app.getPath('userData'), 'settings.json'));
    let { startup } = config.data.prefs;
    const updates = makeUpdates();
    let updating: boolean | undefined;
    const onPrefs = (prefs: Prefs) => {
      nativeTheme.themeSource = prefs.theme; // also recolours the window buttons
      useTray(prefs.tray);
      if (prefs.startup !== startup) { startup = prefs.startup; useStartup(startup); }
      if (prefs.updates !== updating) { updating = prefs.updates; updates.auto(updating); }
    };
    onPrefs(config.data.prefs);
    startHidden = !!tray && (process.argv.includes('--hidden') || (mac && app.getLoginItemSettings().wasOpenedAtLogin));
    const keys = new KeyStore(path.join(app.getPath('userData'), 'ai-keys.json'), {
      // Without a keyring, Linux would only scramble the keys with a password that everyone knows.
      available: async () => (await safeStorage.isAsyncEncryptionAvailable()) && (windows || mac || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      encrypt: (t) => safeStorage.encryptStringAsync(t),
      decrypt: async (b) => (await safeStorage.decryptStringAsync(b)).result,
    });
    // Automated checks point this at a fake server. A built app ignores it.
    const endpoints = !app.isPackaged && process.env.GIT_BOARD_AI_ENDPOINTS ? JSON.parse(process.env.GIT_BOARD_AI_ENDPOINTS) : {};
    const call = createApi({ config, emit, dialogs, onPrefs, version: app.getVersion(), providers: createProviders({ endpoints }), keys, updates, onBusy: guard.busy, undoFile: path.join(app.getPath('userData'), 'undo.json') });
    ipcMain.handle('call', (_event, name, args) => call(name, args));
    onActivity((entry) => emit('activity', entry));
    // On a Mac, copy, paste and Quit only have shortcuts when a menu holds them.
    if (!isDev) Menu.setApplicationMenu(mac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
