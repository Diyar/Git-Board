import { git, fail, outputOf } from './run';
import { commitOf } from './read';
import type { Target } from './actions';
import type { Tag } from '../../shared/types';

const quiet = { quiet: true };
/** Every tag on a commit, newest first. Compares with nothing: `tagsOnRemote` says which ones others have. */
export const readTags = async (repo: string): Promise<Tag[]> => {
  const fields = ['refname', 'objecttype', 'objectname', '*objecttype', '*objectname', 'creatordate:iso-strict', 'contents:subject'];
  const { stdout } = await git(repo, ['for-each-ref', '--sort=-creatordate', `--format=${fields.map((f) => `%(${f})`).join('%00')}`, 'refs/tags'], quiet);
  return stdout.split('\n').filter(Boolean).flatMap((line) => {
    const [ref, type, oid, innerType, inner, date, ...subject] = line.split('\0');
    const commit = type === 'commit' ? oid : innerType === 'commit' ? inner : null;
    return commit ? [{ name: ref.slice(10), oid: commit, date, subject: subject.join(' '), hasMessage: type === 'tag' }] : [];
  });
};
/** The tags a remote has right now, or null when it can't be reached. */
export const tagsOnRemote = async (repo: Target): Promise<string[] | null> => {
  if (!repo.remote) return null;
  try {
    const { stdout } = await git(repo.path, ['ls-remote', '--tags', '--refs', '--', repo.remote], { ...quiet, timeout: 20_000 });
    return stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[1].slice(10));
  } catch { return null; }
};

const findTag = async (repo: Target, name: string) => (await readTags(repo.path)).find((t) => t.name === name) ?? fail('NO_TAG', `There is no tag named “${name}”.`);
/** Tags one commit. With a message the tag also keeps who made it and when. */
export const createTag = async (repo: Target, name: string, from: string, message = '') => {
  const clean = String(name ?? '').trim();
  const check = clean && !clean.startsWith('-') ? await git(repo.path, ['check-ref-format', `refs/tags/${clean}`], { ...quiet, okCodes: [0, 1] }) : { exitCode: 1 };
  if (check.exitCode) fail('BAD_NAME', `“${clean}” can't be used as a tag name. Avoid spaces and the characters ~ ^ : ? * [ \\.`);
  const oid = await commitOf(repo.path, from) || fail('NO_COMMIT', 'The commit to tag no longer exists.');
  if ((await git(repo.path, ['for-each-ref', '--format=%(refname)', `refs/tags/${clean}`], quiet)).stdout.split('\n').includes(`refs/tags/${clean}`)) fail('EXISTS', `A tag named “${clean}” already exists.`);
  // A tag without a message can't be signed, whatever the git settings say.
  await git(repo.path, ['tag', ...(message.trim() ? ['-m', message.trim()] : ['--no-sign']), clean, oid]);
  return { status: 'tagged' as const, tag: clean };
};
/** Sends one tag. Its commit has to be on the remote already, so no commit goes out without the usual look before a push. */
export const pushTag = async (repo: Target, name: string) => {
  if (!repo.remote) return fail('NO_REMOTE', 'This repo has no remote to push to.');
  const { oid } = await findTag(repo, name);
  const known = (await git(repo.path, ['for-each-ref', '--count=1', `--contains=${oid}`, '--format=%(refname)', `refs/remotes/${repo.remote}/`], quiet)).stdout.trim();
  if (!known) fail('NOT_PUSHED', `The commit of “${name}” is not on the remote yet. Push its branch first, then the tag.`);
  try { await git(repo.path, ['push', repo.remote, `refs/tags/${name}:refs/tags/${name}`]); } catch (e) {
    if (/\(already exists\)/.test(outputOf(e).stderr)) fail('TAG_DIFFERS', `The remote already has a tag “${name}” on another commit. Git Board never replaces it.`);
    throw e;
  }
  return { status: 'pushed' as const, tag: name };
};
export const deleteTag = async (repo: Target, name: string) => {
  await findTag(repo, name);
  await git(repo.path, ['tag', '-d', name]);
  return { status: 'deleted' as const, tag: name };
};
