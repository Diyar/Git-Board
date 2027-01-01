import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ShortcutDetails } from 'electron';
import { identityOf, keepStartEntry } from '../src/main/identity';

test('the taskbar, notifications and Start Menu share one id and never fall back to Electron’s icon', () => {
  const built = identityOf({ exe: 'C:\\G B\\Git Board.exe', root: 'C:\\G B\\resources\\app.asar', packaged: true, dev: false });
  assert.deepEqual([built.start.appUserModelId, built.window.appId, built.start.icon, built.window.relaunchCommand], [built.id, built.id, 'C:\\G B\\Git Board.exe', '"C:\\G B\\Git Board.exe"']);
  const source = identityOf({ exe: 'C:\\e\\electron.exe', root: 'C:\\my app', packaged: false, dev: false });
  assert.match(source.start.icon!, /icon\.ico$/); assert.equal(source.window.relaunchCommand, '"C:\\e\\electron.exe" "C:\\my app"');
  const dev = identityOf({ exe: 'e', root: 'r', packaged: false, dev: true }); assert.notEqual(dev.id, source.id); assert.notEqual(dev.name, source.name);
});
test('the Start Menu entry is written when missing or old, and otherwise left alone', () => {
  const files = new Map<string, ShortcutDetails>();
  const shell = { readShortcutLink: (f: string) => files.get(f) ?? (() => { throw new Error('none'); })(), writeShortcutLink: (f: string, o: unknown) => { files.set(f, o as ShortcutDetails); return true; } };
  const one = identityOf({ exe: 'a.exe', root: 'r', packaged: true, dev: false });
  assert.deepEqual([keepStartEntry(shell, 'S', one), keepStartEntry(shell, 'S', one)], [true, false]);
  assert.equal(keepStartEntry(shell, 'S', identityOf({ exe: 'moved.exe', root: 'r', packaged: true, dev: false })), true); assert.equal(files.size, 1);
});
test('run from source, the entry that Electron would write for notifications has the app’s icon and stays as it is', () => {
  const files = new Map<string, ShortcutDetails>();
  const shell = { readShortcutLink: (f: string) => files.get(f) ?? (() => { throw new Error('none'); })(), writeShortcutLink: (f: string, o: unknown) => { files.set(f, o as ShortcutDetails); return true; } };
  const source = identityOf({ exe: 'C:\\e\\electron.exe', root: 'C:\\my app', packaged: false, dev: false });
  const dev = identityOf({ exe: 'C:\\e\\electron.exe', root: 'C:\\my app', packaged: false, dev: true });
  const entry = () => [...files].find(([f]) => /Electron\.lnk$/.test(f))?.[1];
  assert.deepEqual([keepStartEntry(shell, 'S', source), keepStartEntry(shell, 'S', source)], [true, false]);
  // Electron replaces the entry, without an icon, unless these four are what it expects.
  assert.deepEqual([entry()?.target, entry()?.cwd, entry()?.appUserModelId], ['C:\\e\\electron.exe', 'C:\\e', source.id]);
  assert.match(entry()?.toastActivatorClsid ?? '', /^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/);
  assert.match(entry()?.icon ?? '', /icon\.ico$/); assert.equal(entry()?.args, '"C:\\my app"');
  const before = entry()?.toastActivatorClsid;
  assert.equal(keepStartEntry(shell, 'S', dev), true); assert.equal(entry()?.appUserModelId, dev.id); assert.notEqual(entry()?.toastActivatorClsid, before);
});
