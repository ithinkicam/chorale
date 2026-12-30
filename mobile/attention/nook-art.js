import { book, inks, paintRows } from "./ledge.js";

export const nookSize = { wide: 88, tall: 90, feet: 17 };
const wood = "#7867a7", dark = "#352c58", cream = "#ffdcaa";
const plant = ["...g..g.", "gg.g.gg.", ".gggg...", "...g.gg.", "..ggg...", "pppppppp", ".pppppp.", ".pbbbpp.", "..pppp.."];
const mug = ["mmmmm...", "maaaamm.", "mwwwwm.m", "mwwwwmmm", "mwwwwm..", ".mmmm...", "........", "mmmmmmm."];

function letters(box, left, top, rows, colors) {
  rows.forEach((row, y) => [...row].forEach((one, x) => colors[one] && box(left + x, top + y, 1, 1, colors[one])));
}
export function scenery(box) {
  box(1, 10, 2, 63, dark);
  box(3, 14, 1, 59, wood);
  for (let i = 0; i < 9; i++) {
    const x = 4 + 8 * i, y = 12 + Math.round(Math.sin(i * 0.42) * 5);
    box(x, y, 8, 1, wood);
    if (i % 2) {
      box(x, y, 1, 5, wood);
      box(x - 1, y + 4, 3, 3, cream);
      box(x, y + 5, 1, 1, "#ffffff");
    }
  }
  [wood, "#79cfbf", "#df96b4"].forEach((cover, i) => {
    box(7, 69 - 4 * i, 16 - i * 2, 4, cover);
    box(9, 70 - 4 * i, 12 - i * 2, 2, "#eddbe5");
  });
  letters(box, 10, 49, plant, { p: "#dea395", b: cream, g: "#83d4b6" });
  letters(box, 71, 65, mug, { m: "#91deb9", w: "#65a9ac", a: "#603c58" });
}
/** A stocking hangs from each knee, one a little further forward. */
function leg(box, side, swing, skin) {
  const sin = swing / 11, cos = Math.sqrt(1 - sin * sin);
  for (let y = 0; y <= 17; y++)
    for (let x = -15; x <= 15; x++) {
      const across = Math.round(x * cos - y * sin), down = Math.round(x * sin + y * cos), toe = across - side;
      let ink;
      if (down >= 11 && down <= 15 && Math.abs(toe) <= 5) {
        ink = inks.ink;
        if (down < 15 && Math.abs(toe) <= 4)
          ink = down === 11 && toe >= -3 && toe < 0 ? inks.pleat : down < 13 ? inks.shoe : inks.iris;
      } else if (down >= 0 && down < 11 && Math.abs(across) <= 4) {
        const stripe = down >= 3 && (down - 3) % 5 < 2;
        ink = Math.abs(across) === 4 ? inks.ink : down < 3 ? skin : across === 3 ? inks.iris : stripe ? inks.pleat : inks.shoe;
      }
      if (ink) box(23 + side * 6 + x, 41 + y, 1, 1, ink);
    }
}
/** The singer reading in the nook. `fill` colours one rectangle, so any surface can show it. */
export function drawNook(fill, { rows, skin }, lift = 0) {
  scenery(fill);
  const box = (x, y, w, h, color) => fill(22 + x, 31 + y, w, h, color);
  leg(box, -1, 0, skin);
  leg(box, 1, -4, skin);
  paintRows(box, rows);
  // The skirt falls lowest between the knees.
  for (let x = 9; x <= 37; x++) {
    const d = Math.abs(x - 23), hem = d >= 13 ? 1 : d >= 11 ? 3 : d >= 8 ? 4 : d >= 4 ? 5 : 6;
    box(x, 40, 1, hem + 1, inks.ink);
    box(x, 40, 1, hem, d === 4 || d === 10 || d >= 12 ? inks.pleat : inks.fabric);
  }
  book((x, y, w, h, color) => box(x, y - lift, w, h, color), skin);
}
