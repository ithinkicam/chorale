import { resting } from "../just-words/resting.js";

// Muted, glare-safe tones matched to Midnight without mascot brights.
const tone = {
  deep: "#19162e",
  slate: "#3c445c",
  slateHi: "#5c6887",
  teal: "#315457",
  tealHi: "#4c787a",
  plum: "#4e3f52",
  plumHi: "#705a74",
  ash: "#8d8fa3",
  silver: "#b9bccf",
  frost: "#dce0ee",
  skinA: "#d8b8a6",
  skinAShade: "#b08e7c",
  skinB: "#c8967a",
  skinBShade: "#9e6f57",
  cream: "#e8e0dc",
  creamDim: "#bdb1af",
  lamp: "#e5be8a",
  lampDim: "#a8845a",
  dusk: "#2e2a47",
  duskMid: "#433d63",
};

function canvas() {
  const rows = Array.from({ length: 48 }, () => Array(48).fill(null));
  const px = (x, y, color) => {
    if (y >= 0 && y < 48 && x >= 0 && x < 48 && color) rows[y][x] = color;
  };
  const box = (x, y, w, h, color) => {
    for (let j = y; j < y + h; j++) {
      if (j < 0 || j >= 48) continue;
      rows[j].fill(color, Math.max(0, x), Math.min(48, x + w));
    }
  };
  const oval = (cx, cy, rx, ry, color) => {
    for (let y = -ry; y <= ry; y++) {
      const r = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y / ry) ** 2)));
      box(cx - r, cy + y, 2 * r + 1, 1, color);
    }
  };
  const paintRows = (ox, oy, map, art) => {
    art.forEach((line, dy) => {
      [...line].forEach((ch, dx) => {
        if (map[ch]) px(ox + dx, oy + dy, map[ch]);
      });
    });
  };
  return { rows, px, box, oval, paintRows };
}

const quietSinger = () => resting({ hood: "claude", skin: 3, hair: 4, style: 2, glasses: true });

// Older profile facing right toward warm evening light rather than the reader.
function lookingOut() {
  const d = canvas();
  const { box, oval, px, paintRows } = d;

  // Shoulders and high wool knit collar — fuller, grounded silhouette.
  oval(21, 45, 17, 12, tone.deep);
  oval(21, 45, 16, 11, tone.plum);
  // Subtle vertical knit fold lines on left shoulder.
  for (let y = 35; y < 48; y++) {
    px(13, y, tone.plumHi);
    px(22, y, tone.plumHi);
  }
  // Draped shawl collar sitting softly around neck.
  oval(20, 34, 8, 4, tone.deep);
  oval(20, 34, 7, 3, tone.plumHi);
  box(15, 31, 9, 2, tone.plumHi);
  box(16, 32, 7, 1, tone.creamDim);

  // Warm rim hugging the outer right shoulder curve.
  for (const [x, y, hi] of [
    [26, 33, false],
    [28, 34, true],
    [30, 35, true],
    [32, 36, true],
    [33, 37, true],
    [34, 38, true],
    [35, 39, true],
    [36, 41, true],
    [36, 42, false],
    [37, 44, false],
  ]) {
    px(x, y, hi ? tone.lamp : tone.lampDim);
    px(x - 1, y, tone.lampDim);
  }

  // Clean neck flowing into collar with no stray dark speck.
  box(17, 25, 7, 7, tone.skinAShade);
  box(18, 25, 6, 6, tone.skinA);
  box(18, 25, 5, 1, tone.skinAShade);

  // Low silver bun behind head.
  oval(10, 18, 5, 5, tone.deep);
  oval(10, 18, 4, 4, tone.ash);
  box(8, 15, 3, 2, tone.silver);
  px(9, 15, tone.frost);

  // Head profile outline and warm skin, drawn cleanly with nose bridge and chin.
  oval(20, 17, 9, 10, tone.deep);
  oval(20, 17, 8, 9, tone.skinA);
  paintRows(
    25,
    11,
    { s: tone.skinA, d: tone.skinAShade, l: tone.lamp, o: tone.deep },
    [
      "sso...",
      "sslo..",
      "sslo..",
      "sslo..",
      "ssslo.",
      "ssslo.",
      "ssslo.",
      "ssslo.",
      ".ddlo.",
      ".sslo.",
      ".sslo.",
      ".sslo.",
      ".dso..",
      "ddo...",
      "oo....",
    ],
  );
  // Crisp outer keyline on lower jaw & cheek shadow.
  box(18, 24, 6, 1, tone.skinAShade);
  box(21, 20, 3, 1, tone.skinAShade);

  // Silver swept hair framing crown, temple, and nape.
  paintRows(
    11,
    6,
    { a: tone.ash, s: tone.silver, f: tone.frost, o: tone.deep },
    [
      "....ooooooooo...",
      "..ooaaasssffso..",
      ".oaassssffffsao.",
      "oaasssffffffssfo",
      "aasssfffffssaaao",
      "aasssffssaaa..aa",
      "aasssaaa......a.",
      "aassaaa.........",
      "aassaa..........",
      "aassaa..........",
      "aassaa..........",
      ".aaaa...........",
      "..aa............",
    ],
  );

  // Calm ear near left cheek.
  box(16, 17, 2, 4, tone.skinAShade);
  px(17, 18, tone.skinA);

  // Quiet eye turned right toward the light — not staring out at the reader.
  box(23, 14, 4, 1, tone.ash);
  box(24, 16, 3, 1, tone.deep);
  px(25, 17, tone.skinAShade);

  // Clean serene profile mouth line (no stray cluster).
  box(25, 22, 3, 1, tone.skinAShade);
  px(27, 22, tone.deep);
  return d.rows;
}

