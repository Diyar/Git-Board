import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cipher, code, tempDir } from './helpers';
import { parseConflicts, applyResolutions } from '../src/main/ai/conflicts';
import { isPrivateFile, hideSecrets } from '../src/main/ai/privacy';
import { KeyStore } from '../src/main/ai/keys';
const file = 'top\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> b\nmid\n<<<<<<< HEAD\nx\n||||||| base\nold\n=======\n>>>>>>> b\nend\n';

test('conflicts are found in both marker styles', () => {
  const r = parseConflicts(file).map(({ ours, base, theirs }) => ({ ours, base, theirs }));
  assert.deepEqual(r, [{ ours: 'ours\n', base: null, theirs: 'theirs\n' }, { ours: 'x\n', base: 'old\n', theirs: '' }]);
});
test('resolutions replace only the conflicts', () => assert.equal(applyResolutions(file, ['both\nlines', '']), 'top\nboth\nlines\nmid\nend\n'));
test('Windows line endings and a missing last newline are kept', () => {
  assert.equal(applyResolutions('a\r\n<<<<<<< H\r\n1\r\n=======\r\n2\r\n>>>>>>> b', ['3\n4\n']), 'a\r\n3\r\n4');
});
test('broken markers, missing answers and answers with markers are refused', () => {
  assert.throws(() => parseConflicts('<<<<<<< H\na\n'), /incomplete/);
  assert.throws(() => applyResolutions(file, ['only one']), /every conflict/);
  assert.throws(() => applyResolutions(file, ['<<<<<<< H\nx', '']), /markers/);
});
test('files that usually hold secrets are recognised', () => {
  for (const f of ['.env', 'a/.env.local', 'x.pem', 'keys/id_rsa', 'config/appsettings.Production.json', 'service-account-key.json', 'google-services.json', 'app.pfx', 'secrets.yaml', '.npmrc']) assert.ok(isPrivateFile(f), f);
  for (const f of ['src/environment.dart', 'lib/keyboard.js', 'README.md', '.env.example', 'tokens.css']) assert.ok(!isPrivateFile(f), f);
});
test('secrets inside ordinary files are masked', () => {
  const t = hideSecrets('+  "Password": "hunter2hunter",\n+apiKey = \'abcd1234efgh\'\n+Host=x;Password=abc123;Port=5\n+const password = readInput();\n+AKIAABCDEFGHIJKLMNOP\n-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----');
  for (const s of ['hunter2hunter', 'abcd1234efgh', 'abc123', 'AKIAABCDEFGHIJKLMNOP', 'MIIabc']) assert.ok(!t.includes(s), s);
  assert.ok(t.includes('readInput()'));
});
test('keys are stored encrypted, survive a restart and can be removed', async () => {
  const f = path.join(tempDir(), 'k.json'); const k = new KeyStore(f, cipher); await k.set('claude', ' my-secret \n');
  assert.ok(!fs.readFileSync(f, 'utf8').includes('my-secret'));
  const again = new KeyStore(f, cipher); assert.equal(await again.get('claude'), 'my-secret'); await again.set('claude', ''); assert.equal(again.has('claude'), false);
});
test('without encryption a key is refused rather than saved readable', async () => {
  const f = path.join(tempDir(), 'k.json'); await assert.rejects(new KeyStore(f, { ...cipher, available: async () => false }).set('claude', 'x'), /encrypt/); assert.ok(!fs.existsSync(f));
});
test('a key that can no longer be unlocked is an error, not a missing key', async () => {
  const f = path.join(tempDir(), 'k.json'); const k = new KeyStore(f, { ...cipher, decrypt: async () => { throw new Error('locked'); } }); await k.set('claude', 'x');
  assert.equal(k.has('claude'), true); await assert.rejects(k.get('claude'), (e: Error) => code('AI_KEY')(e) && /locked/.test(e.message));
});
test('a key saved for one server address is not used for another', async () => {
  const k = new KeyStore(path.join(tempDir(), 'k.json'), cipher); await k.set('compatible', 'abc', 'https://a.test/v1');
  assert.equal(await k.get('compatible', 'https://a.test/v2'), 'abc'); assert.equal(await k.get('compatible', 'https://evil.test/v1'), null);
});
