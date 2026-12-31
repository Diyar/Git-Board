import path from 'node:path';
import type { AppDetailsOptions, Shell, ShortcutDetails } from 'electron';

/** How Windows knows the app: one id for the taskbar, notifications and the Start Menu, instead of Electron's own. */
export interface Identity { id: string; name: string; start: ShortcutDetails; window: AppDetailsOptions }
export const identityOf = ({ exe, root, packaged, dev }: { exe: string; root: string; packaged: boolean; dev: boolean }): Identity => {
  const id = dev ? 'local.git-board.dev' : 'local.git-board';
  const name = dev ? 'Git Board (dev)' : 'Git Board';
  const args = packaged ? '' : `"${root}"${dev ? ' --dev' : ''}`;
  const icon = packaged ? exe : path.join(root, 'assets', 'icon.ico'); // Windows can't read files inside a built app
  return {
    id, name,
    start: { target: exe, args, cwd: packaged ? path.dirname(exe) : root, icon, iconIndex: 0, appUserModelId: id, description: 'One screen for the branches of all your projects' },
    window: { appId: id, appIconPath: icon, appIconIndex: 0, relaunchCommand: `"${exe}"${args && ` ${args}`}`, relaunchDisplayName: name },
  };
};
/** Notifications take their name and icon from a Start Menu entry with the same id. Writes it when it is missing or out of date. */
export const keepStartEntry = (shell: Pick<Shell, 'readShortcutLink' | 'writeShortcutLink'>, folder: string, { name, start }: Identity) => {
  const file = path.join(folder, `${name}.lnk`);
  try {
    const now = shell.readShortcutLink(file);
    if ((['target', 'args', 'icon', 'appUserModelId'] as const).every((k) => (now[k] ?? '') === start[k])) return false;
  } catch { /* there is none yet */ }
  return shell.writeShortcutLink(file, start);
};
