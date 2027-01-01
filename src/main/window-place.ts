import fs from 'node:fs';

export interface Area { x: number; y: number; width: number; height: number }
export interface Place extends Area { maximized: boolean }
const SEEN = 100; // pixels of the title bar that must be on a screen, so the window can be grabbed
/** Where the window was. Null when it was never saved, or when that place is on no screen now, as after unplugging one. */
export const readPlace = (file: string, screens: Area[]): Place | null => {
  let p: Partial<Place> | null;
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Place> | null; } catch { return null; }
  const { x, y, width, height } = p ?? {};
  if (![x, y, width, height].every(Number.isInteger) || width! < 300 || height! < 200) return null;
  const place = { x: x!, y: y!, width: width!, height: height!, maximized: p!.maximized === true };
  const fits = screens.some((s) => Math.min(place.x + place.width, s.x + s.width) - Math.max(place.x, s.x) >= SEEN && place.y >= s.y - 10 && place.y <= s.y + s.height - 50);
  return fits ? place : null;
};
