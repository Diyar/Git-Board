interface Done { id: string; at: number; name: string | null }
/**
 * What was probably done together with the newest: the same name, or close to it in time. At most one per repo.
 * With `both`, the name and the time must fit.
 */
export const likeNewest = <T extends Done>(all: T[], within: number, both = false): T[] => {
  const sorted = [...all].sort((a, b) => b.at - a.at);
  const newest = sorted.at(0);
  if (!newest) return [];
  const fits = (x: T) => { const near = newest.at - x.at <= within; const same = x.name !== null && x.name === newest.name; return both ? near && same : same || (near && x.name === null && newest.name === null); };
  const seen = new Set<string>();
  return sorted.filter((x) => fits(x) && !seen.has(x.id) && seen.add(x.id));
};
