export interface Findable { label: string; hint?: string }
/** The items that contain every typed word, best first. With nothing typed, the first ones as given. */
export const findItems = <T extends Findable>(items: T[], query: string, limit = 12): T[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = ({ label, hint = '' }: Findable) => {
    const name = label.toLowerCase();
    const all = `${name} ${hint.toLowerCase()}`;
    const starts = name.split(/[^\p{L}\p{N}]+/u);
    let total = 0;
    for (const w of words) {
      if (!all.includes(w)) return -1;
      total += name === w ? 8 : name.startsWith(w) ? 5 : starts.some((x) => x.startsWith(w)) ? 3 : name.includes(w) ? 2 : 1;
    }
    return total - name.length / 200; // of two equally good ones, the shorter
  };
  if (!words.length) return items.slice(0, limit);
  return items.map((item) => ({ item, s: score(item) })).filter((x) => x.s > -1).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.item);
};
