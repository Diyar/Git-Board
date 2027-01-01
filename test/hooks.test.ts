import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, code, commit, makeRemoteSetup, makeRepo, pick, read, readOk, sh, testApi, tip, write } from './helpers';
import * as actions from '../src/main/git/actions';
import { stop } from '../src/main/git/run';

const hook = (repo: string, name: string, script: string) => fs.writeFileSync(path.join(repo, '.git/hooks', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
/** Waits for a file a hook makes, so it is known to run. */
const started = async (repo: string) => { for (let i = 0; i < 100; i++) { if (fs.existsSync(path.join(repo, '.git/begun'))) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail('The hook did not start'); };
const leftovers = (repo: string) => fs.readdirSync(path.join(repo, '.git')).filter((f) => f.endsWith('.lock') || f.startsWith('next-index'));

test('a refusing hook gives all it printed, without colours, and nothing is committed', async () => {
  const repo = makeRepo(); const old = tip(repo, 'main'); hook(repo, 'pre-commit', 'echo first; printf "\\033[31mred\\033[0m\\n" >&2; exit 1'); write(repo, 'a', '1');
  await assert.rejects(actions.commit(at(repo), await pick(repo, 'a'), 'A'), (e: Error) => code('HOOK')(e) && /first/.test(e.message) && /^red$/m.test(e.message));
  assert.equal(tip(repo, 'main'), old); assert.deepEqual((await readOk(repo)).changes.map((c) => [c.path, c.untracked]), [['a', true]]);
});
test('a push refused by a hook here or on the remote says so; a plain refusal stays what it was', async () => {
  const { repo, bare, other } = makeRemoteSetup(); commit(repo, 'a', '1'); hook(repo, 'pre-push', 'echo no tests >&2; exit 1');
  await assert.rejects(actions.push(at(repo, 'origin'), 'main'), (e: Error) => code('HOOK')(e) && /no tests/.test(e.message));
  fs.rmSync(path.join(repo, '.git/hooks/pre-push')); fs.mkdirSync(path.join(bare, 'hooks'), { recursive: true }); fs.writeFileSync(path.join(bare, 'hooks/pre-receive'), '#!/bin/sh\necho policy\nexit 1\n', { mode: 0o755 });
  await assert.rejects(actions.push(at(repo, 'origin'), 'main'), (e: Error) => code('HOOK')(e) && /policy/.test(e.message));
  fs.rmSync(path.join(bare, 'hooks/pre-receive')); commit(other, 'b', '1'); sh(other, 'push', '-q'); await assert.rejects(actions.push(at(repo, 'origin'), 'main'), code('PUSH_REJECTED'));
});
test('a commit with a slow hook can be stopped, and the repo works on as if nothing happened', async () => {
  for (const partial of [false, true]) {
    const repo = makeRepo(); const old = tip(repo, 'main'); hook(repo, 'pre-commit', 'touch .git/begun; sleep 20'); write(repo, 'a', '1'); write(repo, 'base.txt', 'one\nbase\ntwo\n');
    const { ok, call, config } = testApi(); const ws = await ok('addWorkspace', { name: 'W' }); await ok('addRepos', { workspaceId: ws.id, paths: [repo] }); const [repoId] = Object.keys(config.data.repos);
    await call('commit', { repoId, paths: ['nope'], message: 'A' }); hook(repo, 'commit-msg', 'exit 1'); fs.renameSync(path.join(repo, '.git/hooks/pre-commit'), path.join(repo, '.git/later')); assert.equal((await call('commit', { repoId, paths: ['a', 'base.txt'], message: 'A' })).ok, false);
    fs.rmSync(path.join(repo, '.git/hooks/commit-msg')); fs.renameSync(path.join(repo, '.git/later'), path.join(repo, '.git/hooks/pre-commit')); await new Promise((r) => setTimeout(r, 1500)); // an earlier lock file with the same name
    const blocks = (await ok('fileDiff', { repoId, path: 'base.txt' })).blocks!; const began = Date.now();
    const going = call('commit', { repoId, paths: ['a', 'base.txt'], message: 'A', ...(partial && { parts: { 'base.txt': [`${blocks[0]}:0`] } }) }); await started(repo);
    assert.equal(await ok('stopAction', { repoId }), true); const r = await going; assert.equal(!r.ok && r.error.code, 'STOPPED'); assert.ok(Date.now() - began < 12_000);
    assert.equal(tip(repo, 'main'), old); assert.deepEqual(leftovers(repo), []); assert.equal(read(repo, 'a'), '1');
    fs.rmSync(path.join(repo, '.git/hooks/pre-commit')); await ok('commit', { repoId, paths: ['a'], message: 'B' }); assert.equal(sh(repo, 'log', '-1', '--format=%s'), 'B');
  }
});
test('stopping during a last hook keeps the commit that was made', async () => {
  const repo = makeRepo(); hook(repo, 'post-commit', 'touch .git/begun; sleep 20'); write(repo, 'a', '1');
  const going = actions.commit(at(repo), await pick(repo, 'a'), 'Made'); await started(repo); assert.equal(stop(repo), true); await going;
  assert.equal(sh(repo, 'log', '-1', '--format=%s'), 'Made'); assert.deepEqual(leftovers(repo), []); assert.equal(stop(repo), false);
});
