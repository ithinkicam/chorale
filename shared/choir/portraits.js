export const defaultInks = {
  edge: "#16132d",
  ink: "#231936",
  shade: "#443158",
  iris: "#805baf",
  shoe: "#ac87dc",
  fabric: "#fff6fa",
  pleat: "#cfbcdf",
  robe: "#603995",
  clasp: "#ffc950",
  blush: "#fa9295",
  skin: ["#ffddcd", "#ffc4a6", "#e9a37d", "#c8795f", "#9f5443", "#803f35"],
  hair: ["#fff3ef", "#ea6937", "#362640", "#fe67a0", "#c99afb", "#53caca"],
  roots: ["#c9acd1", "#993738", "#171226", "#a72d65", "#8354a3", "#27748f"],
  blue: "#95c6ff",
  sky: "#c8e5ff",
  sea: "#5375b7",
  crab: "#ff7140",
  claw: "#ffab63",
  rust: "#af382d",
  pink: "#ff6484",
  lemon: "#ffe273",
  mint: "#4cc8c0",
  violet: "#6451aa",
  case: "#9470aa",
  complexion: "#ffc3a6",
  butter: "#ffe59a",
  honey: "#ebac68",
  silver: "#d5e3ff",
  ice: "#afabff",
  concert: "#49478b",
};

/** An empty square to draw on, `size` pixels across. */
function drawing(size = 48) {
  const rows = Array.from({ length: size }, () => Array(size).fill(null));
  function box(x, y, w, h, color) {
    for (let j = y; j < y + h; j++) rows[j]?.fill(color, Math.max(0, x), x + w);
  }
  function oval(cx, cy, rx, ry, color) {
    for (let y = -ry; y <= ry; y++) {
      const r = Math.round(rx * Math.sqrt(1 - (y / ry) ** 2));
      box(cx - r, cy + y, 2 * r + 1, 1, color);
    }
  }
  return { rows, box, oval };
}

function hood({ oval, box }, type, c) {
  if (type === "lyra") {
    oval(23, 19, 20, 16, c.iris);
    oval(23, 17, 19, 15, c.pleat);
    oval(23, 16, 17, 14, c.shoe);
    box(17, 3, 10, 1, c.fabric);
    box(13, 4, 5, 1, c.fabric);
    box(10, 5, 4, 1, c.fabric);
  }
  if (type === "codex") {
    oval(23, 18, 20, 14, c.sea);
    for (const [x, y] of [
      [8, 24],
      [39, 24],
      [5, 17],
      [42, 17],
      [9, 10],
      [38, 10],
      [15, 6],
      [32, 6],
      [23, 5],
    ]) {
      oval(x, y, 5, 5, c.sea);
      oval(x, y - 1, 5, 4, c.blue);
      box(x - 2, y - 5, 5, 1, c.sky);
    }
    oval(23, 12, 16, 9, c.blue);
    for (let i = 0; i < 4; i++) {
      box(17 + i, 2 + i, 3, 1, c.ink);
      box(17 + i, 8 - i, 3, 1, c.ink);
    }
    box(24, 7, 7, 2, c.ink);
  }
  if (type === "claude") {
    oval(23, 19, 20, 14, c.rust);
    oval(23, 18, 20, 13, c.crab);
    for (const x of [7, 39]) {
      oval(x, 6, 5, 4, c.crab);
      box(x - 1, 1, 3, 5, null);
      box(x - 4, 2, 2, 3, c.claw);
      box(x - 1, 9, 3, 4, c.crab);
      for (const y of [16, 21, 26]) box(x < 20 ? 1 : 42, y, 4, 2, c.crab);
    }
    for (const x of [17, 29]) {
      oval(x, 5, 3, 3, c.fabric);
      oval(x, 5, 1, 2, c.ink);
    }
    box(22, 7, 3, 1, c.rust);
  }
  if (type === "antigravity") {
    [c.pink, c.lemon, c.mint, c.violet, c.shade].forEach((color, i) =>
      oval(23, 20 + i, 21 - i, 20 - i, color),
    );
  }
  if (type === "opencode") {
    box(2, 9, 43, 21, c.shade);
    box(4, 7, 39, 25, c.shade);
    box(4, 9, 39, 19, c.case);
    box(11, 1, 25, 9, c.shade);
    box(12, 1, 23, 2, c.case);
    box(20, 3, 7, 5, c.fabric);
    box(22, 4, 3, 3, c.shade);
    for (const x of [4, 40])
      for (const y of [14, 18, 22]) box(x, y, 3, 2, c.ink);
  }
}

