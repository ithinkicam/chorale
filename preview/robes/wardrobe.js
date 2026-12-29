import { cast } from "../../shared/choir/cast.js";
import { portrait, defaultInks } from "../../shared/choir/portraits.js";
import { COLOURS, observance } from "../../shared/liturgical.js";
import { here } from "../../playroom/singers.js";

export const invented = cast().filter(({ name }) => !here.some((one) => one.name === name));
export const singers = [...here, ...invented];

// A look is a cut and a trim. The color always comes from the calendar, and
// `days` are the calendar's own names for when it is worn.
export const looks = {
  "Advent": { colour: "violet", days: ["Advent"], length: 8,
    when: "The four weeks before Christmas",
    note: "Violet cassocks and the plain cottas. Nothing extra yet." },
  "Rose Sundays": { colour: "rose", days: ["Gaudete Sunday", "Laetare Sunday"], length: 9, trim: "scallop", bow: true,
    when: "One Sunday in Advent, and one in Lent",
    note: "Rose for a day, with a scalloped hem and a bow. Tomorrow it goes back in the cupboard." },
  "Christmas Eve": { colour: "white", days: ["Christmas Eve"], length: 12, trim: "band", bell: true,
    when: "December 24",
    note: "The long surplices come out, with sleeves wide enough to lose a pencil in." },
  "Christmas": { colour: "white", days: ["Christmas"], length: 10, trim: "lace", holly: true,
    when: "December 25 to January 5",
    note: "The good lace, and a sprig of holly for twelve days." },
  "Epiphany": { colour: "white", length: 10, trim: "stars", cape: true,
    days: ["The Epiphany", "The Baptism of Our Lord", "The Last Sunday after the Epiphany", "The Transfiguration"],
    when: "January 6, the first and last Sundays after it, and August 6",
    note: "Short gold capes, with small stars along the hem." },
  "Ordinary days": { colour: "green", days: ["Season after the Epiphany"], length: 8,
    when: "Between Epiphany and Lent",
    note: "Green cassocks. The lace has gone to be washed." },
  "Candlemas": { colour: "white", days: ["The Presentation"], length: 12, trim: "band", bell: true, candle: true,
    when: "February 2",
    harder: { waiting: "The flame is a second yellow light, so it takes a moment longer to find the question mark." },
    note: "One candle each, held out in front." },
  "Lent": { colour: "violet", days: ["Ash Wednesday", "Lent"], length: 10, plain: true, cloth: "#cdbfa9",
    when: "Ash Wednesday until Palm Sunday",
    note: "Unbleached linen, with no pleats and no trim. Even the gold clasps are put away." },
  "Holy Week": { colour: "red", days: ["Holy Week"], length: 10, plain: true, panel: true, palm: true,
    when: "Palm Sunday to Maundy Thursday",
    note: "A long red panel down the front, and a palm cross pinned beside it." },
  "Good Friday": { colour: "black", days: ["Good Friday", "Holy Saturday"], length: 0, plain: true,
    when: "Good Friday and Holy Saturday",
    harder: { working: "In black, this is harder to tell from resting at chat size.", done: "In black, this is harder to tell from resting at chat size." },
    note: "Black cassocks and nothing over them." },
  "Easter": { colour: "white", days: ["Easter", "Trinity Sunday"], length: 11, trim: "flowers", bell: true,
    when: "Easter Day until Pentecost, and once more on Trinity Sunday",
    note: "The widest sleeves, and a garland all the way round the hem. Somebody was up late sewing." },
  "Pentecost": { colour: "red", days: ["The Day of Pentecost"], length: 11, trim: "flames", cape: true,
    when: "Fifty days into Easter",
    note: "Red capes, and small flames climbing up from the hem." },
  "Summer": { colour: "green", days: ["Season after Pentecost"], length: 6, bare: true,
    when: "After Pentecost, all the way to Advent",
    note: "Short cottas and short sleeves. The organ loft is very warm." },
  "All Saints": { colour: "white", days: ["All Saints' Day"], length: 12, trim: "ribbon", cape: true,
    when: "November 1",
    note: "A ribbon round the hem with every color the year has worn." },
};

