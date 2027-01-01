export type Token = [text: string, kind: 'comment' | 'string' | 'number' | 'keyword' | ''];

const STRINGS = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|` + '`(?:\\\\.|[^`\\\\])*`';
const NUMBER = String.raw`\b\d[\w.]*\b`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;
/** How comments start in each family of languages. */
const COMMENTS = { slashes: String.raw`//.*|/\*.*?(?:\*/|$)|^\s*\*(?:\s.*|/.*)?$`, hash: '#.*', dashes: '--.*', tags: '<!--.*?(?:-->|$)' };
const FAMILIES: [keyof typeof COMMENTS, string][] = [
  ['slashes', 'js jsx ts tsx mjs cjs mts cts java kt kts cs c h cc cpp hpp go rs swift php dart scala css scss less json jsonc gradle proto'],
  ['hash', 'py rb sh bash zsh yml yaml toml ps1 psm1 env conf ini pl r tf dockerfile makefile gitignore'],
  ['dashes', 'sql lua hs'], ['tags', 'html htm xml vue svelte xaml csproj svg'],
];
const PATTERNS = new Map(FAMILIES.flatMap(([family, names]) => { const pattern = new RegExp(`(${COMMENTS[family]})|(${STRINGS})|(${NUMBER})|(${WORD})`, 'g'); return names.split(' ').map((n) => [n, pattern] as const); }));
const KEYWORDS = new Set(('abstract and as async await base bool boolean break case catch char class const continue def default defer delete do double elif else end enum except export extends extern false final finally float fn for foreach from func function get global go goto if impl implements import in include instanceof int interface internal is lambda let long loop match mod module mut namespace native new nil none not null object of operator or override package pass private protected pub public raise readonly record ref require return sealed self set short static string struct super switch this throw throws trait true try type typeof undefined union unless use using val var virtual void when where while with yield '
  + 'select insert update into values create table alter drop join left right inner outer on group by order having limit primary key foreign references index').split(' '));
const SQL = /\.sql$/i;

/** Splits one line of code into coloured pieces. It looks at a line by itself, so it can miss a comment that began earlier. */
export const highlight = (line: string, path = ''): Token[] => {
  const name = path.split('/').at(-1)!.toLowerCase();
  const pattern = PATTERNS.get(name.split('.').at(-1)!);
  if (!pattern || line.length > 500) return [[line, '']];
  const tokens: Token[] = [];
  const add = (text: string, kind: Token[1]) => { const last = tokens.at(-1); if (last && last[1] === kind) last[0] += text; else if (text) tokens.push([text, kind]); };
  let at = 0;
  for (const m of line.matchAll(pattern)) {
    add(line.slice(at, m.index), '');
    add(m[0], m[1] !== undefined ? 'comment' : m[2] !== undefined ? 'string' : m[3] !== undefined ? 'number' : KEYWORDS.has(SQL.test(name) ? m[0].toLowerCase() : m[0]) ? 'keyword' : '');
    at = m.index + m[0].length;
  }
  add(line.slice(at), '');
  return tokens;
};
