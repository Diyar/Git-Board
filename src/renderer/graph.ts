/** Works out where the lines of the commit graph go. Drawing them is in graph-view.ts. */
export interface Node { oid: string; parents: string[] }
/** A line at one position. The colour stays with a line for as long as it runs. */
export interface Lane { lane: number; colour: number }
export interface GraphRow extends Lane {
  /** Lines from newer commits that end in this one. */
  into: Lane[];
  /** Lines that pass by. */
  past: Lane[];
  /** Lines to its parents. */
  out: Lane[];
}

/** Expects commits newest first, every one before its parents. Lines keep their position, so they only bend at a commit. */
export const layOut = (commits: Node[]): { rows: GraphRow[]; lanes: number } => {
  const open: ({ wants: string; colour: number } | null)[] = [];
  let colours = 0;
  let lanes = 0;
  const free = () => { const i = open.indexOf(null); return i < 0 ? open.length : i; };
  const rows = commits.map(({ oid, parents }): GraphRow => {
    const into = open.flatMap((l, lane) => (l?.wants === oid ? [{ lane, colour: l.colour }] : []));
    const own = into[0] ?? { lane: free(), colour: colours++ };
    for (const { lane } of into) open[lane] = null;
    const past = open.flatMap((l, lane) => (l ? [{ lane, colour: l.colour }] : []));
    const out = [...new Set(parents)].map((parent, i): Lane => {
      const known = open.findIndex((l) => l?.wants === parent);
      if (known >= 0) return { lane: known, colour: i ? open[known]!.colour : own.colour };
      const line = i ? { lane: -1, colour: colours++ } : own; // the first parent goes on in the same line
      // A merged branch starts beside the commit, not in the place the commit itself just gave up.
      const lane = i ? open.findIndex((l, at) => !l && at !== own.lane) : own.lane;
      const at = lane < 0 ? Math.max(open.length, own.lane + 1) : lane;
      while (open.length < at) open.push(null);
      open[at] = { wants: parent, colour: line.colour };
      return { lane: at, colour: line.colour };
    });
    while (open.length && !open.at(-1)) open.pop();
    lanes = Math.max(lanes, own.lane + 1, ...[...into, ...past, ...out].map((l) => l.lane + 1));
    return { ...own, into, past, out };
  });
  return { rows, lanes };
};
