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