export function lookFor(now) {
  const { name } = observance(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return Object.keys(looks).find((look) => looks[look].days.includes(name));
}

// Feet are drawn from the front, toes at the bottom. "s" is the singer's own
// skin and "R" is the season. Other letters are in the inks list below.
const knee = "...ksssk...", stocking = "...kwwwk...";
export const details = {
  Agnes: { says: "Enormous buckles. The shoes are mostly there to hold them up.", foot: [
    stocking, stocking, stocking, stocking, "..kkwwwkk..",
    ".kdddddddk.", ".ggggggggg.", ".ggdddddgg.", ".ggdddddgg.", ".ggggggggg.", "..kkkkkkk.."] },
  June: { says: "Striped socks. Shoes are for people who go outside.", foot: [
    "...klllk...", "...kwwwk...", "...klllk...", "...kwwwk...", "..kkwwwkk..",
    ".klllllllk.", ".klllllllk.", ".kwwwwwwwk.", ".klllllllk.", ".klllllllk.", "..kkkkkkk.."] },
  Kit: { says: "Mint Crocs, worn with socks, without apology.", foot: [
    stocking, stocking, stocking, stocking, "..kkwwwkk..",
    ".kmwwwwwmk.", ".kmkmkmkmk.", ".kmmmmmmmk.", ".kmmkmkmmk.", ".kmmmmmmmk.", "..kkkkkkk.."] },
  Timber: { says: "Timber wears wooden clogs, and has glued felt underneath so nobody hears them coming.", foot: [
    knee, knee, knee, knee, "..kkssskk..",
    ".kosssssok.", ".koooooook.", ".konnnnnok.", ".koooooook.", ".kaaaaaaak.", "..kkkkkkk.."] },
  Gable: { says: "House slippers. One gable each, and a light left on.", foot: [
    stocking, stocking, stocking, stocking, "..kkwrwkk..",
    "..krrrrrk..", ".krrrrrrrk.", "krrrrrrrrrk", ".kuyunuyuk.", ".kuuunuuuk.", "..kkkkkkk.."] },
  Fagan: { says: "Wooden clogs. I like you to hear me coming before I ask whether you tested it.", foot: [
    stocking, stocking, stocking, stocking, "..kkwwwkk..",
    ".kvvvvvvvk.", "kvvvvvvvvvk", "koooooooook", "koyoooooook", "koooooooook", ".kkkkkkkkk."] },
  Heather: { says: "Soft enough for standing in the back of the nave, and sturdy enough for a long walk home.", foot: [
    knee, knee, knee, knee, "..kkssskk..",
    ".khhhhhhhk.", ".khhhhhhhk.", ".khhhhhhhk.", ".kuuuuuuuk.", ".kuuuuuuuk.", "..kkkkkkk.."] },
  Pip: { says: "Little pink flats, each with a bow.", foot: [
    knee, knee, knee, knee, "..kkssskk..",
    "..ksssssk..", ".kwwpppwwk.", ".kwpwwwpwk.", ".kpppppppk.", "..kkkkkkk..", "..........."] },
  Sol: { says: "Lemon socks. The hole is on the list.",
    left: [
      "...kyyyk...", "...kyyyk...", "...kyyyk...", "...kyyyk...", "..kkyyykk..",
      ".kyyyyyyyk.", ".kyyyyyyyk.", ".kyyyyyyyk.", ".koooooook.", ".koooooook.", "..kkkkkkk.."],
    foot: [
      "...kyyyk...", "...kyyyk...", "...kyyyk...", "...kyyyk...", "..kkyyykk..",
      ".kyyyyyyyk.", ".kyyyynnyk.", ".kyyynssnk.", ".kooonssnk.", ".koooonnok.", "..kkkkkkk.."] },
  Theo: { says: "Tartan slippers. There is a cold patch by the organ.", foot: [
    knee, knee, knee, ".kkkkkkkkk.", ".kwwwwwwwk.",
    ".kwwwwwwwk.", ".krrvrvrrk.", ".kvvyvyvvk.", ".krrvrvrrk.", ".kvvyvyvvk.", "..kkkkkkk.."] },
  Iris: { says: "Tall boots that take eleven minutes to lace.", foot: [
    "..kknnnkk..", "..knwnwnk..", "..knnwnnk..", "..knwnwnk..", "..knnwnnk..",
    "..knwnwnk..", ".knnnwnnnk.", ".knnnnnnnk.", ".knnnnnnnk.", ".kdddddddk.", "..kkkkkkk.."] },
  Nell: { says: "One blue sock, whatever the season. The other one is correct.",
    left: [
      "...kRRRk...", "...kRRRk...", "...kRRRk...", "...kRRRk...", "..kkRRRkk..",
      ".kRRRRRRRk.", ".kRRRRRRRk.", ".kRRRRRRRk.", ".kRRRRRRRk.", ".kSSSSSSSk.", "..kkkkkkk.."],
    foot: [
      "...kbbbk...", "...kbbbk...", "...kbbbk...", "...kbbbk...", "..kkbbbkk..",
      ".kbbbbbbbk.", ".kbbbbbbbk.", ".kbbbbbbbk.", ".kbbbbbbbk.", ".keeeeeeek.", "..kkkkkkk.."] },
  Mina: { says: "Frilled ankle socks and red shoes with a strap.", foot: [
    knee, knee, knee, "..kwqwqwk..", ".kwwwwwwwk.",
    ".krwwwwwrk.", ".krrrgrrrk.", ".krwwwwwrk.", ".krrrrrrrk.", ".krrrrrrrk.", "..kkkkkkk.."] },
  Bea: { says: "Roller skates. Not on the chancel steps, by agreement.", foot: [
    "..kkkkkkk..", "..kwwfwwk..", "..kwfwfwk..", "..kwwfwwk..", "..kwfwfwk..",
    ".kwwwfwwwk.", ".kwwwwwwwk.", ".kfffffffk.", ".kkkkkkkkk.", ".yyykkkyyy.", ".yyy...yyy."] },
  Leon: { says: "Spats, buttoned, to go with the moustache.", foot: [
    "...kdddk...", "...kdddk...", "..kkkkkkk..", "..kwwgwwk..", "..kwwwwwk..",
    ".kwwwgwwwk.", ".kwwwwwwwk.", ".kdwwwwwdk.", ".kdddddddk.", ".kdddddddk.", "..kkkkkkk.."] },
  Max: { says: "Yellow wellies. It might rain.", foot: [
    knee, ".kkkkkkkkk.", ".kyyyyyyyk.", "..kywyyyk..", "..kywyyyk..",
    "..kywyyyk..", ".kyyyyyyyk.", ".kywyyyyyk.", ".kyyyyyyyk.", ".koooooook.", "..kkkkkkk.."] },
};

const leaf = "#2f7a4f", palm = "#7d8b2f";
const inks = {
  k: defaultInks.ink, w: defaultInks.fabric, q: defaultInks.pleat, d: "#574372",
  g: defaultInks.clasp, l: defaultInks.shoe, m: defaultInks.mint, p: defaultInks.pink,
  f: "#d1406a", y: defaultInks.lemon, o: defaultInks.honey, r: "#c8434f",
  v: "#2f6b57", n: "#8d4f3c", b: defaultInks.blue, e: defaultInks.sea,
  h: "#9a63b5", u: "#f3e6c4", a: "#b9b2a6",
};

function blend(from, to, amount) {
  const at = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map((i) =>
    Math.round(at(from, i) + (at(to, i) - at(from, i)) * amount).toString(16).padStart(2, "0")).join("");
}

// The left foot sets off first and the right one follows a beat behind.
export const swings = [
  [0, 0], [1, 0], [2, 1], [2, 2], [1, 2], [0, 1],
  [-1, 0], [-2, -1], [-2, -2], [-1, -2], [0, -1],
];

export const poses = {
  idle: { name: "Resting", says: "Hands down, and nothing to do for a moment." },
  working: { name: "Working", says: "An open book. At chat size it hides the ankles, so look for shoes and not socks." },
  waiting: { name: "Waiting", says: "A gold question mark by the hood, because somebody is needed." },
  done: { name: "Done", says: "Both arms up." },
};

export function dressed(person, name, { portrait: small = false, frame = 0, pose = "idle" } = {}) {
  const look = looks[name], c = defaultInks;
  const dye = COLOURS[look.colour], fold = blend(dye, c.ink, 0.35);
  const skin = c.skin[person.skin], cloth = look.cloth ?? c.fabric;
  const rest = pose === "idle", reading = pose === "working", done = pose === "done";
  const rows = portrait({ ...person, pose });
  while (rows.length < (small ? 48 : 58)) rows.push(Array(48).fill(null));
  const box = (x, y, w, h, color) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (rows[j] && i >= 0 && i < 48) rows[j][i] = color;
  };
  const oval = (cx, cy, rx, ry, color) => {
    for (let y = -ry; y <= ry; y++) {
      const r = Math.round(rx * Math.sqrt(1 - (y / ry) ** 2));
      box(cx - r, cy + y, 2 * r + 1, 1, color);
    }
  };
  for (const row of rows.slice(39)) row.fill(null);

  // The cassock keeps the shape of the everyday robe.
  oval(23, 39, 14, 7, dye);
  const wide = (i) => 9 + (i >> 1);
  for (let i = 0; i < 10; i++) box(23 - wide(i), 32 + i, 2 * wide(i) + 1, 1, dye);
  for (const x of [12, 18, 23, 28, 34]) for (let y = 38; y < 47; y++) if (rows[y][x] === dye) rows[y][x] = fold;

  const span = (i) => i < 10 ? wide(i) : Math.round(14 * Math.sqrt(1 - ((i - 7) / 7) ** 2));
  for (let i = 0; i < look.length; i++) box(23 - span(i), 32 + i, 2 * span(i) + 1, 1, cloth);
  const hem = 31 + look.length;
  if (!look.plain) for (const x of [16, 20, 25, 29]) box(x, 36, 1, hem - 35, c.pleat);
  const half = look.length ? span(look.length - 1) : -1;
  for (let x = 23 - half; x <= 23 + half; x++) {
    const step = Math.abs(x - 23);
    if (look.trim === "band") box(x, hem - 1, 1, 1, dye);
    if (look.trim === "lace") {
      if (step % 4 === 2) box(x, hem, 1, 1, dye);
      if (step % 4 === 0) box(x, hem - 1, 1, 1, dye);
    }
    if (look.trim === "stars" && step % 6 === 0) {
      box(x, hem - 3, 1, 3, c.honey);
      box(x - 1, hem - 2, 3, 1, c.honey);
    }
    if (look.trim === "scallop") {
      if (step % 4 !== 2) box(x, hem + 1, 1, 1, cloth);
      if (step % 4 === 0) box(x, hem, 1, 1, dye);
    }
    if (look.trim === "flames") {
      const tall = [4, 2, 1, 2][step % 4];
      box(x, hem - tall + 1, 1, tall, dye);
      if (step % 4 === 0) box(x, hem - 1, 1, 2, c.honey);
    }
    if (look.trim === "ribbon")
      box(x, hem - 2, 1, 2, Object.values(COLOURS)[((x - 23 + half) >> 1) % 6]);
    if (look.trim === "flowers") box(x, hem - 1, 1, 1, leaf);
  }
  if (look.trim === "flowers") for (const step of [-10, -5, 0, 5, 10]) {
    const [petal, middle] = step % 10 ? [c.lemon, c.pink] : [c.pink, c.lemon];
    box(22 + step, hem - 1, 3, 1, petal);
    box(23 + step, hem - 2, 1, 3, petal);
    box(23 + step, hem - 1, 1, 1, middle);
  }

  if (look.cape) for (let i = 1; i < 5; i++) {
    box(23 - wide(i), 32 + i, 2 * wide(i) + 1, 1, i === 4 ? fold : dye);
  }
  if (look.panel) {
    box(19, 34, 9, 10, dye);
    for (const x of [19, 27]) box(x, 34, 1, 10, fold);
  }
  oval(23, 32, 9, 2, dye);
  box(17, 34, 13, 1, fold);
  if (!look.plain) oval(23, 33, 1, 1, c.clasp);
  // An open book would hide these, so they move up to the collar.
  const up = reading ? 3 : 0;
  if (look.bow) {
    for (const x of [20, 25]) box(x, 34 - up, 2, 3, dye);
    box(22, 35 - up, 3, 1, dye);
    for (const x of [21, 25]) box(x, 37 - up, 1, 3, dye);
    box(23, 35 - up, 1, 1, fold);
  }
  if (look.palm) {
    const x = reading ? 27 : 30, y = reading ? 31 : 35;
    box(x, y, 1, 5, palm);
    box(x - 1, y + 1, 3, 1, palm);
  }
  if (look.holly) {
    for (const [x, y, w] of [[25, 34, 2], [24, 35, 4], [25, 36, 2], [29, 34, 2], [28, 35, 4], [29, 36, 2]])
      box(x, y - up, w, 1, leaf);
    box(27, 34 - up, 2, 1, "#d8324a");
    box(27, 35 - up, 1, 1, "#d8324a");
    box(28, 36 - up, 1, 1, "#d8324a");
  }

  // Away from rest, sleeves go under the hands, as in the live portrait.
  if (!rest) for (const side of [-1, 1]) {
    const x = 23 + side * 13, y = done ? 31 : 39, sleeve = look.length ? cloth : dye;
    if (look.bell && !done) box(x - 3, y, 7, 2, sleeve);
    oval(x, y - 2, 3, 3, sleeve);
    if (look.bare) for (let j = y - 2; j < y + 2; j++) for (let i = x - 3; i <= x + 3; i++) {
      if (rows[j][i] === sleeve) rows[j][i] = skin;
    }
    else if (!look.plain) box(x - (look.bell ? 3 : 2), y - 3, look.bell ? 7 : 5, 1, dye);
  }
  if (rest) for (const side of [-1, 1]) {
    const x = 23 + side * 13, reach = look.candle && side > 0 ? 3 : 0;
    oval(x + reach, look.bell ? 41 : 39, 2, 2, skin);
    const sleeve = look.length ? cloth : dye;
    if (look.bell) box(x - 3, 39, 7, 2, sleeve);
    oval(x, 37, 3, 3, sleeve);
    if (look.bare) for (let y = 37; y < 41; y++) for (let i = x - 3; i <= x + 3; i++) {
      if (rows[y][i] === sleeve) rows[y][i] = skin;
    }
    else if (!look.plain) box(x - (look.bell ? 3 : 2), look.bell ? 40 : 38, look.bell ? 7 : 5, 1, dye);
  }
  const seam = look.length ? blend(cloth, c.ink, 0.3) : c.ink;
  if (look.plain && !done) for (const x of [14, 32]) box(x, 36, 1, 5, seam);
  const lean = frame % 4 === 2 ? 1 : 0;
  // A holder keeps the flame clear of the hand and of every hood.
  if (look.candle && !rest) {
    // Under a raised hand there is only room for a short one.
    const x = done ? 44 : 43, y = done ? 33 : 39, tall = done ? 3 : 6, flame = done ? 2 : 3;
    for (let i = 39; i < x + 4; i++) if (rows[y][i] === null) box(i, y, 1, 1, c.clasp);
    box(x, y - tall, 3, tall, c.fabric);
    box(x + 2, y - tall, 1, tall, c.pleat);
    box(x + (done ? 1 : 0) + lean, y - tall - flame, 2, flame, c.honey);
    box(x + 1, y - tall - flame + 1, 1, flame - 1, c.lemon);
  }
  if (look.candle && rest) {
    box(40, 33, 3, 6, c.fabric);
    box(42, 33, 1, 6, c.pleat);
    box(39, 39, 5, 1, c.clasp);
    oval(41, 41, 2, 1, skin);
    box(40 + lean, 30, 2, 3, c.honey);
    box(41, 31, 1, 2, c.lemon);
  }
  // The everyday oval ends in a single pixel, which only shows without shoes over it.
  rows[46].fill(null);

  const colors = { ...inks, s: skin, R: dye, S: fold };
  const { foot, left = foot.map((row) => [...row].reverse().join("")) } = details[person.name] ?? details.June;
  [left, foot].forEach((art, index) => art.forEach((row, y) => {
    if (small && y < 3) return;
    const shift = small ? 0 : Math.round(swings[frame % swings.length][index] * y / (art.length - 1));
    [...row].forEach((key, x) => {
      if (key !== ".") box((index ? 25 : 11) + x + shift, (small ? 37 : 46) + y, 1, 1, colors[key]);
    });
  }));
  // Hands and the book go over everything, shoes included.
  if (!rest) for (const x of [10, 36]) oval(x, done ? 31 : 39, 2, 2, skin);
  if (reading) for (const x of [14, 24]) {
    box(x, 34, 9, 9, c.shade);
    box(x, 34, 9, 1, c.fabric);
    box(x, 35, 8, 7, c.robe);
  }
  return rows;
}
