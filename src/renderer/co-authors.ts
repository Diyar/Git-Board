import type { CommitHelp } from '../shared/types.js';

type Person = CommitHelp['people'][number];
const isTrailer = (line: string) => /^[A-Za-z][\w-]*: \S/.test(line);
/** Adds people at the end of a commit message in the way GitHub and GitLab read. Whoever is named already isn't added again. */
export const withCoAuthors = (message: string, people: Person[]) => {
  const body = message.trimEnd();
  const fresh = people.filter((p) => !body.toLowerCase().includes(`<${p.email.toLowerCase()}>`)).map((p) => `Co-authored-by: ${p.name} <${p.email}>`);
  if (!fresh.length) return message;
  const last = body.split(/\n\s*\n/).at(-1)!.split('\n');
  const joins = body.includes('\n') && last.every(isTrailer);
  return `${body}${joins ? '\n' : '\n\n'}${fresh.join('\n')}`;
};