// Older seated figure in slate-teal knit sweater over plain cream crewneck.
function seated() {
  const d = canvas();
  const { box, oval, px, paintRows } = d;

  // Broad calm shoulders in muted teal wool sweater.
  oval(24, 45, 18, 13, tone.deep);
  oval(24, 45, 17, 12, tone.teal);
  // Soft knit vertical ridges for older everyday texture.
  for (const x of [13, 17, 21, 27, 31, 35]) {
    box(x, 34, 1, 14, tone.tealHi);
  }
  // Plain cream crewneck (no collar, no clasp, no clergy band).
  oval(24, 32, 7, 4, tone.deep);
  oval(24, 32, 6, 3, tone.creamDim);
  oval(24, 31, 5, 2, tone.cream);
  // Outer shoulder warm rim light hugging the right shoulder edge.
  for (const [x, y, hi] of [
    [32, 33, false],
    [34, 34, true],
    [36, 35, true],
    [37, 36, true],
    [38, 37, true],
    [39, 39, true],
    [40, 41, false],
  ]) {
    px(x, y, hi ? tone.lamp : tone.lampDim);
    px(x - 1, y, tone.lampDim);
  }

  // Smooth neck painted over collar top so no dark line/dot sits on the throat.
  box(20, 26, 8, 4, tone.skinBShade);
  box(21, 26, 6, 5, tone.skinB);
  box(21, 26, 6, 1, tone.skinBShade);

  // Ears.
  oval(14, 18, 2, 3, tone.skinBShade);
  oval(34, 18, 2, 3, tone.skinBShade);

  // Mature oval head.
  oval(24, 18, 10, 11, tone.deep);
  oval(24, 18, 9, 10, tone.skinB);
  // Gentle cheekbone & jawline modeling instead of blush.
  box(18, 25, 12, 2, tone.skinBShade);
  box(20, 26, 8, 1, tone.skinBShade);
  px(16, 20, tone.skinBShade);
  px(32, 20, tone.skinBShade);
  box(23, 18, 2, 3, tone.skinBShade);

  // Salt-and-pepper wavy short hair with softer temples.
  paintRows(
    13,
    6,
    { o: tone.deep, a: tone.ash, s: tone.silver, f: tone.frost },
    [
      ".....ooooooooooo.....",
      "...ooaaasssssffsoo...",
      "..oaassssffffffssao..",
      ".oasssffffffffffssao.",
      ".oassfssssssffffssao.",
      ".oassa.ssssssaaassao.",
      "oassaa..aaaa..aaassao",
      "oassaa..........aassa",
      "oasaa............aasa",
      "oasaa............aao.",
      "oaaa..............ao.",
      ".aa...............a..",
    ],
  );
  // Subtle forehead crease line.
  box(20, 13, 8, 1, tone.skinBShade);

  // Calm, narrowed resting eyes and soft silver brows.
  box(17, 15, 5, 1, tone.ash);
  box(26, 15, 5, 1, tone.ash);
  box(18, 17, 3, 2, tone.deep);
  box(27, 17, 3, 2, tone.deep);
  px(19, 17, tone.creamDim);
  px(28, 17, tone.creamDim);

  // Subtle nose tip and softer calm resting mouth.
  box(23, 21, 3, 1, tone.skinBShade);
  box(22, 24, 4, 1, tone.deep);
  px(21, 24, tone.skinBShade);
  px(26, 24, tone.skinBShade);
  return d.rows;
}

