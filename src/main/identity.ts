import path from 'node:path';
import type { AppDetailsOptions, Shell, ShortcutDetails } from 'electron';

/** How Windows knows the app: one id for the taskbar, notifications and the Start Menu, instead of Electron's own. */
export interface Identity { id: string; name: string; start: ShortcutDetails; electron?: ShortcutDetails; window: AppDetailsOptions }
export const identityOf = ({ exe, root, packaged, dev }: { exe: string; root: string; packaged: boolean; dev: boolean }): Identity => {
  const id = dev ? 'local.git-board.dev' : 'local.git-board';
  const name = dev ? 'Git Board (dev)' : 'Git Board';
  const args = packaged ? '' : `"${root}"${dev ? ' --dev' : ''}`;
  const icon = packaged ? exe : path.join(root, 'assets', 'icon.ico'); // Windows can't read files inside a built app
  const start = { target: exe, args, cwd: packaged ? path.dirname(exe) : root, icon, iconIndex: 0, appUserModelId: id, description: 'One screen for the branches of all your projects' };
  // Each one is a fixed id, so that Electron finds the same one every time.
  const toastActivatorClsid = dev ? '{4215B475-FDC7-4A65-89CA-8037B08612E3}' : '{D9D25480-5131-4767-924A-9CBE7929EB1A}';
  return {
    id, name, start,
    // For its first notification Electron writes an entry with our id, named after its own program and without an icon, and Windows may show that one.
    // It keeps an entry that has this target, folder and ids. A built app's entry has the app's own name and icon, so it doesn't need this.
    ...(!packaged && { electron: { ...start, cwd: path.win32.dirname(exe), toastActivatorClsid } }),
    window: { appId: id, appIconPath: icon, appIconIndex: 0, relaunchCommand: `"${exe}"${args && ` ${args}`}`, relaunchDisplayName: name },
  };
};
type Links = Pick<Shell, 'readShortcutLink' | 'writeShortcutLink'>;
const keepLink = (shell: Links, file: string, link: ShortcutDetails) => {
  try {
    const now = shell.readShortcutLink(file);
    if ((['target', 'args', 'cwd', 'icon', 'appUserModelId', 'toastActivatorClsid'] as const).every((k) => link[k] === undefined || (now[k] ?? '') === link[k])) return false;
  } catch { /* there is none yet */ }
  return shell.writeShortcutLink(file, link);
};
/** Notifications take their name and icon from a Start Menu entry with the same id. Writes the entries that are missing or out of date. */
export const keepStartEntry = (shell: Links, folder: string, { name, start, electron }: Identity) => {
  const wrote = keepLink(shell, path.join(folder, `${name}.lnk`), start);
  return (!!electron && keepLink(shell, path.join(folder, 'Electron.lnk'), electron)) || wrote;
};
