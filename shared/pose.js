import { spriteFor, pixels } from "./sprite.js";

const COTTA = "#f4f1e8";

const GLYPHS = {
  note: ["..##.", "..#.#", "..#..", "###..", "###.."],
  hand: [".#.", "###", "###", ".#.", ".#."],
  sparkle: ["..#..", "..#..", "#####", "..#..", "..#.."],
  z: ["####", "..#.", ".#..", "####"],
};

const GLYPH_COLOURS = { note: COTTA, sparkle: "#ffe27a", z: "#c9cfdd" };

const WORDS = { working: "working", blocked: "Needs you", done: "done", idle: "idle" };

const BREATH = { property: "opacity", from: 0.25, to: 1, period: 4000 };

export function stateWord(status) {
  return WORDS[status] ?? WORDS.idle;
}

export function reduceMotionFrom(result) {
  return result?.code === 0 && result.stdout.trim() === "1";
}

function glyph(name, colour) {
  return { name, grid: GLYPHS[name].map((row) => [...row].map((ch) => (ch === "#" ? colour : null))) };
}

function closeEyes(sprite) {
  if (!sprite.eyes) return sprite;
  const rows = sprite.rows.map((row) => [...row].map((ch) => sprite.eyes[ch] ?? ch).join(""));
  return { ...sprite, rows };
}

function bow(grid) {
  const cotta = grid.findIndex((row) => row.includes(COTTA));
  const top = grid.slice(0, cotta);
  return [grid[0].map(() => null), ...top, ...grid.slice(cotta + 1)];
}

export function pose(app, status, { robe, reduceMotion = false } = {}) {
  const sprite = spriteFor(app);
  const hand = sprite.colours[sprite.hand] ?? COTTA;
  if (status === "working") {
    return { grid: pixels(sprite, robe), glyph: glyph("note", GLYPH_COLOURS.note), motion: reduceMotion ? null : BREATH, dim: false };
  }
  if (status === "blocked") {
    return { grid: pixels(sprite, robe), glyph: glyph("hand", hand), motion: null, dim: false };
  }
  if (status === "done") {
    return { grid: bow(pixels(sprite, robe)), glyph: glyph("sparkle", GLYPH_COLOURS.sparkle), motion: null, dim: false };
  }
  return { grid: pixels(closeEyes(sprite), robe), glyph: glyph("z", GLYPH_COLOURS.z), motion: null, dim: true };
}
