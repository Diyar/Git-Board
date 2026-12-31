// Takes about five minutes. Installs an old version, lets it update itself from this computer, and checks that the new version runs.
//   npm run try-update                   everything is made and removed again; your own Git Board is not touched
//   npm run try-update -- --shots shots  also saves pictures of the message
// On a Mac it checks that the message appears: there the user installs new versions by hand.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { connect } from './devtools.mts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: options } = parseArgs({ options: { shots: { type: 'string' } } });
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const [OLD, NEW] = ['0.0.1', '0.0.2'];
// Another name and id, so it lives beside a real Git Board and not in its place.
const name = 'git-board-update-test';
const product = 'Git Board Update Test';
const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'git-board-update-')));
const data = path.join(folder, 'data');
const env: NodeJS.ProcessEnv = { ...process.env, GIT_BOARD_DATA: data, GIT_BOARD_UPDATES: '1', APPIMAGE_EXTRACT_AND_RUN: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const asked: string[] = [];
const server = http.createServer((request, response) => {
  const file = path.join(folder, NEW, path.basename(new URL(request.url!, 'http://localhost').pathname));
  asked.push(path.basename(file));
  if (!fs.existsSync(file)) { response.writeHead(404).end(); return; }
  fs.createReadStream(file).pipe(response.writeHead(200, { 'content-length': fs.statSync(file).size }));
});
await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const require = createRequire(import.meta.url);
const { build: config } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const build = (version: string) => new Promise<void>((resolve, reject) => {
  const only = (target: string) => ({ target: [{ target, arch: [process.arch] }] });
  const file = path.join(folder, `${version}.json`);
  fs.writeFileSync(file, JSON.stringify({
    ...config, appId: `local.${name}`, productName: product, extraMetadata: { name, productName: product, version },
    directories: { output: path.join(folder, version) }, publish: { provider: 'generic', url },
    win: { ...config.win, ...only('nsis') }, mac: { ...config.mac, ...only('dmg') }, linux: { ...config.linux, ...only('AppImage') },
  }));
  const log = fs.openSync(path.join(folder, `${version}.log`), 'w');
  spawn(process.execPath, [require.resolve('electron-builder/cli.js'), '--publish', 'never', '--config', file], { cwd: root, stdio: ['ignore', log, log] })
    .once('error', reject).once('exit', (code) => (code ? reject(new Error(fs.readFileSync(path.join(folder, `${version}.log`), 'utf8'))) : resolve()));
});
const built = (version: string, end: string) => path.join(folder, version, fs.readdirSync(path.join(folder, version)).find((f) => f.endsWith(end)) ?? `nothing that ends in ${end}`);

const installed = path.join(folder, 'app');
/** Puts the old version where a user would have it. Returns the program to start. */
const install = () => {
  if (mac) return path.join(folder, OLD, process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${product}.app/Contents/MacOS/${product}`);
  if (windows) { execFileSync(built(OLD, '.exe'), ['/S', `/D=${installed}`]); return path.join(installed, `${product}.exe`); }
  fs.mkdirSync(installed);
  const file = path.join(installed, 'Git-Board.AppImage'); // without a version in its name it keeps that name
  fs.copyFileSync(built(OLD, '.AppImage'), file);
  fs.chmodSync(file, 0o755);
  return file;
};
const start = async (program: string) => {
  fs.rmSync(path.join(data, 'DevToolsActivePort'), { force: true });
  const app = spawn(program, ['--remote-debugging-port=0', ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : [])], { env, stdio: 'ignore' });
  const window = await connect(data);
  await window.until(`!!document.querySelector('.welcome')`);
  return { app, ...window };
};
const ended = (app: ChildProcess) => (app.exitCode !== null || app.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => { app.once('exit', () => r()); }));
const version = (window: { page: (code: string) => Promise<any> }) => window.page(`board.call('getInfo').then((r) => r.value.version)`);
/** Programs that run from the installed folder. The updated app is started by its installer, so it is not a child of this script. */
const running = () => {
  if (windows) return execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Name '${product}' -ErrorAction SilentlyContinue | ForEach-Object Id; exit 0`], { encoding: 'utf8' }).split(/\s+/).filter(Boolean).map(Number);
  try { return execFileSync('pgrep', ['-f', name], { encoding: 'utf8' }).split(/\s+/).filter(Boolean).map(Number).filter((id) => id !== process.pid); } catch { return []; }
};
const stop = async () => { for (let tries = 0; tries < 50; tries++) { const ids = running(); if (!ids.length) return; for (const id of ids) try { process.kill(id); } catch { /* already gone */ } await wait(200); } };
const expect = (what: string, found: unknown, wanted: unknown) => { if (found !== wanted) throw new Error(`${what}: expected ${wanted}, found ${found}`); console.log(`${what}: ${found}`); };

// After an update the installer starts the app without this script's settings, so it writes the usual Start Menu entry.
const entry = windows ? path.join(process.env.APPDATA!, 'Microsoft/Windows/Start Menu/Programs/Git Board.lnk') : '';
const before = entry && fs.existsSync(entry) ? fs.readFileSync(entry) : null;
let failure: unknown;
try {
  console.log('Building two versions');
  await Promise.all([build(OLD), build(NEW)]);
  const program = install();
  const first = await start(program);
  expect('Installed version', await version(first), OLD);
  const found = await first.page(`board.call('checkUpdate').then((r) => JSON.stringify(r.value))`);
  expect('Answer of the check', found, JSON.stringify({ status: mac ? 'available' : 'ready', version: NEW }));
  await first.until(`!document.getElementById('update').hidden`);
  console.log(`Message: ${await first.page(`document.querySelector('#update span').textContent`)}`);
  if (options.shots) {
    fs.mkdirSync(options.shots, { recursive: true });
    await first.picture(path.join(options.shots, 'update.png'));
    await first.page(`document.querySelector('[data-key="settings"]').click(); [...document.querySelectorAll('.settings-nav button')].at(-1).click()`);
    await wait(500);
    await first.picture(path.join(options.shots, 'update-settings.png'));
    await first.page(`document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }))`);
  }
  if (mac) first.app.kill();
  else first.page(`document.querySelector('#update .primary').click()`).catch(() => {}); // the window closes before it can answer
  await ended(first.app);
  if (!mac) {
    for (let tries = 0; !running().length; tries++) { if (tries > 120) throw new Error('The app did not open again after the update.'); await wait(500); }
    console.log('The app opened again');
    await wait(2000);
    await stop();
    const second = await start(program);
    expect('Version after the update', await version(second), NEW);
    expect('Answer of the next check', await second.page(`board.call('checkUpdate').then((r) => r.value.status)`), 'latest');
    second.app.kill();
    await ended(second.app);
  }
} catch (e) { failure = e; }

await stop().catch(() => {});
server.closeAllConnections();
server.close();
if (windows) {
  const uninstaller = path.join(installed, `Uninstall ${product}.exe`);
  if (fs.existsSync(uninstaller)) try { execFileSync(uninstaller, ['/S', `_?=${installed}`]); } catch (e) { console.error(`Could not uninstall: ${e}`); }
  if (before) fs.writeFileSync(entry, before); else fs.rmSync(entry, { force: true });
  fs.rmSync(path.join(process.env.LOCALAPPDATA!, `${name}-updater`), { recursive: true, force: true });
  for (const leftover of [product, name]) fs.rmSync(path.join(process.env.APPDATA!, leftover), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (failure) {
  console.error(failure, '\nFiles asked for:', asked);
  if (process.env.CI) console.log(`::error::${String(failure).slice(-3000).replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
  process.exit(1);
}
console.log('The update works');
process.exit(0);
