import { git, fail } from './run';
import { commitOf, listCommits, readRefs } from './read';
import { readTags } from './tags';
import type { CommitMark, HistoryFilter, HistoryPage, Ref, Side } from '../../shared/types';

const quiet = { quiet: true };
const isLocal = (r: Ref) => r.ref.startsWith('refs/heads/');
interface Difference { mark: CommitMark; range: string[] }

/** What is on only one side of a local branch. One that isn't on the remote is compared with everything that is. */
const sidesOf = (b: Ref, remotes: Ref[]): Difference[] => {
  const branch = b.ref.slice(11);
  const copy = remotes.find((r) => r.ref === b.upstreamRef);
  if (!copy) return remotes.length ? [{ mark: { side: 'local', branch }, range: [b.oid, '--not', '--remotes'] }] : [];
  return [
    ...(b.ahead ? [{ mark: { side: 'local' as const, branch }, range: [b.oid, `^${copy.oid}`] }] : []),
    ...(b.behind ? [{ mark: { side: 'remote' as const, branch }, range: [copy.oid, `^${b.oid}`] }] : []),
  ];
};
/** Where to start listing, and which differences to mark. */
const plan = async (repo: string, ref: string): Promise<{ tips: string[]; differences: Difference[] }> => {
  const [refs, head] = await Promise.all([readRefs(repo), commitOf(repo, 'HEAD')]);
  const locals = refs.filter(isLocal);
  const remotes = refs.filter((r) => !isLocal(r) && !r.symref);
  const both = (branches: Ref[]) => branches.flatMap((b) => [b.oid, ...remotes.filter((r) => r.ref === b.upstreamRef).map((r) => r.oid)]);
  const nowhere = (range: string[]): Difference => ({ mark: { side: 'remote' }, range: [...range, '--not', '--branches'] });
  if (ref === 'local' || ref === 'all') {
    return {
      tips: [...(head ? [head] : []), ...both(locals), ...(ref === 'all' ? remotes.map((r) => r.oid) : [])],
      differences: [...locals.flatMap((b) => sidesOf(b, remotes)), ...(ref === 'all' && remotes.length ? [nowhere(['--remotes'])] : [])],
    };
  }
  const one = refs.find((r) => r.ref === ref);
  if (!one) return { tips: [], differences: [] };
  if (isLocal(one)) return { tips: both([one]), differences: sidesOf(one, remotes) };
  const copies = locals.filter((b) => b.upstreamRef === ref);
  return { tips: [one.oid], differences: copies.length ? copies.flatMap((b) => sidesOf(b, remotes)).filter((d) => d.mark.side === 'remote') : [nowhere([one.oid])] };
};

const dayOf = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? day : fail('BAD_DATE', 'That is not a date.'));
/** What git log needs for a filter: options, and the files to look at. A path matches any part of a name, in any case. */
const filterArgs = ({ author, since, until, path, code }: HistoryFilter) => ({
  how: [...(code?.trim() ? [`-S${code.trim()}`, '--regexp-ignore-case'] : []), ...(author?.trim() ? ['--fixed-strings', '--regexp-ignore-case', `--author=${author.trim()}`] : []),
    ...(since ? [`--since-as-filter=${dayOf(since)}T00:00:00`] : []), ...(until ? [`--until=${dayOf(until)}T23:59:59`] : [])],
  files: path?.trim() ? [`:(top,icase)*${path.trim().replaceAll('\\', '/').replace(/[*?[\]]/g, '\\$&')}*`] : [],
});

/**
 * Commits of a branch together with its remote copy, newest first, each marked when it is on one side only.
 * `ref` can also be 'local' for every local branch, or 'all'. `side` keeps the commits of that side.
 * This compares with the last fetch; it doesn't contact the remote.
 */
export const history = async (repo: string, ref: string, { side, skip = 0, limit = 50, search = '', filter = {} }: { side?: Side; skip?: number; limit?: number; search?: string; filter?: HistoryFilter } = {}): Promise<HistoryPage> => {
  const { tips, differences } = await plan(repo, ref);
  const lists = await Promise.all(differences.map(async (d) => (await git(repo, ['rev-list', ...d.range, '--'], quiet)).stdout.split('\n').filter(Boolean)));
  const marks = new Map<string, CommitMark[]>();
  const sides = { remote: new Set<string>(), local: new Set<string>() };
  differences.forEach(({ mark }, i) => {
    for (const oid of lists[i]) {
      if (!mark.branch && marks.get(oid)?.some((m) => m.side === 'remote')) continue; // already named by a branch
      marks.set(oid, [...(marks.get(oid) ?? []), mark]);
      sides[mark.side].add(oid);
    }
  });
  const counts = { remote: sides.remote.size, local: sides.local.size };
  const { how: only, files } = filterArgs(filter);
  let from = [...new Set(side ? sides[side] : tips)];
  if (side && files.length && from.length) {
    // One side is a list of separate commits, and git log doesn't look at files for those. So the list itself is narrowed.
    const touching = await Promise.all(differences.filter((d) => d.mark.side === side).map(async (d) => (await git(repo, ['rev-list', ...d.range, '--', ...files], quiet)).stdout.split('\n')));
    const found = new Set(touching.flat());
    from = from.filter((oid) => found.has(oid));
  }
  if (!from.length) return { rows: [], counts };

  const words = search.trim();
  let start = from;
  // The graph needs every commit before its parents, which plain date order doesn't promise when a clock was wrong.
  let how = [...(side ? ['--no-walk'] : ['--date-order']), ...(words ? ['--fixed-strings', '--regexp-ignore-case', `--grep=${words}`] : []), ...only];
  const byId = /^[0-9a-f]{6,64}$/i.test(words) && await commitOf(repo, words);
  if (byId) {
    const shown = side ? sides[side].has(byId)
      : !(await git(repo, ['rev-list', '--max-count=1', '--stdin'], { ...quiet, input: [byId, ...from.map((x) => `^${x}`)].join('\n') })).stdout.trim();
    if (shown) { start = [byId]; how = ['--no-walk']; }
  }
  const rows = await listCommits(repo, [`--skip=${Number(skip)}`, `--max-count=${Number(limit)}`, ...how], start.join('\n'), side ? [] : files);
  const tags = Map.groupBy(await readTags(repo), (t) => t.oid);
  return { rows: rows.map((c) => ({ ...c, marks: marks.get(c.oid) ?? [], tags: (tags.get(c.oid) ?? []).map((t) => t.name) })), counts };
};
