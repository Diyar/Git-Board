import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fail } from './git/run';
import type { Prefs } from '../shared/types';

type Editor = Exclude<Prefs['editor'], 'custom'>;
interface Known { name: string; /** Its command and Mac apps, outside Windows. */ unix: string; apps: string[]; command: string; up: string; programs: string[]; folders: string[]; shortcuts: string[] }
const EDITORS: Record<Editor, Known> = {
  vscode: { name: 'VS Code', unix: 'code', apps: ['Visual Studio Code'], command: 'code.cmd', up: '..', programs: ['Code.exe'], folders: ['Microsoft VS Code'], shortcuts: ['Visual Studio Code'] },
  // Cursor became Grok Build in November 2026. Both names are looked for, because older installs keep theirs.
  // The `grok` command is left out on purpose: it starts a separate terminal program, not the editor.
  cursor: { name: 'Grok Build', unix: 'cursor', apps: ['Grok Build', 'Cursor'], command: 'cursor.cmd', up: '../../..', programs: ['Grok Build.exe', 'Cursor.exe'], folders: ['Grok Build', 'grok-build', 'cursor'], shortcuts: ['Grok Build', 'Cursor'] },
};
interface Computer { exists?: (file: string) => boolean; /** The program a shortcut starts, or null. */ targetOf?: (shortcut: string) => string | null }
/** The editor's own program. Its `.cmd` is only used to find it, because running that would need a shell. */
export const findEditor = (editor: Editor, env: NodeJS.ProcessEnv, { exists = fs.existsSync, targetOf = () => null }: Computer = {}) => {
  const { command, up, programs, folders, shortcuts } = EDITORS[editor];
  const inside = (dir: string) => programs.map((p) => path.join(dir, p));
  const onPath = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean).filter((dir) => exists(path.join(dir, command))).flatMap((dir) => inside(path.join(dir, up)));
  const places = [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles].filter((d) => !!d) as string[];
  const usual = [...onPath, ...places.flatMap((d) => folders.flatMap((f) => inside(path.join(d, f))))].find(exists);
  if (usual) return usual;
  // The Start Menu knows the program whatever it is called.
  const menus = [env.APPDATA, env.ProgramData].filter((d) => !!d).map((d) => path.join(d as string, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  const links = menus.flatMap((m) => shortcuts.flatMap((s) => [path.join(m, `${s}.lnk`), path.join(m, s, `${s}.lnk`)])).filter(exists);
  return links.map(targetOf).find((t) => !!t && /\.exe$/i.test(t) && exists(t)) ?? null;
};
/** The editor's command. Outside Windows it can be run directly, without a shell. */
export const findUnixEditor = (editor: Editor, env: NodeJS.ProcessEnv, mac: boolean, exists: (file: string) => boolean = fs.existsSync) => {
  const { unix, apps } = EDITORS[editor];
  const folders = ['/Applications', ...(env.HOME ? [`${env.HOME}/Applications`] : [])];
  const bundled = mac ? folders.flatMap((d) => apps.map((a) => `${d}/${a}.app/Contents/Resources/app/bin/${unix}`)) : [];
  const onPath = [...(env.PATH ?? '').split(':').filter((d) => d.startsWith('/')), '/usr/local/bin', '/usr/bin', '/snap/bin'].map((d) => `${d}/${unix}`);
  return [...bundled, ...onPath].find(exists) ?? null;
};
const start = (command: string, args: string[], cwd: string) => new Promise<void>((resolve, reject) => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // would turn the editor into plain Node
  const child = spawn(command, args, { cwd, env, detached: true, stdio: 'ignore' });
  child.once('error', reject);
  child.once('spawn', () => { child.unref(); resolve(); });
});
export const openEditor = async (targetOf: Computer['targetOf'], editor: Prefs['editor'], folder: string, file?: string, program = '') => {
  if (editor === 'custom') {
    if (!program || !fs.existsSync(program)) fail('NO_EDITOR', 'The program you chose was not found. Choose it again under Settings, Editor.');
    const open = file ? path.join(folder, file) : folder; // programs differ in what else they accept
    return program.endsWith('.app') ? start('open', ['-a', program, open], folder) : start(program, [open], folder);
  }
  const exe = (process.platform === 'win32' ? findEditor(editor, process.env, { targetOf }) : findUnixEditor(editor, process.env, process.platform === 'darwin')) ?? fail('NO_EDITOR', `${EDITORS[editor].name} was not found on this computer. Choose another editor under Settings, Editor.`);
  await start(exe, [folder, ...(file ? ['--goto', path.join(folder, file)] : [])], folder);
};
/** The folder is passed as the working folder, never as text a terminal could read as a command. */
export const openTerminal = async (folder: string) => {
  if (process.platform === 'darwin') return start('open', ['-a', 'Terminal', '.'], folder);
  if (process.platform !== 'win32') {
    for (const terminal of ['x-terminal-emulator', 'gnome-terminal', 'ptyxis', 'konsole', 'xfce4-terminal', 'xterm']) {
      try { return await start(terminal, [], folder); } catch { /* not installed, try the next one */ }
    }
    return fail('NO_TERMINAL', 'No terminal program was found on this computer.');
  }
  try { await start('wt.exe', ['-d', '.'], folder); } catch {
    await start('cmd.exe', ['/c', 'start', 'powershell.exe', '-NoExit'], folder);
  }
};
