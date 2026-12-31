// Compiles, then builds dist/win-unpacked. Extra arguments go to electron-builder.
import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
if (!args.length) {
  try { closeSync(openSync(path.join(root, 'dist', 'win-unpacked', 'Git Board.exe'), 'r+')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { // Windows won't replace a program that is running
      console.error('Git Board is open from the build folder. Quit it first: right-click its icon beside the clock and choose Quit. Then run the build again.');
      process.exit(1);
    }
  }
}
const require = createRequire(import.meta.url);
const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');
if (spawnSync(process.execPath, [tsc, '-b'], { cwd: root, stdio: 'inherit' }).status) process.exit(1);
const cli = require.resolve('electron-builder/cli.js');
process.exit(spawnSync(process.execPath, [cli, '--win', 'dir', ...args], { cwd: root, stdio: 'inherit' }).status ?? 1);