export const expressions = ["deadpan", "delighted", "sheepish", "wink"];

function eyes({ box, oval }, p, c, x) {
  const dry = p.expression === "deadpan";
  const shy = p.expression === "sheepish";
  oval(x < 23 ? 14 : 32, 25, 2, 1, shy ? c.pink : c.blush);
  if (p.glasses) {
    const y = dry ? 23 : 21;
    oval(x, y, 5, 5, c.clasp);
    oval(x, y, 4, 4, c.skin[p.skin]);
  }
  if (dry) {
    box(x - 3, 20, 7, 1, c.edge);
    box(x + 1, 21, 2, 2, c.edge);
    box(x - 2, x === 17 ? 18 : 16, 4, 1, c.edge);
    if (x === 29) box(x - 3, 17, 2, 1, c.edge);
  } else if (p.expression === "delighted" || (p.expression === "wink" && x === 17) ||
             (!p.expression && p.pose === "done")) {
    box(x - 2, 21, 4, 1, c.ink);
    box(x - 2, 22, 1, 1, c.ink);
    box(x + 1, 22, 1, 1, c.ink);
  } else box(x - (shy ? 3 : 1), shy || p.pose === "working" ? 22 : 20, 2, 3, c.edge);
}

function face(d, p, c) {
  const { oval, box } = d;
  const hair = c.hair[p.hair],
    roots = c.roots[p.hair],
    skin = c.skin[p.skin];
  oval(23, 21, 16, 12, c.ink);
  oval(23, 21, 15, 11, roots);
  oval(23, 22, 13, 9, skin);
  for (const x of [12, 17, 22, 27, 32]) {
    const y = p.style === 2 ? 13 : 13 + ((x + p.style) % 3);
    oval(x, y, 3, 3, roots);
    oval(x, y - 1, 3, 3, hair);
  }
  if (p.style === 2) for (const x of [10, 34]) box(x, 14, 3, 14, hair);
  if (p.style === 1)
    for (const x of [9, 37])
      for (let i = 0; i < 4; i++) {
        oval(x + (i % 2), 25 + i * 3, 2, 2, roots);
        oval(x + (i % 2), 24 + i * 3, 2, 1, hair);
      }
  if (p.style === 3) for (const x of [6, 40]) oval(x, 25, 4, 5, hair);
  for (const x of [17, 29]) eyes(d, p, c, x);
  if (p.glasses) box(22, p.expression === "deadpan" ? 22 : 21, 3, 1, c.clasp);
  if (p.beard) {
    for (let i = 0; i < 4; i++) box(13 + i * 2, 26 + i, 21 - i * 4, 3, hair);
    oval(23, 26, 5, 2, skin);
  }
  if (p.moustache) for (const x of [20, 26]) oval(x, 25, 3, 1, roots);
  if (p.expression === "deadpan") {
    box(22, 27, 4, 1, c.ink);
    box(26, 26, 2, 1, c.ink);
    box(27, 25, 1, 1, c.ink);
    return;
  }
  if (p.expression === "sheepish") {
    box(22, 27, 3, 1, c.ink);
    return;
  }
  box(20, 25, 1, 2, c.ink);
  box(26, 25, 1, 2, c.ink);
  box(21, 27, 5, 1, c.ink);
  if (p.expression === "delighted" || (!p.expression && p.pose === "done")) {
    box(21, 25, 5, 3, c.ink);
    box(22, 27, 3, 1, c.pink);
  }
}

