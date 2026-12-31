import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, code, commit, makeRemoteSetup, makeRepo, sh } from './helpers';
import { pushPreview } from '../src/main/git/push-preview';
import { looksSecret } from '../src/main/ai/privacy';

test('shows the commits and files going out, and what the remote has that is missing here', async () => {
  const { repo, other } = makeRemoteSetup(); commit(repo, 'a', '1', 'One'); commit(repo, 'b', '1', 'Two');
  const r = await pushPreview(at(repo, 'origin'), 'main');
  assert.deepEqual([r.isNew, r.count, r.commits.map((c) => c.subject), r.files.map((f) => f.path), r.behind, r.warnings], [false, 2, ['Two', 'One'], ['a', 'b'], 0, []]);
  commit(other, 't', '1'); sh(other, 'push', '-q'); sh(repo, 'fetch', '-q'); const d = await pushPreview(at(repo, 'origin'), 'main');
  assert.equal(d.behind, 1); assert.deepEqual(d.files.map((f) => f.path), ['a', 'b']);
});
test('a new branch shows only what no other remote branch has', async () => {
  const { repo } = makeRemoteSetup(['dev']); sh(repo, 'switch', '-qc', 'feature', 'dev'); commit(repo, 'f', '1', 'New');
  const r = await pushPreview(at(repo, 'origin'), 'feature'); assert.deepEqual([r.isNew, r.count, r.files.map((f) => f.path)], [true, 1, ['f']]);
  await assert.rejects(pushPreview(at(makeRepo()), 'main'), code('NO_REMOTE'));
});
test('warns about conflict markers, secret files and keys, also when removed again later, but not about what is already there', async () => {
  const { repo } = makeRemoteSetup(); commit(repo, 'x', '<<<<<<< a\n1\n=======\n2\n>>>>>>> b\n'); commit(repo, 'conf/.env', 'A=1'); const key = `AKIA${'ABCDEFGH12345678'}`; commit(repo, 'c.dart', `const k = '${key}';\n`); commit(repo, 'c.dart', 'const k = null;\n');
  const w = async () => (await pushPreview(at(repo, 'origin'), 'main')).warnings.map((x) => x.path).sort();
  assert.deepEqual(await w(), ['c.dart', 'conf/.env', 'x']); sh(repo, 'push', '-q'); commit(repo, 'x', 'clean\n'); assert.deepEqual(await w(), []);
});
test('labels, code and translations are not mistaken for passwords', () => {
  for (const l of ['  "password": "Password",', 'final password = controller.text;', 'token: context.l10n.token1,', "const token = 'refresh';", 'password = "${env.PASS1}"', 'var tokenCount = tokens.length2;']) assert.equal(looksSecret(l, 'a.dart'), false, l);
  assert.equal(looksSecret('"passwordHint8": "At8least8characters1"', 'app_en.arb'), false);
  for (const l of ['"Password": "hunter2hunter"', "apiKey = 'abcd1234efgh'", 'Host=x;Password=abc12345;Port=5', '-----BEGIN RSA PRIVATE KEY-----']) assert.equal(looksSecret(l, 'a.cs'), true, l);
});