// Dusk bust with subtle turned-profile contour, zero eyes, warm rim, and quiet mug.
function silhouette() {
  const d = canvas();
  const { box, oval, px, paintRows } = d;

  // High-collared coat shoulders.
  oval(19, 45, 17, 12, tone.deep);
  oval(19, 45, 16, 11, tone.dusk);
  oval(19, 34, 8, 5, tone.duskMid);
  box(12, 29, 14, 6, tone.dusk);
  // Solid neck connecting head silhouette down into the collar (no floating head).
  box(14, 24, 10, 7, tone.deep);
  box(15, 24, 8, 7, tone.dusk);

  // Subtle cool fold line on left shoulder.
  for (const [x, y] of [
    [11, 35],
    [10, 36],
    [9, 38],
    [8, 40],
    [7, 42],
    [7, 44],
  ]) {
    px(x, y, tone.slateHi);
  }

  // Head silhouette with gentle turned profile (forehead/nose/chin shadow, zero eyes).
  oval(19, 17, 9, 10, tone.deep);
  oval(19, 17, 8, 9, tone.dusk);
  paintRows(
    25,
    12,
    { d: tone.dusk, o: tone.deep, m: tone.lampDim, l: tone.lamp },
    [
      "dm...",
      "dl...",
      "ddl..",
      "ddl..",
      ".ddl.",
      ".ddl.",
      ".dl..",
      "ddm..",
      "dm...",
      "do...",
      "o....",
    ],
  );
  // Soft nape & low hair silhouette behind left ear so it doesn't look like a sphere.
  oval(10, 19, 4, 4, tone.deep);
  oval(10, 19, 3, 3, tone.duskMid);

  // Soft silver hair contour sweeping organically across top-left.
  paintRows(
    10,
    7,
    { a: tone.ash, s: tone.silver, f: tone.frost, d: tone.duskMid },
    [
      ".....ddddddd.....",
      "...ddaaasssfd....",
      "..daasssfffssd...",
      ".daassffssssdd...",
      ".aassffssdddd....",
      "daassfddd........",
      "daassdd..........",
      "daassd...........",
      ".aasdd...........",
      ".aasd............",
      "..ad.............",
    ],
  );

  // Warm rim hugging the outer right shoulder curve behind the mug.
  for (const [x, y, hi] of [
    [25, 31, false],
    [27, 33, true],
    [29, 34, true],
    [31, 35, true],
    [33, 36, true],
  ]) {
    px(x, y, hi ? tone.lamp : tone.lampDim);
    px(x - 1, y, tone.lampDim);
  }

  // Quiet ceramic mug resting cleanly in foreground right with dark separator keyline.
  box(32, 36, 11, 10, tone.deep);
  box(33, 37, 9, 8, tone.deep);
  box(34, 38, 7, 6, tone.creamDim);
  box(34, 38, 5, 5, tone.cream);
  // Coffee/tea surface glint & warm rim on right lip.
  box(34, 38, 7, 1, tone.frost);
  px(40, 39, tone.lamp);
  px(40, 40, tone.lamp);
  // Clean mug handle.
  box(41, 39, 2, 1, tone.creamDim);
  box(43, 40, 1, 2, tone.creamDim);
  box(41, 42, 2, 1, tone.creamDim);
  return d.rows;
}

export const confidants = [
  {
    id: "looking-out",
    label: "Looking out",
    caption: "Older profile, turned toward the light",
    note: "Looking beside you instead of straight at you. Warm edge light, silver hair pulled low, no blush.",
    draw: lookingOut,
  },
  {
    id: "seated",
    label: "Seated",
    caption: "Steady knit sweater, calm eyes",
    note: "Broad everyday shoulders, salt-and-pepper hair, cream crewneck. Neither formal nor cute.",
    draw: seated,
  },
  {
    id: "silhouette",
    label: "Silhouette",
    caption: "Warm dusk bust, no eyes",
    note: "A quiet presence with no gaze at all, edged by lamplight beside a ceramic mug.",
    draw: silhouette,
  },
];

export const familiarFigure = {
  id: "singer",
  label: "Marlow",
  caption: "Familiar singer, quiet expression",
  draw: quietSinger,
};