function uniform({ oval, box }, p, c) {
  const dye = c.robe, cloth = c.fabric;
  oval(23, 39, 14, 7, c.robe);
  for (let i = 0; i < 10; i++)
    box(14 - (i >> 1), 32 + i, 19 + 2 * (i >> 1), 1, cloth);
  for (const x of [16, 20, 25, 29]) box(x, 36, 1, 6, c.pleat);
  oval(23, 32, 9, 2, dye);
  oval(23, 33, 1, 1, c.clasp);
  if (p.pose === "working")
    for (const x of [14, 24]) {
      box(x, 34, 9, 9, c.shade);
      box(x, 34, 9, 1, c.fabric);
      box(x, 35, 8, 7, dye);
    }
  for (const side of [-1, 1]) {
    const x = 23 + side * 13,
      y = p.pose === "done" ? 31 : 39;
    oval(x, y - 2, 3, 3, cloth);
    oval(x, y, 2, 2, c.skin[p.skin]);
    oval(23 + side * 7, 44, 4, 3, c.shade);
    oval(23 + side * 7, 43, 4, 3, c.iris);
  }
  if (p.pose === "waiting") {
    ["01110", "10001", "00001", "00110", "00100", "00000", "00100"].forEach(
      (row, y) =>
        [...row].forEach((bit, x) => {
          if (bit === "1") box(38 + 2 * x, 2 * y, 2, 2, c.clasp);
        }),
    );
  }
}

// Swept fringe and flipped ends share a silhouette across both outfits.
function directorHair({box, oval}, c) {
  const white = c.hair[0], lilac = c.roots[0];
  function strand(x, y, rows) {
    const colors = { w:white, l:lilac, s:c.pleat, p:c.shade };
    rows.forEach((row, j) => {
      for (const [i, key] of [...row].entries())
        if (colors[key]) box(x+i, y+j, 1, 1, colors[key]);
    });
  }
  oval(21,16,16,14,lilac);
  oval(22,19,13,11,c.complexion);
  strand(1,1,[
    "..............wwwwwwww",
    "...........wwwwwwwwwwwww",
    ".........wwwwwwwwwwwwwwww",
    "........wwwwwwwwwwllllwwww",
    ".......wwwwwwwwlllwwwwllwww",
    "......wwwwwwwwllwwwwwwwllww",
    ".....wwwwwwwwllwwwwwwwllplw",
    ".....wwwwwwwwlwwwwwwwllpplw",
    "....wwwwwwwwllwwwwwwwl...lw",
    "....wwwwwwwllwwwwwwwll",
    "....wwwwwwllwwwwwwwll",
    "...wwwwwlllwwwwwwwll",
    "wwwwwwlllwwwwwwwwll",
    ".wwllllwwwwwwwwwll",
    "..llwwwwwwwwwwlll",
    "...wwwwwwwwwlll",
    "....wwwwlllll",
    "...wwwwll",
    "...wwwll",
    "..wwwwll",
    "wwwwwll",
    ".wwwwll",
    "..llwwll",
    ".wwwwwlll",
    "wwwwwllwwl",
    ".wwlllwwwll",
    "..l.wwwwlll",
    "....llwwwwll",
    "......llwwll",
    ".......wwll",
    "......wll"
  ]);
  strand(27,5,[
    "..wwwww",
    ".wwwwwwww",
    "wwwwwwwwww",
    "wlwwwwwwwww",
    "wllwwwwwwwww",
    ".wlwwwwwwwww",
    ".wllwwwwwwwww",
    "..wllwwwwwwww",
    "...wllwwwwwww",
    "....wlllwwwww",
    ".....wwlllwwww",
    "......wwwllll",
    ".......wwwwl",
    ".......lwwwl",
    ".......lwwwl",
    ".......lwwwwl",
    ".......llwwwww",
    ".......llwwwl",
    "......llwwwwww",
    "......lwwwlll",
    ".....llwwwwl",
    "....llwwwwwwl",
    "...llwwllwww",
    "..llwwwl..l",
    "....llwwl"
  ]);
}

