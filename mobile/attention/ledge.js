export const inks = { ink: "#231936", fabric: "#fff6fa", iris: "#805baf", shoe: "#ac87dc", shade: "#443158", pink: "#ff6484", pleat: "#cfbcdf" };
const neck = 30, jaw = 28;
// What happens, in order: how long, which way the eyes go and how far the head leans.
const story = [
  { hold: 600, gaze: [0, 1], lean: 0 },
  { hold: 220, gaze: [1, 0], lean: 0 },
  { hold: 80, gaze: [1, -1], lean: 1 },
  { hold: 1100, gaze: [1, -1], lean: 2 },
  { hold: 80, gaze: [0, 1], lean: 1 },
  { hold: 500, gaze: [0, 1], lean: 0 },
];

/**
 * The workshop's noticing scene, drawn from a singer's own resting portrait: the
 * singer reads, looks up and goes back to the page. Null for a face it doesn't know.
 */
export function scenes(rows, sequence = story) {
  const skin = rows[19][17], edge = rows[20][16];
  for (const x of [16, 28])
    for (let y = 19; y < 24; y++)
      for (const side of [-1, 0, 1, 2])
        if ((rows[y][x + side] === edge) !== (y >= 20 && y < 23 && (side === 0 || side === 1))) return null;
  return sequence.map(({ hold, gaze, lean }) => {
    const all = rows.slice(0, 42).map((row) => [...row]);
    for (const x of [16, 28]) for (let y = 20; y < 23; y++) all[y][x] = all[y][x + 1] = skin;
    for (const x of [16, 28]) for (let y = 20; y < 23; y++) for (const side of [0, 1]) all[y + gaze[1]][x + gaze[0] + side] = edge;
    // Whole rows slide, so nothing changes size and the face stays in one piece.
    const drawn = all.map((row, y) => {
      const shift = y < jaw ? Math.ceil((lean * (jaw - y)) / neck) : 0;
      return [...Array(shift).fill(null), ...row, ...Array(2 - shift).fill(null)];
    });
    return { hold, rows: drawn, skin };
  });
}

/** The open book, and the hands that hold it. */
export function book(box, skin) {
  for (let x = 12; x <= 34; x++) {
    const top = 30 + Math.floor((11 - Math.abs(x - 23)) / 3);
    box(x, top, 1, 12, inks.ink);
    box(x, top + 1, 1, 2, inks.fabric);
    box(x, top + 3, 1, 9, x < 23 ? inks.iris : inks.shoe);
  }
  box(23, 35, 1, 7, inks.shade);
  box(29, 32, 2, 7, inks.pink);
  for (const x of [10, 33]) box(x, 36, 4, 4, skin);
}

/** The same singer at rest, as the Mac draws every singer. Null for any other picture. */
export function resting(face) {
  const parts = typeof face === "string" && /^(api\/faces\/\d{6}-[a-z]+-)(?:idle|working|waiting|done)(-[0-9a-f]{6}\.svg)$/.exec(face);
  return parts ? parts[1] + "idle" + parts[2] : null;
}

export const brush = (context) => (x, y, w, h, color) => {
  context.fillStyle = color;
  context.fillRect(x, y, w, h);
};
export const paintRows = (box, rows) =>
  rows.forEach((row, y) => row.forEach((color, x) => color && box(x, y, 1, 1, color)));

function paintReading(context, { rows, skin }) {
  const box = brush(context);
  context.clearRect(0, 0, 50, 42);
  paintRows(box, rows);
  book(box, skin);
}
