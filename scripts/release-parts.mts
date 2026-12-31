// The parts of releasing that only work on text. board.mts does the rest.

export type Size = 'small' | 'big' | 'major';
const SIZES: Record<string, Size> = { small: 'small', patch: 'small', big: 'big', minor: 'big', major: 'major' };
/** A size by our name or npm's. A small update when none is given. */
export const sizeOf = (word = 'small'): Size | undefined => (Object.hasOwn(SIZES, word) ? SIZES[word] : undefined);

const numbers = (version: string) => version.split('.').map(Number);
/** The highest version among tags such as v0.2.0. Other tags are ignored. */
export const latest = (tags: string[]) => tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t)).map((t) => t.slice(1))
  .sort((a, b) => { const [x, y] = [numbers(a), numbers(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; }).at(-1);
export const next = (version: string, size: Size) => {
  const [major, minor, patch] = numbers(version);
  return size === 'major' ? `${major + 1}.0.0` : size === 'big' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
};

const DRAFT = '<!-- DRAFT';
export const isDraft = (notes: string) => notes.includes(DRAFT);
/** A first version of the release notes: the commits as a list, and the table of files from the notes before. */
export const draftNotes = (subjects: string[], previous: string) => {
  const files = /^## Which file[\s\S]*/m.exec(previous.replaceAll('\r\n', '\n'))?.[0].trimEnd();
  const changes = subjects.filter((s) => !/^(Release \d|Merge )/.test(s)).map((s) => `- ${s}`);
  return [`${DRAFT}: rewrite the list below for users, then delete this line. Publishing waits for that. -->`, changes.join('\n') || '- ', files].filter(Boolean).join('\n\n') + '\n';
};
