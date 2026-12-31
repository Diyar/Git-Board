// Everything you do with this project, in one place. Started by board.cmd (Windows) and board.sh (macOS, Linux, Git Bash).
// Without a command it shows a menu.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { pick, release } from './pick.mts';
import { draftNotes, isDraft, latest, next, sizeOf, type Size } from './release-parts.mts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WORK = 'dev';
const MAIN = 'main';
const me = process.platform === 'win32' && !process.env.MSYSTEM ? '.\\board' : './board.sh';

/** A problem the user can solve. Shown without a stack trace. */
class Stop extends Error {}
const stop = (message: string): never => { throw new Stop(message); };

const git = (...args: string[]) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.error) stop(`Git could not be started: ${r.error.message}`);
  return { ok: r.status === 0, out: r.stdout.trimEnd(), problem: r.stderr.trim() };
};
const mustGit = (...args: string[]) => { const r = git(...args); return r.ok ? r.out : stop(`git ${args[0]} failed.\n${r.problem}`); };
const lines = (text: string) => text.split('\n').filter(Boolean);
/** Only for fixed commands: npm needs a shell on Windows. */
const npm = (command: string) => {
  if (command !== 'install' && !fs.existsSync(path.join(root, 'node_modules'))) stop(`The packages are not installed yet. Run “${me} setup” first.`);
  const r = spawnSync(`npm ${command}`, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status) stop(`“npm ${command}” failed. See the messages above.`);
};
/** The typed answer, or an empty one when the input is closed. */
const question = (text: string) => new Promise<string>((resolve) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer = '';
  rl.on('close', () => resolve(answer));
  rl.question(text, (typed) => { answer = typed.trim(); rl.close(); });
});

