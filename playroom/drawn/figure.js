import { defaultInks, portrait } from "../../shared/choir/portraits.js";

const c = defaultInks;
export const clothes = { "Yellow hoodie": "hoodie", "Blue-violet robes": "robes" };

// Where each hand goes. A thing is held by its `grip`, a column from its left.
// In both hands, one goes `under` a mug so its handle shows.
export const poses = {
  "Hand raised": { left: [11, 38], right: [35, 33], big: true, from: "Her portrait already does this." },
  "Hands down": { left: [11, 38], right: [34, 38], from: "How a director stands between pieces." },
  "Waving": { left: [1, 27], right: [34, 38], wave: true, from: "An ordinary hello." },
  "Both hands in front": { left: [18, 39], right: [26, 39], both: true, from: "How anyone holds something with care." },
};

const clay = "#b5563c", leaf = "#4f9a5f", grain = "#d9a066";
export const things = {
  "A baton": { from: "Her portrait already holds one." },
  "Nothing": { from: "Always a full choice." },
  "A pencil": { grip: 1, tall: true, from: "For marking a score at rehearsal.", rows: ["ppp", "sss", "yyh", "yyh", "yyh", "yyh", "yyh", "ggg", " k "],
    inks: { p: c.pink, s: c.silver, y: c.lemon, h: c.honey, g: grain, k: c.ink } },
  "A score": { grip: 1, from: "Any director might carry one.", rows: ["bbbbbbbbb", "bfffbfffb", "bpppbpppb", "bfffbfffb", "bpppbpppb", "bfffbfffb", "bbbbbbbbb"],
    inks: { b: c.sea, f: c.fabric, p: c.pleat } },
  "A tuning fork": { grip: 1, tall: true, thin: true, from: "It gives a choir its first note.", rows: ["s s", "s s", "s s", "s s", "s s", "sss", " s ", " s ", " s ", " s "],
    inks: { s: c.silver } },
  "A mug": { grip: 1, under: true, from: "At home, or in any rehearsal room.", rows: ["  l    ", "   l   ", "       ", "mmmmm  ", "mmmmmmm", "mmlmm m", "mmmmmmm", "mmmmm  "],
    inks: { m: c.mint, l: c.silver } },
  "A potted plant": { grip: 1, from: "On many a windowsill.", rows: ["  l l  ", " lll ll", "lllllll", " lllll ", "   l   ", "ttttttt", " ttttt ", " ttttt "],
    inks: { l: leaf, t: clay } },
};

export const usual = { outfit: "Yellow hoodie", pose: "Hand raised", thing: "A baton", moving: false };
export const words = ({ pose, thing }) => pose + ", holding " + (thing === "Nothing" ? "nothing" : thing[0].toLowerCase() + thing.slice(1));

/** Her figure as rows of colors. Frame 1 is the other end of a small movement. */
export function figure({ outfit, pose, thing }, frame = 0, margin = 0) {
  const size = 48 + 2 * margin, blank = () => Array.from({ length: size }, () => Array(size).fill(null));
  const art = blank();
  portrait({ hood: "none", outfit: clothes[outfit], hands: false })
    .forEach((row, y) => row.forEach((color, x) => (art[y + margin][x + margin] = color)));
  const box = (to, x, y, w, h, color) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++)
      if (to[j + margin]?.[i + margin] !== undefined) to[j + margin][i + margin] = color;
  };
  const oval = (x, y, r) => {
    for (let j = -r; j <= r; j++) {
      const half = Math.round(r * Math.sqrt(1 - (j / r) ** 2));
      box(art, x - half, y + j, 2 * half + 1, 1, c.complexion);
    }
  };
  const outlined = (rows, inks, x, y) => {
    const layer = blank();
    rows.forEach((row, j) => [...row].forEach((ink, i) => ink !== " " && box(layer, x + i, y + j, 1, 1, inks[ink])));
    layer.forEach((row, j) => row.forEach((color, i) => {
      if (color) art[j][i] = color;
      else if (layer[j - 1]?.[i] || layer[j + 1]?.[i] || row[i - 1] || row[i + 1]) art[j][i] = c.edge;
    }));
  };
  const { big, both, wave } = poses[pose];
  let { left, right } = poses[pose];
  if (both && things[thing].under) [left, right] = [[17, 38], [22, 41]];
  if (both && things[thing].thin) [left, right] = [[19, 39], [25, 39]];
  if (both && thing === "A baton") [left, right] = [[16, 39], [23, 37]];
  const other = frame % 2, up = wave ? 0 : -other;
  const accent = clothes[outfit] === "robes" ? c.silver : c.clasp;

  if (thing === "A baton") {
    const [dx, dy] = both ? [1, -0.35] : big ? [0.5, -1] : [1, -0.5];
    const [x, y] = both ? [12, 40] : big ? [35, 32] : [36, 37], long = both ? 24 : big ? 14 : 11;
    for (const [out, wide, color] of [[1, 2, c.edge], [0, 1, c.fabric]])
      for (let i = 0; i < long; i++) {
        const px = x + Math.floor(i * dx), py = y + up - Math.floor(-i * dy);
        if (big) box(art, px - out, py, out ? 4 : 2, wide, color);
        else box(art, px, py - out, 1, out ? 4 : 2, color);
      }
    if (big) for (const [sx, sy, w, h] of [[42, 13, 1, 4], [45, 15, 2, 2], [44, 17, 2, 1], [45, 20, 3, 1]]) box(art, sx, sy, w, h, accent);
  } else if (things[thing].rows) {
    const { rows, inks, grip, tall, under } = things[thing];
    const x = both ? 22 - (rows[0].length >> 1) : right[0] + (big ? 3 : 2) - grip;
    outlined(rows, inks, x, (both ? (under ? 40 : 42) : right[1] + (tall ? 1 : 3)) - rows.length + up);
  }
  oval(right[0], right[1] + up, big ? 3 : 2);
  if (wave) {
    outlined([" ssss   ", "ssssss  ", "ssssss s", "ssssssss", "sssssss ", " sssss  "], { s: c.complexion }, left[0] - other, left[1]);
    box(art, 4 - other, 32, 6 + other, 3, c.complexion);
  } else oval(left[0], left[1] + (both ? up : 0), 2);
  return art;
}
