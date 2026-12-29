import { renderMermaidSVG } from "beautiful-mermaid";
import { check, read, unmask } from "./read.js";

export const longest = 4000;
// The library measures labels for a font about this wide. Macs and iPhones have it.
const font = "Helvetica Neue";
const hex = /^#[0-9a-f]{6}$/i;
export const midnight = {
  bg: "#100e24",
  fg: "#faf7ff",
  accent: "#c4adff",
  line: "#a79bd0",
  muted: "#ccc5eb",
  surface: "#2c2546",
  border: "#c4adff",
};

const rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
function mix(a, share, b) {
  const [one, two] = [rgb(a), rgb(b)];
  return "#" + one
    .map((v, i) => Math.round(v * share + two[i] * (1 - share)).toString(16).padStart(2, "0"))
    .join("");
}

const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

/** macOS ignores dy and lines within a text, so each line becomes a text of its own. */
function lowered(text) {
  const [, tag, inside] = /^(<text\b[^>]*>)([\s\S]*)<\/text>$/.exec(text);
  const size = Number(attribute(tag, "font-size") ?? 16);
  const down = (dy = "0") => (dy.endsWith("em") ? parseFloat(dy) * size : Number(dy));
  let y = Number(attribute(tag, "y")) + down(attribute(tag, "dy"));
  const line = (words, x) => {
    if (!Number.isFinite(y)) throw Error("Unknown position");
    const colored = attribute(tag, "fill") ? tag : tag.replace("<text", '<text fill="var(--_text)"');
    const placed = colored.replace(/\sd?y="[^"]*"/g, "").replace(/>$/, ` y="${y}">`);
    return (x ? placed.replace(/\sx="[^"]*"/, ` x="${x}"`) : placed) + words.trim() + "</text>";
  };
  const lines = [...inside.matchAll(/<tspan\b([^>]*\sx="[^>]*)>([\s\S]*?)<\/tspan>/g)];
  if (!lines.length) return line(inside.replace(/<\/?tspan\b[^>]*>/g, ""));
  return lines
    .map(([, given, words]) => {
      y += down(attribute(given, "dy"));
      return line(words, attribute(given, "x"));
    })
    .join("");
}

/** Works out the library's colour formulas, which macOS can't read. */
function settle(svg) {
  const known = new Map();
  for (const [, name, value] of svg.matchAll(/--([\w-]+)\s*:\s*([^;"}]+)/g))
    if (!known.has(name)) known.set(name, value.trim());
  // The library's faintest text is too faint to read.
  known.set("_text-faint", "var(--_text-muted)");
  function color(value, depth = 0) {
    if (hex.test(value)) return value;
    if (depth > 8) throw Error("Unknown color");
    const next = (inner) => color(inner.trim(), depth + 1);
    const variable = /^var\(--([\w-]+)(?:,\s*([\s\S]+))?\)$/.exec(value);
    if (variable) {
      const found = known.get(variable[1]) ?? variable[2];
      if (found) return next(found);
    }
    const mixed = /^color-mix\(in srgb,\s*(.+?)\s+(\d+)%,\s*(.+?)(?:\s+\d+%)?\)$/.exec(value);
    if (mixed) return mix(next(mixed[1]), mixed[2] / 100, next(mixed[3]));
    throw Error("Unknown color");
  }
  return svg
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/(<svg[^>]*?) style="[^"]*"/, `$1 font-family="${font}, sans-serif"`)
    .replace(/<text\b[\s\S]*?<\/text>/g, lowered)
    // macOS takes a heavier weight for a condensed one.
    .replaceAll('font-weight="700"', 'font-weight="600"')
    .replace(/var\(--[\w-]+\)/g, (value) => color(value));
}

// The library puts these under the box they touch, out of sight.
const tip = { "cls-composition": 12, "cls-aggregation": 12 };

/** Puts arrowheads in as plain shapes, because macOS leaves markers out. */
function arrows(svg) {
  const heads = new Map();
  for (const [, tag, inside] of svg.matchAll(/<marker([^>]*)>([\s\S]*?)<\/marker>/g))
    heads.set(attribute(tag, "id"), {
      x: tip[attribute(tag, "id")] ?? Number(attribute(tag, "refX") ?? 0),
      y: Number(attribute(tag, "refY") ?? 0),
      box: !!attribute(tag, "viewBox"),
      inside,
    });
  return svg
    .replace(/<marker[\s\S]*?<\/marker>/g, "")
    .replace(/<(polyline|line)\b[^>]*>/g, (tag, kind) => {
      const ends = ["start", "end"].map((end) => ({ end, id: /url\(#([^)]+)\)/.exec(attribute(tag, "marker-" + end) ?? "")?.[1] }));
      if (!ends.some(({ id }) => id)) return tag;
      const points = kind === "line"
        ? [["x1", "y1"], ["x2", "y2"]].map((pair) => pair.map((name) => Number(attribute(tag, name))))
        : attribute(tag, "points").trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
      const width = Number(attribute(tag, "stroke-width") ?? 1);
      const drawn = ends.map(({ end, id }) => {
        const head = heads.get(id === "arrowhead-start" ? "arrowhead" : id);
        if (!id) return "";
        if (!head || head.box) throw Error("Unknown arrow");
        const line = end === "end" ? points : [...points].reverse();
        const [x, y] = line.at(-1);
        const from = line.findLast((p) => p[0] !== x || p[1] !== y) ?? [x - 1, y];
        const angle = (Math.atan2(y - from[1], x - from[0]) * 180) / Math.PI;
        return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${width}) translate(${-head.x} ${-head.y})">${head.inside}</g>`;
      });
      const plain = tag.replace(/\smarker-(?:start|end)="[^"]*"/g, "");
      return plain.endsWith("/>") ? plain + drawn.join("") : plain.replace(/>$/, "/>") + drawn.join("");
    });
}

const shapes = new Set("svg desc defs g rect text tspan line polyline polygon path circle ellipse title".split(" "));

/** Nothing here may run, load or point anywhere. */
function plain(svg) {
  const tags = [...svg.matchAll(/<\/?([a-zA-Z][\w:-]*)/g)].map(([, name]) => name);
  if (
    tags.some((name) => !shapes.has(name)) ||
    /url\(|@import|javascript:|\s(?:xlink:)?href=|\son\w+=|var\(|color-mix/i.test(svg.replace(/>[^<]*</g, "><"))
  )
    throw Error("Unsafe drawing");
  return svg;
}

/** A Mermaid diagram as a drawing that needs nothing else, or an error. */
export function draw(source, { colors = {} } = {}) {
  if (typeof source !== "string" || !source.trim() || source.length > longest)
    throw Error("Unsuitable diagram");
  const meant = read(source);
  const chosen = Object.fromEntries(
    Object.entries(midnight).map(([name, usual]) => [name, hex.test(colors[name]) ? colors[name] : usual]),
  );
  const drawn = renderMermaidSVG(meant.source, { ...chosen, font, padding: 16 });
  check(drawn, meant);
  const svg = plain(unmask(arrows(settle(drawn))));
  const [width, height] = ["width", "height"].map((name) => Number(attribute(/<svg[^>]*>/.exec(svg)[0], name)));
  if (!(width > 0 && height > 0 && width <= 6000 && height <= 6000)) throw Error("Unsuitable size");
  // The words go with the picture, so the two can't disagree.
  const words = meant.words;
  const written = words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { svg: svg.replace(/<svg\b[^>]*>/, `$&<desc>${written.replaceAll("$", "$$$$")}</desc>`), width, height, words };
}