/** Two builds at once write to the same folder and break each other. */
const building = (work: () => void) => {
  const lock = path.join(root, 'dist', '.building');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const other = fs.existsSync(lock) ? Number(fs.readFileSync(lock, 'utf8')) : 0;
  if (other) {
    let alive = true;
    try { process.kill(other, 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM'; }
    if (alive) stop('Another build is running. Wait until it is done.');
    fs.rmSync(lock);
  }
  fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
  try { work(); } finally { fs.rmSync(lock, { force: true }); }
};

const notesFile = (version: string) => `docs/releases/v${version}.md`;
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
/** Versions come from the tags on the remote, so an unfinished try on this computer never uses up a number. */
const versions = () => {
  const remote = lines(mustGit('ls-remote', '--tags', '--refs', 'origin')).map((l) => l.split('refs/tags/')[1]);
  const published = latest(remote) ?? '0.0.0';
  return { published, inFile: JSON.parse(read('package.json')).version as string, leftover: lines(mustGit('tag', '--list', 'v*')).filter((t) => !remote.includes(t)) };
};
const sinceRelease = (published: string) => lines(mustGit('log', '--format=%s', ...(git('rev-parse', '-q', '--verify', `v${published}^{commit}`).ok ? [`v${published}..HEAD`] : ['HEAD'])));

const showVersion = () => {
  const { published, inFile, leftover } = versions();
  console.log(`Published:          ${published}\nIn package.json:    ${inFile}\nNext small update:  ${next(published, 'small')}\nNext big update:    ${next(published, 'big')}`);
  if (leftover.length) console.log(`\nTags only on this computer: ${leftover.join(', ')}. They were never published. Publishing one of these numbers replaces its tag.`);
  const changes = sinceRelease(published);
  console.log(changes.length ? `\nCommits since ${published}:\n${changes.map((s) => `  ${s}`).join('\n')}` : `\nNo commits since ${published}.`);
};

const writeNotes = (size: Size) => {
  const { published } = versions();
  const file = notesFile(next(published, size));
  if (fs.existsSync(path.join(root, file))) { console.log(`${file} already exists${isDraft(read(file)) ? ' and is still a draft' : ''}.`); return; }
  const before = notesFile(published);
  fs.writeFileSync(path.join(root, file), draftNotes(sinceRelease(published), fs.existsSync(path.join(root, before)) ? read(before) : ''));
  console.log(`Made ${file} from your commits. Rewrite it for users and delete the DRAFT line. Then publish.`);
};

type System = 'windows' | 'mac' | 'linux';
const SYSTEMS: Record<System, { title: string; platform: NodeJS.Platform; target: string }> = {
  windows: { title: 'Windows', platform: 'win32', target: '--win nsis' },
  mac: { title: 'macOS', platform: 'darwin', target: '--mac dmg' },
  linux: { title: 'Linux', platform: 'linux', target: '--linux AppImage' },
};
const systems = Object.keys(SYSTEMS) as System[];
const isSystem = (word: string | undefined): word is System => systems.some((s) => s === word);
const isHere = (system: System) => SYSTEMS[system].platform === process.platform;
const webPage = () => { const page = mustGit('remote', 'get-url', 'origin').replace(/\.git$/, ''); return page.startsWith('https://') ? page : ''; };

/** An installer for one system, to try it. Never a release: people on the other systems would be told about a version that has no file for them. */
const makeOne = async (system: System) => {
  const { title, target } = SYSTEMS[system];
  if (isHere(system)) {
    building(() => npm(`run dist -- ${target} --${process.arch}`));
    console.log(`\nThe ${title} installer (${process.arch}) is in dist. It is for trying only: nothing was released.`);
    return;
  }
  const branch = `try/${system}`;
  const there = mustGit('ls-remote', '--heads', 'origin', `refs/heads/${branch}`).split('\t')[0];
  if (there === mustGit('rev-parse', 'HEAD')) { console.log(`GitHub already has a ${title} build of this commit.${webPage() && ` Get it, or run it again, here: ${webPage()}/actions`}`); return; }
  if (mustGit('status', '--porcelain')) console.log('You have changes that are not committed. They will not be in this build.');
  console.log(`${title} can't be built on this computer, so GitHub does it. Your commits are pushed to the branch ${branch}, which replaces the last try there. Nothing is released.`);
  if (!/^y(es)?$/i.test(await question('Push it? Type y, or press Enter to cancel: '))) { console.log('Cancelled. Nothing was pushed.'); return; }
  mustGit('push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${branch}`);
  console.log(`\nGitHub is building it.${webPage() && ` Follow it here: ${webPage()}/actions`}\nWhen it is done, download installers-${system} at the bottom of that run's page.`);
};

/** Checks everything first and changes nothing until the version is typed. */
const publish = async (size: Size, checkOnly: boolean) => {
  console.log('Checking');
  if (mustGit('branch', '--show-current') !== WORK) stop(`Switch to “${WORK}” first. Releases are made from there.`);
  mustGit('fetch', '--quiet', 'origin');
  const { published, leftover } = versions();
  const version = next(published, size);
  const tag = `v${version}`;
  const notes = notesFile(version);
  const dirty = lines(mustGit('status', '--porcelain', '--untracked-files=all')).map((l) => l.slice(3)).filter((f) => f !== notes);
  if (dirty.length) stop(`Commit or stash these files first:\n${dirty.map((f) => `  ${f}`).join('\n')}`);
  for (const ref of [`origin/${WORK}`, `origin/${MAIN}`, MAIN])
    if (git('rev-parse', '-q', '--verify', ref).ok && !git('merge-base', '--is-ancestor', ref, 'HEAD').ok) stop(`“${ref}” has commits that “${WORK}” doesn't have. Merge it into “${WORK}” first.`);
  const changes = sinceRelease(published).filter((s) => !/^Release \d/.test(s));
  if (!changes.length) stop(`Nothing to publish: there are no changes since ${published}.`);
  if (!fs.existsSync(path.join(root, notes))) stop(`There are no release notes yet. Run “${me} notes${size === 'small' ? '' : ` ${size}`}” and edit ${notes}.`);
  if (isDraft(read(notes))) stop(`${notes} is still a draft. Rewrite it for users and delete the DRAFT line.`);

  console.log(`\nReady to publish ${version} (now ${published}):\n${changes.map((s) => `  ${s}`).join('\n')}\n`);
  if (leftover.includes(tag)) console.log(`The tag ${tag} on this computer was never published and will be replaced.`);
  if (checkOnly) { console.log('Only checked. Nothing was changed.'); return; }
  console.log(`This runs the tests, then pushes ${WORK}, ${MAIN} and ${tag} to GitHub, which builds and releases it to everyone.`);
  if (await question(`Type ${version} to publish, or press Enter to cancel: `) !== version) { console.log('Cancelled. Nothing was changed.'); return; }

  npm('test');
  npm(`version ${version} --no-git-tag-version --allow-same-version`);
  mustGit('add', '--', 'package.json', 'package-lock.json', notes);
  if (!git('diff', '--cached', '--quiet').ok) mustGit('commit', '--quiet', '-m', `Release ${version}`);
  mustGit('tag', '--annotate', '--force', '-m', `Release ${version}`, tag);
  // All or nothing, so GitHub never gets a tag without its branch.
  const pushed = git('push', '--atomic', 'origin', `HEAD:refs/heads/${WORK}`, `HEAD:refs/heads/${MAIN}`, `refs/tags/${tag}`);
  if (!pushed.ok) stop(`The push failed, so nothing was published. Solve this, then publish again:\n${pushed.problem}`);
  if (!git('fetch', '--quiet', '.', `${WORK}:${MAIN}`).ok) console.log(`Your local “${MAIN}” was not updated. Pull it the next time you use it.`);
  console.log(`\nPushed ${tag}. GitHub now tests and builds it, and releases it if all of that works.${webPage() && `\nFollow it here: ${webPage()}/actions`}`);
};

/** Which version a release gets, chosen by its number. */
const pickSize = async () => {
  const { published } = versions();
  const says: [Size, string][] = [['small', 'Small update, for most releases'], ['big', 'Big update'], ['major', 'Major version']];
  const size = await pick(`Which version? Published now: ${published}`, says.map(([size, text]) => ({ label: `${next(published, size).padEnd(9)}${text}`, value: size })));
  return size && [size];
};
const where = (system: System) => (isHere(system) ? `test installer (${process.arch}), made here in a minute or two` : 'test installer, made by GitHub');
const oneSystem = () => [...systems].sort((a, b) => Number(isHere(b)) - Number(isHere(a))).map((s) => ({ label: `${`${SYSTEMS[s].title} only`.padEnd(15)}${where(s)}`, value: s as string }));
const pickRelease = async () => {
  const choice = await pick('Publish for which system?', [{ label: `${'Every system'.padEnd(15)}release it to everyone`, value: 'all' }, ...oneSystem()]);
  return choice === 'all' ? pickSize() : choice ? [choice] : undefined;
};
const pickInstallers = async () => {
  const [here, ...others] = oneSystem();
  const choice = await pick('Installers for which system?', [here, { label: `${'All kinds'.padEnd(15)}every installer this computer can make`, value: 'all' }, ...others]);
  return choice ? (choice === 'all' ? [] : [choice]) : undefined;
};

/** `ask` lets the user choose what follows the name, when nothing was typed there. */
interface Command { name: string; does: string; run: (args: string[]) => unknown; takes?: string; ask?: () => Promise<string[] | undefined> }
const sized = (args: string[]) => sizeOf(args.find((a) => a !== '--check')) ?? stop('Choose small, big or major.');
const commands: Command[] = [
  { name: 'run', does: 'Open Git Board with your own board', run: () => npm('start') },
  { name: 'dev', does: 'Open it for development: reloads when the code changes', run: () => npm('run dev') },
  { name: 'demo', does: 'Open it on invented repos', run: () => npm('run demo') },
  { name: 'test', does: 'Check the types and run all tests', run: () => npm('test') },
  { name: 'build', does: 'Make the app folder dist/win-unpacked (Windows only)', run: () => building(() => npm('run build')) },
  { name: 'installers', takes: '[windows|mac|linux]', ask: pickInstallers, does: 'Make installers to try, for one system or every kind this computer can make',
    run: ([system]) => (isSystem(system) ? makeOne(system) : system ? stop('Choose windows, mac or linux.') : building(() => npm('run dist'))) },
  { name: 'version', does: 'Show the published version, the next one and what is new', run: showVersion },
  { name: 'notes', takes: '[small|big|major]', ask: pickSize, does: 'Draft the release notes of the next version', run: (args) => writeNotes(sized(args)) },
  { name: 'check', takes: '[small|big|major]', ask: pickSize, does: 'Check if the next version is ready to publish. Changes nothing', run: (args) => publish(sized(args), true) },
  { name: 'publish', takes: '[small|big|major] [--check], or windows|mac|linux for a test installer', ask: pickRelease, does: 'Release the next version to everyone, or make a test installer for one system',
    run: (args) => (isSystem(args[0]) && args.length === 1 ? makeOne(args[0]) : publish(sized(args), args.includes('--check'))) },
  { name: 'shortcut', does: 'Put a shortcut on the desktop (Windows only)', run: () => npm('run shortcut') },
  { name: 'setup', does: 'Install the packages the project needs', run: () => npm('install') },
];
const help = () => console.log(`Usage: ${me} [command]\n\n${commands.map((c) => `  ${c.name.padEnd(12)}${c.does}${c.takes ? `\n${' '.repeat(14)}${c.takes}` : ''}`).join('\n')}\n\nA release is small (0.2.0 to 0.2.1) unless you say big (0.3.0) or major (1.0.0).`);

const canChoose = process.stdin.isTTY && process.stdout.isTTY;
const start = async (name: string, args: string[]) => {
  const command = commands.find((c) => c.name === name);
  if (!command) { help(); return stop(`There is no command “${name}”.`); }
  if (args.length > (name === 'publish' ? 2 : command.takes ? 1 : 0) || (name === 'publish' && args.length === 2 && !args.includes('--check'))) stop(`Too much after “${name}”. ${command.takes ? `It takes ${command.takes}.` : 'It takes nothing.'}`);
  const chosen = command.ask && !args.length && canChoose ? await command.ask() : args;
  if (!chosen) return;
  if (canChoose) release();
  await command.run(chosen);
};
const attempt = async (work: () => Promise<unknown>) => {
  try { await work(); return true; } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(`\n${e.message}`);
    return false;
  }
};
const menu = async () => {
  if (!canChoose) { help(); return; }
  let last = 0;
  for (;;) {
    const at = await pick('Git Board    Up and Down to move, Enter to choose, Esc to quit', [...commands.map((c, i) => ({ label: `${c.name.padEnd(12)}${c.does}`, value: i })), { label: 'quit', value: -1 }], { start: last });
    if (at === undefined || at < 0) return;
    last = at;
    await attempt(() => start(commands[at].name, []));
  }
};

const [name, ...args] = process.argv.slice(2);
if (!name) await menu();
else if (['help', '--help', '-h', '/?'].includes(name)) help();
else if (!(await attempt(() => start(name, args)))) process.exitCode = 1;
if (canChoose) release();
