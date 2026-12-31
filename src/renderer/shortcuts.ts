export type ShortcutName = 'search' | 'today' | 'refresh' | 'fetch' | 'settings' | 'workspace';
type Pressed = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/** What a key press stands for, or null. `workspace` comes with the number that was pressed, from 1. */
export const shortcutOf = (e: Pressed): { name: ShortcutName; number?: number } | null => {
  const plain = !e.shiftKey && !e.altKey;
  if (e.key === 'F5' && plain && !e.ctrlKey && !e.metaKey) return { name: 'refresh' };
  if (e.ctrlKey === e.metaKey || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (e.shiftKey) return key === 'f' ? { name: 'fetch' } : null;
  if (/^[1-9]$/.test(key)) return { name: 'workspace', number: Number(key) };
  const names: Partial<Record<string, ShortcutName>> = { k: 'search', t: 'today', r: 'refresh', ',': 'settings' };
  const name = names[key];
  return name ? { name } : null;
};
/** For the list in Settings. */
export const shortcutList = (mac: boolean): [keys: string, what: string][] => {
  const mod = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);
  return [[mod('K'), 'Search branches, repos and actions'], [mac ? '⌘↩' : 'Ctrl+Enter', 'Commit, while writing the message'], [mod('T'), 'Open or close Today'],
    [mac ? '⇧⌘F' : 'Ctrl+Shift+F', 'Fetch in the ticked repos, or in every repo under Today'], [mac ? '⌘R' : 'F5 or Ctrl+R', 'Read the repos again'],
    [`${mod('1')} to ${mod('9')}`, 'Open a workspace by its place in the list'], [mod(','), 'Settings']];
};
