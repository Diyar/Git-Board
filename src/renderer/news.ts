import type { RepoState } from '../shared/types.js';

/** Local branches whose remote copy moved between two reads and that now have something to pull. */
export const newOnRemote = (before: RepoState | undefined, after: RepoState | undefined) => {
  if (before?.state !== 'ok' || after?.state !== 'ok') return [];
  const was = new Map(before.remoteBranches.map((b) => [b.ref, b.oid]));
  const now = new Map(after.remoteBranches.map((b) => [b.ref, b.oid]));
  return after.branches.filter((b) => b.behind && b.upstreamRef && was.has(b.upstreamRef) && was.get(b.upstreamRef) !== now.get(b.upstreamRef)).map((b) => b.name);
};