function directorSprite(d, outfit, c, hands) {
  const {oval, box} = d;
  const robed = outfit === "robes";
  const accent = robed ? c.silver : c.clasp;
  const fabric = robed ? c.fabric : c.butter;
  const trim = robed ? c.concert : c.honey;
  directorHair(d,c);
  for (const x of [16,28]) {
    oval(x,21,1,1,c.edge);
    box(x-1,21,3,2,c.edge);
    if (robed) box(x-3,20,4,1,c.edge);
    oval(x===16?13:31,24,2,1,c.blush);
    oval(x===16?9:35,26,1,1,accent);
  }
  box(26,16,4,1,c.hair[0]);
  box(20,24,1,2,c.edge);
  box(24,24,1,2,c.edge);
  box(21,26,3,1,c.edge);

  oval(22,37,10,7,trim);
  for (let i=0; i<10; i++) {
    const width = robed ? 7+Math.floor(i/2) : [8,9,9,9,9,9,9,9,8,7][i];
    box(22-width,31+i,2*width+1,1,fabric);
  }
  if (!robed) box(16,39,13,1,trim);
  oval(14,35,4,3,fabric);
  if (hands) oval(11,38,2,2,c.complexion);
  oval(31,34,4,3,robed?trim:fabric);
  for (const side of [-1,1]) {
    const x = 22+side*5;
    oval(x,43,4,4,robed?trim:c.shade);
    oval(x,42,4,3,robed?c.ice:c.iris);
    box(x-2,40,4,1,robed?c.silver:c.shoe);
    oval(x,31,4,1,trim);
    oval(x,30,4,1,robed?c.ice:c.butter);
    if (robed) {
      for (const offset of [3,7]) box(22+side*offset,34,1,6,c.pleat);
    } else {
      box(22+2*side,32,1,5,c.fabric);
      box(21+2*side,36,2,1,c.fabric);
    }
  }
  if (robed) {
    box(20,32,5,1,c.silver);
    box(22,30,1,5,c.fabric);
  }
  if (!hands) return;
  // Keep a dark keyline between white hair and the baton.
  for (let i=0; i<14; i++) box(34+(i>>1),32-i,4,2,c.edge);
  for (let i=0; i<14; i++) box(35+(i>>1),32-i,2,1,c.fabric);
  oval(35,33,3,3,c.complexion);
  box(42,13,1,4,accent);
  box(45,15,2,2,accent);
  box(44,17,2,1,accent);
  box(45,20,3,1,accent);
}

export function portrait(person = {}, inks = {}) {
  const p = {
    hood: "codex",
    skin: 0,
    hair: 0,
    style: 0,
    pose: "idle",
    outfit: "choir",
    hands: true,
    ...person,
  };
  const c = { ...defaultInks, ...inks };
  const grid = drawing();
  if (p.hood === "none") {
    directorSprite(grid, p.outfit, c, p.hands);
    return grid.rows;
  }
  hood(grid, p.hood, c);
  face(grid, p, c);
  uniform(grid, p, c);
  if (p.hood === "lyra") {
    grid.oval(23, 34, 5, 3, c.iris);
    grid.oval(23, 34, 3, 3, c.lemon);
    grid.oval(25, 33, 2, 2, c.iris);
  }
  return grid.rows;
}

/** The pictures Cami can choose for herself, by name, in plain words. */
export const camiPictures = {
  usual: "With the baton",
  plain: "Just you",
  espresso: "With a tiny espresso",
  bottle: "With the giant water bottle",
};

const { edge, butter, honey, pleat, blush, complexion: skin } = defaultInks;
const palm = "#eba087", white = "#ffffff", coffee = "#6b3f2a", sweat = "#7cc4ff";
const mint = { base: "#9fe3cb", light: "#d3f7e9", lit: "#f1fffa", dark: "#6fc0a8", deep: "#469080" };

const cami = { hood: "none", outfit: "hoodie" };
// Her portrait without its hands or baton, down to the soles of her shoes.
function stand({ box }, left, top) {
  portrait({ ...cami, hands: false }).slice(0, 47).forEach((row, y) =>
    row.forEach((ink, x) => ink && box(left + x, top + y, 1, 1, ink)),
  );
}
function loweredArm({ box }, x, y) {
  box(x, y, 3, 3, butter);
  box(x, y + 2, 3, 1, honey);
}
function hand({ box }, x, y) {
  box(x, y, 3, 2, skin);
  box(x, y + 2, 3, 1, palm);
}

function plain() {
  const on = drawing(52);
  stand(on, 3, 3);
  loweredArm(on, 35, 38);
  hand(on, 36, 41);
  loweredArm(on, 12, 38);
  hand(on, 12, 41);
  return on.rows;
}

