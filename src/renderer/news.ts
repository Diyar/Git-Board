import { requestText } from './today-items.js';
import type { PullRequest, RepoState } from '../shared/types.js';

/** Local branches whose remote copy moved between two reads and that now have something to pull. */
export const newOnRemote = (before: RepoState | undefined, after: RepoState | undefined) => {
  if (before?.state !== 'ok' || after?.state !== 'ok') return [];
  const was = new Map(before.remoteBranches.map((b) => [b.ref, b.oid]));
  const now = new Map(after.remoteBranches.map((b) => [b.ref, b.oid]));
  return after.branches.filter((b) => b.behind && b.upstreamRef && was.has(b.upstreamRef) && was.get(b.upstreamRef) !== now.get(b.upstreamRef)).map((b) => b.name);
};

/** What is new about pull requests since they were last read, as texts for a notification. Nothing the first time. */
export const requestNews = (before: PullRequest[] | undefined, after: PullRequest[]) => {
  if (!before) return [];
  const was = new Map(before.map((p) => [p.number, p]));
  return after.flatMap((p) => {
    const old = was.get(p.number);
    if (p.forMe) return old?.forMe ? [] : [`#${p.number} ${p.title}: Waiting for your review.`];
    const worse = p.checks === 'failing' && old?.checks !== 'failing';
    const reviewed = (p.review === 'approved' || p.review === 'changes') && old?.review !== p.review;
    return old && (worse || reviewed) ? [`#${p.number} ${p.title}: ${worse || p.review === 'changes' ? requestText(p).text : 'Approved'}.`] : [];
  });
};
