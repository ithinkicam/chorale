const glancing = new WeakMap();
const ink = "#231936", edge = "#16132d";

/** The portrait's own pixels, or null when they can't be read exactly as drawn. */
export function pixelsOf(img) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  try {
    context.drawImage(img, 0, 0, 48, 48);
    const { data } = context.getImageData(0, 0, 48, 48);
    return Array.from({ length: 48 }, (_, y) =>
      Array.from({ length: 48 }, (_, x) => {
        const at = 4 * (48 * y + x);
        return data[at + 3] ? "#" + [...data.slice(at, at + 3)].map((n) => n.toString(16).padStart(2, "0")).join("") : null;
      }),
    );
  } catch {
    return null;
  }
}

// Each eye as `portrait` draws it: its colour, its top left corner and its shape.
const shapes = [
  [edge, -1, 20, ["11", "11", "11"]],
  [edge, -1, 22, ["11", "11", "11"]],
  [ink, -2, 21, ["1111", "1001"]],
];

/** The same face with its eyes shut, then looking up. Null for a face it doesn't know. */
export function looks(rows) {
  const shut = rows.map((row) => [...row]), up = rows.map((row) => [...row]);
  for (const x of [17, 29]) {
    const shape = shapes.find(([color, dx, y, bits]) =>
      bits.every((row, j) => [...row].every((bit, i) => (rows[y + j][x + dx + i] === color) === (bit === "1"))),
    );
    if (!shape) return null;
    const [color, dx, y, bits] = shape, skin = rows[19][x];
    bits.forEach((row, j) => [...row].forEach((bit, i) => {
      if (bit === "1") shut[y + j][x + dx + i] = up[y + j][x + dx + i] = skin;
    }));
    for (const side of [-1, 0]) {
      shut[22][x + side] = color;
      for (const j of [19, 20, 21]) up[j][x + side] = edge;
    }
  }
  return { shut, up };
}

// Drawn as `portraitSvg` draws it, one path to a colour. Any other way rounds
// differently at some sizes, and the whole portrait would shimmer.
export function picture(rows) {
  const paths = new Map();
  rows.forEach((row, y) => {
    for (let x = 0, end; x < 48; x = end) {
      for (end = x + 1; end < 48 && row[end] === row[x]; ) end++;
      if (row[x]) paths.set(row[x], (paths.get(row[x]) ?? "") + `M${x} ${y}h${end - x}v1h-${end - x}z`);
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" shape-rendering="crispEdges">${[...paths].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join("")}</svg>`;
}

/**
 * The singer in `img` blinks, looks up from the page for a moment, and goes back.
 * It plays once, in under a second. The picture's address and size never change.
 * Returns a function that puts the portrait back at once.
 */
export function glance(img) {
  glancing.get(img)?.();
  let timer, over = false;
  const stop = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    if (glancing.get(img) === stop) glancing.delete(img);
    img?.style?.removeProperty("content");
    img?.removeEventListener("load", stop);
  };
  if (!(img instanceof HTMLImageElement) || !img.complete || !img.naturalWidth || matchMedia("(prefers-reduced-motion: reduce)").matches) return stop;
  const rows = pixelsOf(img), seen = rows && looks(rows);
  if (!seen) return stop;
  glancing.set(img, stop);
  // A new picture in the same place shows as soon as it is there.
  img.addEventListener("load", stop);
  const [shut, up] = [seen.shut, seen.up].map((rows) => Object.assign(new Image(), { src: "data:image/svg+xml," + encodeURIComponent(picture(rows)) }));
  const steps = [[shut, 90], [up, 680], [shut, 90]];
  const next = () => {
    const step = steps.shift();
    if (over || !step || !img.isConnected) return stop();
    img.style.content = `url("${step[0].src}")`;
    timer = setTimeout(next, step[1]);
  };
  Promise.all([shut.decode(), up.decode()]).then(next, stop);
  return stop;
}
