// Runs Git Board in dev mode, compiles on every change and restarts it when the main process code changes.
// Window code (src/renderer) is reloaded by the app itself. Extra arguments go to Electron.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const electron = require('electron') as unknown as string; // outside Electron this is the path of the program
const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');
let child: ChildProcess;
let restarting = false;
let timer: NodeJS.Timeout | undefined;

if (spawnSync(process.execPath, [tsc, '-b'], { cwd: root, stdio: 'inherit' }).status) process.exit(1);
const compiler = spawn(process.execPath, [tsc, '-b', '--watch', '--preserveWatchOutput'], { cwd: root, stdio: 'inherit' });
process.on('exit', () => compiler.kill());

const start = () => {
  restarting = false;
  child = spawn(electron, [root, '--dev', ...process.argv.slice(2)], { stdio: 'inherit' });
  child.on('exit', (code) => (restarting ? start() : process.exit(code ?? 0)));
};
watch(path.join(root, 'out', 'src', 'main'), { recursive: true }, (_event, file) => {
  if (!file?.endsWith('.js')) return;
  clearTimeout(timer);
  timer = setTimeout(() => { if (!restarting) { console.log('Main process code changed, restarting'); restarting = true; child.kill(); } }, 200);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { child.kill(); process.exit(0); });
start();