function espresso() {
  const on = drawing(52), { box } = on;
  stand(on, 5, 3);
  loweredArm(on, 37, 38);
  hand(on, 38, 41);
  // The sleeve, then fingers under the cup.
  box(16, 39, 4, 5, butter);
  box(16, 44, 4, 1, honey);
  box(16, 39, 1, 5, honey);
  box(10, 42, 6, 1, skin);
  box(15, 40, 1, 3, skin);
  box(11, 43, 5, 1, palm);
  // The cup and its handle.
  box(9, 37, 6, 4, white);
  box(10, 41, 4, 1, pleat);
  box(10, 37, 4, 1, coffee);
  box(14, 38, 1, 3, pleat);
  box(6, 38, 3, 1, white);
  box(6, 38, 1, 3, white);
  box(6, 40, 3, 1, pleat);
  box(7, 39, 2, 1, edge);
  return on.rows;
}

function strain({ box }) {
  const dots = (x, y, list) => list.forEach(([a, b]) => box(x + a, y + b, 1, 1, edge));
  for (const x of [16, 28]) box(x, 35, 5, 4, skin);
  dots(16, 34, [[0, 0], [1, 1], [2, 1], [3, 2], [2, 3], [1, 3], [0, 4]]);
  dots(28, 34, [[3, 0], [2, 1], [1, 1], [0, 2], [1, 3], [2, 3], [3, 4]]);
  box(22, 40, 5, 3, skin);
  box(21, 40, 7, 3, edge);
  box(22, 41, 5, 1, white);
  box(24, 41, 1, 1, edge);
  for (const x of [12, 31]) box(x, 39, 4, 2, blush);
}
function waterBottle({ box }) {
  const { base, light, lit, dark, deep } = mint;
  // Straw, lid and body.
  box(48, 1, 4, 9, lit);
  box(51, 1, 1, 9, dark);
  box(38, 9, 19, 2, light);
  box(37, 11, 21, 4, base);
  box(37, 14, 21, 1, deep);
  box(37, 15, 21, 27, base);
  box(55, 15, 3, 27, dark);
  box(39, 17, 3, 23, light);
  box(39, 18, 1, 9, lit);
  // The narrower half below.
  box(38, 41, 19, 1, dark);
  box(39, 42, 17, 15, base);
  box(53, 42, 3, 15, dark);
  box(41, 43, 2, 12, light);
  box(39, 55, 17, 2, deep);
  // The handle.
  box(58, 18, 4, 3, base);
  box(60, 18, 3, 17, base);
  box(62, 19, 1, 16, dark);
  box(58, 33, 4, 3, dark);
}
function reach({ box }, fromX, fromY, toX, toY) {
  for (let x = fromX; x <= toX; x++) {
    const y = Math.round(fromY + ((toY - fromY) * (x - fromX)) / (toX - fromX));
    box(x, y - 1, 1, 1, honey);
    box(x, y, 1, 4, butter);
    box(x, y + 4, 1, 1, honey);
  }
}
function bottle() {
  const on = drawing(64), { box } = on;
  stand(on, 2, 16);
  strain(on);
  waterBottle(on);
  // One arm round the front, the other heaving from below.
  reach(on, 31, 48, 47, 45);
  box(47, 45, 1, 5, honey);
  box(48, 44, 4, 5, skin);
  box(52, 45, 1, 3, skin);
  box(49, 46, 4, 1, palm);
  box(48, 48, 4, 1, palm);
  reach(on, 13, 51, 36, 54);
  box(36, 54, 1, 5, honey);
  box(37, 55, 6, 3, skin);
  box(37, 58, 5, 1, palm);
  box(43, 56, 1, 1, skin);
  for (const [x, y] of [[4, 11], [11, 6], [30, 9]]) {
    box(x + 1, y, 1, 1, sweat);
    box(x, y + 1, 3, 2, sweat);
    box(x, y + 1, 1, 1, white);
  }
  return on.rows;
}

// A dark line all the way round keeps white hair visible on a white page.
const outlined = (rows) =>
  rows.map((row, y) =>
    row.map((ink, x) =>
      ink ?? ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => rows[y + b]?.[x + a]) ? edge : null),
    ),
  );

const drawings = { plain, espresso, bottle };

/** One of Cami's pictures. A name that isn't one of them is the usual portrait. */
export const camiPicture = (name) =>
  Object.hasOwn(drawings, name ?? "") ? outlined(drawings[name]()) : portrait(cami);
