import { portrait, defaultInks } from "../../shared/choir/portraits.js";

// Something small from the old hood, worn with the new one.
const c = defaultInks;
const art = {
  "A pin": { x: 12, y: 35, rows: [
    ".o...o.",
    "o.k.k.o",
    "ooooooo",
    ".ooooo.",
    "o.o.o.o"] },
  "A scarf": { x: 13, y: 31, rows: [
    ".ooooooooooooooooooo.",
    "ooooooooooooooooooooo",
    "rorororororororororor",
    "..........f...ooooo..",
    "..............ooooo..",
    "..............ooooo..",
    "..............roror..",
    "..............o.o.o.."] },
};
const inks = { o: c.crab, k: c.ink, f: c.fabric, r: c.rust };
export const keepsakes = ["Nothing", ...Object.keys(art)];

export function wearing(person, keepsake) {
  const rows = portrait(person);
  const piece = art[keepsake];
  piece?.rows.forEach((row, y) =>
    [...row].forEach((key, x) => {
      if (inks[key]) rows[piece.y + y][piece.x + x] = inks[key];
    }));
  return rows;
}
