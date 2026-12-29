import { test } from "node:test";
import assert from "node:assert/strict";
import { hoods } from "../../../../shared/choir/cast.js";
import { portrait, defaultInks } from "../../../../shared/choir/portraits.js";
import { COLOURS, observance } from "../../../../shared/liturgical.js";
import { here } from "../../../../playroom/singers.js";
import { details, dressed, invented, lookFor, looks, poses, singers as choir, swings } from "../../../../preview/robes/wardrobe.js";

const names = Object.keys(looks);
const each = (check) => choir.forEach((p) => names.forEach((look) => check(p, look)));
const feet = (art) => art.slice(47).flat().join();
const inks = (art) => new Set(art.flat().filter(Boolean));

test("a robe never touches a face, a hood or the shape of the body, apart from the candle held in front", () => {
  each((person, look) => {
    const live = portrait({ ...person, pose: "idle" });
    const art = dressed(person, look, { portrait: true });
    assert.equal(art.length, 48);
    assert.ok(art.every((row) => row.length === 48));
    assert.deepEqual(art.slice(0, 30), live.slice(0, 30), person.name + " " + look);
    for (let y = 30; y < 38; y++) for (let x = 0; x < 48; x++)
      // The candle is held in front, so it may pass over hair or a hood.
      if (!(look === "Candlemas" && x >= 34))
        assert.equal(!!art[y][x], !!live[y][x], `${person.name} ${look} ${x},${y}`);
  });
});

test("every singer has one favourite, and no two share it", () => {
  assert.deepEqual(Object.keys(details).sort(), choir.map((p) => p.name).sort());
  const seen = new Set(choir.map((p) => feet(dressed({ ...p, skin: 0 }, "Christmas"))));
  assert.equal(seen.size, choir.length);
});

test("a favourite survives every change of outfit", () => {
  for (const person of choir) {
    if (person.name === "Nell") continue;
    assert.equal(new Set(names.map((look) => feet(dressed(person, look)))).size, 1, person.name);
  }
});

test("Nell keeps one blue sock on, and the other one follows the season", () => {
  const nell = choir.find((p) => p.name === "Nell");
  for (const look of names) {
    const rows = dressed(nell, look).slice(47);
    const left = rows.flatMap((row) => row.slice(0, 23)), right = rows.flatMap((row) => row.slice(23));
    assert.ok(right.filter((color) => color === defaultInks.blue).length > 35, look);
    assert.ok(!left.includes(defaultInks.blue), look);
    assert.ok(left.includes(COLOURS[looks[look].colour]), look);
  }
});

test("only Nell wears blue below the collar, all year", () => {
  each((person, look) => {
    const blue = dressed(person, look).slice(36).flatMap((row) => row.slice(12, 35)).includes(defaultInks.blue);
    assert.equal(blue, person.name === "Nell", person.name + " " + look);
  });
});

test("the season's color comes from the liturgical calendar", () => {
  each((person, look) =>
    assert.ok(inks(dressed(person, look)).has(COLOURS[looks[look].colour]), look));
  const bodies = names.map((look) => dressed(choir[0], look).slice(30, 47).flat().join());
  assert.equal(new Set(bodies).size, names.length);
});

test("the candle stands clear of the sleeve, and the holly has its berries", () => {
  for (const person of choir) {
    const lit = dressed(person, "Candlemas"), plain = dressed(person, "Christmas Eve");
    const clear = [33, 34, 35, 36, 37].filter((y) =>
      lit[y].some((color, x) => color === defaultInks.fabric && !plain[y][x]));
    assert.ok(clear.length >= 4, person.name + " candle is lost in the sleeve");
    const festive = dressed(person, "Christmas").slice(33, 38).flat();
    assert.ok(festive.filter((color) => color === "#d8324a").length >= 3, person.name + " berries");
  }
});

test("Easter's garland has whole flowers, and a plain robe still shows its sleeves", () => {
  for (const person of choir) {
    const garland = dressed(person, "Easter").slice(39, 45).flatMap((row) => row.slice(9, 38));
    for (const petal of [defaultInks.pink, defaultInks.lemon])
      assert.ok(garland.filter((color) => color === petal).length >= 9, person.name + " flowers");
    for (const look of ["Lent", "Holy Week", "Good Friday"]) {
      const row = dressed(person, look)[38];
      assert.ok(row[14] !== row[12] && row[32] !== row[34], person.name + " " + look);
    }
  }
});

test("wide sleeves cover the wrist", () => {
  for (const person of choir) {
    const skin = defaultInks.skin[person.skin];
    assert.ok(!dressed(person, "Christmas Eve").slice(37, 41).flat().includes(skin), person.name);
  }
});

/** The year as a list of [date, look], one entry for each change of clothes. */
function changes(year) {
  const out = [];
  for (const now = new Date(year, 0, 1); now.getFullYear() === year; now.setDate(now.getDate() + 1)) {
    const look = lookFor(now);
    if (out.at(-1)?.[1] !== look) out.push([now.getMonth() + 1 + "/" + now.getDate(), look]);
  }
  return out;
}

test("the clothes change on the right days, whether Easter is early or late", () => {
  assert.deepEqual(changes(2035), [
    ["1/1", "Christmas"], ["1/6", "Epiphany"], ["1/8", "Ordinary days"], ["2/2", "Candlemas"], ["2/3", "Ordinary days"],
    ["2/4", "Epiphany"], ["2/5", "Ordinary days"], ["2/7", "Lent"], ["3/4", "Rose Sundays"], ["3/5", "Lent"],
    ["3/18", "Holy Week"], ["3/23", "Good Friday"], ["3/25", "Easter"], ["5/13", "Pentecost"], ["5/14", "Summer"],
    ["5/20", "Easter"], ["5/21", "Summer"], ["8/6", "Epiphany"], ["8/7", "Summer"], ["11/1", "All Saints"],
    ["11/2", "Summer"], ["12/2", "Advent"], ["12/16", "Rose Sundays"], ["12/17", "Advent"],
    ["12/24", "Christmas Eve"], ["12/25", "Christmas"],
  ]);
  const late = changes(2038);
  for (const [day, look] of [["3/10", "Lent"], ["4/4", "Rose Sundays"], ["4/18", "Holy Week"], ["4/23", "Good Friday"],
    ["4/25", "Easter"], ["6/13", "Pentecost"], ["6/14", "Summer"], ["6/20", "Easter"], ["11/28", "Advent"], ["12/12", "Rose Sundays"]])
    assert.ok(late.some(([on, worn]) => on === day && worn === look), day + " " + look);
  assert.equal(late.length, 28);
  // When January 6 is a Sunday, the next feast waits a week.
  assert.equal(lookFor(new Date(2036, 0, 13)), "Epiphany");
});

test("no day in thirty years goes without clothes in its own color", () => {
  const worn = new Set();
  for (const now = new Date(2026, 0, 1); now.getFullYear() < 2056; now.setDate(now.getDate() + 1)) {
    const { name, colour } = observance(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const look = lookFor(now);
    assert.equal(looks[look]?.colour, colour, now.toDateString() + " " + name);
    worn.add(look);
  }
  assert.deepEqual([...worn].sort(), [...names].sort(), "every outfit has its day");
});

test("Lent and Good Friday are plainer, and summer is lighter", () => {
  for (const person of choir) {
    const skin = defaultInks.skin[person.skin];
    const count = (look, color, from = 30) => dressed(person, look).slice(from, 46).flat().filter((one) => one === color).length;
    for (const look of ["Lent", "Good Friday"]) {
      assert.equal(count(look, defaultInks.clasp, 32), 0, look + " puts the gold away");
      assert.equal(count(look, defaultInks.pleat, 34), 0, look + " has no pleats");
    }
    const white = (look) => dressed(person, look).slice(34, 46).flatMap((row) => row.slice(12, 35)).filter((one) => one === defaultInks.fabric).length;
    assert.equal(white("Good Friday"), 0);
    for (const look of names) if (!["Good Friday", "Lent"].includes(look)) assert.ok(white("Summer") <= white(look), look);
    assert.ok(count("Summer", skin, 36) > count("Ordinary days", skin, 36) + 20, person.name + " has bare arms");
  }
});

test("swinging moves the feet by whole pixels, and otherwise only the candle's flame", () => {
  const flame = (x, y, look) => look === "Candlemas" && x >= 39 && y >= 30 && y <= 32;
  each((person, look) => {
    const still = dressed(person, look);
    const frames = swings.map((_, frame) => dressed(person, look, { frame }));
    assert.deepEqual(frames[0], still, person.name + " should start at rest");
    if (look === "Christmas") assert.ok(new Set(frames.map(feet)).size >= 4, person.name);
    const count = (rows) => rows.slice(47).flat().filter(Boolean).length;
    for (const art of frames) {
      const moved = art.slice(0, 47).flatMap((row, y) => row.flatMap((color, x) => color === still[y][x] || flame(x, y, look) ? [] : [[x, y]]));
      assert.deepEqual(moved, [], person.name + " " + look);
      assert.ok(art.every((row) => row.length === 48), person.name + " kicked off the page");
      assert.equal(count(art), count(still), person.name + " lost part of a foot");
    }
  });
});

test("everyone who sings here comes first, with the face and hat of their live portrait", () => {
  // Skin, hair, style, glasses, beard, moustache and hat, as the live page writes them.
  const worn = ({ name, skin, hair, style, glasses, beard, moustache, hood }) =>
    [name, [skin, hair, style, +!!glasses, +!!beard, +!!moustache].join(""), hood].join(" ");
  assert.deepEqual(here.map(worn), [
    "Agnes 400100 claude", "June 111000 codex", "Kit 220100 claude", "Timber 411001 claude",
    "Gable 101000 claude", "Fagan 450000 claude", "Heather 232101 antigravity",
  ]);
  assert.deepEqual(choir, [...here, ...invented]);
  assert.equal(new Set(choir.map((p) => p.name)).size, 16);
  assert.deepEqual(new Set(invented.map((p) => p.hood)), new Set(hoods));
});

test("the two pairs of clogs differ in shape and lightness, not only color, large and small", () => {
  const light = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][n], 0);
  for (const small of [false, true]) {
    const shoes = (name) => dressed({ ...choir.find((p) => p.name === name), skin: 0 }, "Christmas", { portrait: small }).slice(small ? 42 : 51, small ? 48 : 57).map((row) => row.slice(11, 22));
    const [loud, soft] = ["Fagan", "Timber"].map(shoes);
    // The last row of the shoe is below the robe at both sizes.
    const wide = (rows) => rows[4].filter((color) => color && color !== defaultInks.ink).length;
    assert.ok(wide(loud) > wide(soft), "Fagan's are a bit too big");
    // In shades of grey, the dark band and the grain line fall on different rows.
    const dark = (rows) => rows.flatMap((row, y) => row.filter((color) => color && color !== defaultInks.ink && light(color) < 110).length >= 5 ? [y] : []);
    assert.equal(dark(loud).length, 2, "a wide band");
    assert.equal(dark(soft).length, 1, "a single line");
    assert.ok(!dark(loud).includes(dark(soft)[0]));
  }
});

const busy = ["working", "waiting", "done"];
const atWork = (check) => busy.forEach((pose) => each((person, look) => check(person, look, pose)));

const onBook = (x, y) => y >= 34 && y <= 42 && ((x >= 14 && x <= 22) || (x >= 24 && x <= 32));

/** What the live portrait draws at each spot: clothes, the open book, or the singer. */
function parts(person, pose) {
  const robe = { robe: "#000001", fabric: "#000002", pleat: "#000003", clasp: "#000004", shade: "#000005", iris: "#000006" };
  const live = portrait({ ...person, pose }), marked = portrait({ ...person, pose }, robe);
  const book = (x, y) => pose === "working" && onBook(x, y);
  return live.map((row, y) => row.map((color, x) => {
    const mark = marked[y][x];
    // Hoods share the shoes' shade, and glasses share the collar's gold.
    const cloth = y > 25 && Object.values(robe).includes(mark) &&
      (mark !== robe.shade || y > 40 || onBook(x, y)) && (mark !== robe.clasp || y > 31);
    if (!color) return null;
    if (cloth && mark !== robe.iris && book(x, y)) return { color, what: "book" };
    return { color, what: cloth ? "clothes" : "singer" };
  }));
}

test("a singer can rest, work, wait or be done, and rests unless told otherwise", () => {
  assert.deepEqual(Object.keys(poses), ["idle", ...busy]);
  each((person, look) => {
    assert.deepEqual(dressed({ ...person, pose: "done" }, look), dressed(person, look, { pose: "idle" }), person.name + " " + look);
    const all = Object.keys(poses).map((pose) => dressed(person, look, { portrait: true, pose }).flat().join());
    assert.equal(new Set(all).size, 4, person.name + " " + look);
  });
});

test("clothes never cover a face, a hood, a hand, an open book or a question mark", () => {
  atWork((person, look, pose) => {
    const live = parts(person, pose);
    for (const small of [true, false]) {
      const art = dressed(person, look, { portrait: small, pose });
      assert.equal(art.length, small ? 48 : 58);
      assert.ok(art.every((row) => row.length === 48));
      live.forEach((row, y) => row.forEach((part, x) => {
        if (part && part.what !== "clothes") assert.equal(art[y][x], part.color, `${person.name} ${look} ${pose} ${x},${y} ${part.what}`);
      }));
    }
  });
});

test("no scrap of the everyday robe shows under an outfit, whatever the singer is doing", () => {
  atWork((person, look, pose) => {
    const live = parts(person, pose), art = dressed(person, look, { pose });
    live.forEach((row, y) => row.forEach((part, x) => {
      if (part?.what === "clothes" && !(pose === "working" && onBook(x, y))) assert.ok(art[y][x] !== defaultInks.robe && art[y][x] !== defaultInks.iris, `${person.name} ${look} ${pose} ${x},${y}`);
      // Only the candle reaches outside the singer.
      if (!part && y < 39 && art[y][x]) assert.ok(look === "Candlemas" && x > 38, `${person.name} ${look} ${pose} ${x},${y}`);
    }));
  });
});

test("the holly, the bow and the palm cross show in every pose, and so does a whole candle", () => {
  atWork((person, look, pose) => {
    const art = dressed(person, look, { portrait: true, pose }), body = art.slice(30, 40).flat();
    const count = (color) => body.filter((one) => one === color).length;
    if (look === "Christmas") {
      assert.ok(count("#d8324a") >= 3, person.name + " berries " + pose);
      assert.ok(count("#2f7a4f") >= 10, person.name + " leaves " + pose);
    }
    if (look === "Holy Week") assert.ok(count("#7d8b2f") >= 5, person.name + " palm " + pose);
    if (look === "Rose Sundays") assert.ok(art.slice(31, 37).every((row) => row.slice(20, 27).includes(COLOURS.rose)) || pose === "working", pose);
    if (look === "Candlemas") {
      const plain = dressed(person, "Christmas Eve", { portrait: true, pose });
      const extra = (color) => art.flatMap((row, y) => row.filter((one, x) => one === color && plain[y][x] !== color)).length;
      assert.ok(extra(defaultInks.fabric) >= 6 && extra(defaultInks.honey) >= 3 && extra(defaultInks.lemon) >= 1, person.name + " candle " + pose);
      const wax = art.flatMap((row, y) => row.flatMap((one, x) => one === defaultInks.fabric && x > 38 && plain[y][x] !== one ? [x] : []));
      assert.ok(Math.min(...wax) <= 44, person.name + " holds the candle close while " + pose);
    }
  });
});

test("a favourite shows in full on the bench in every pose, and still tells singers apart under an open book", () => {
  atWork((person, look, pose) =>
    assert.equal(feet(dressed(person, look, { pose })), feet(dressed(person, look)), person.name + " " + look + " " + pose));
  for (const pose of busy) {
    const shoes = new Set(choir.map((p) => dressed({ ...p, skin: 0 }, "Christmas", { portrait: true, pose }).slice(43).flat().join()));
    assert.equal(shoes.size, choir.length, pose);
  }
});

test("swinging feet never move the hands, the book or the question mark", () => {
  atWork((person, look, pose) => {
    const still = dressed(person, look, { pose });
    for (let frame = 1; frame < swings.length; frame++) {
      const art = dressed(person, look, { pose, frame });
      for (let y = 0; y < 47; y++) for (let x = 0; x < 48; x++)
        if (art[y][x] !== still[y][x]) assert.ok(look === "Candlemas" && x > 41, `${person.name} ${look} ${pose} ${x},${y}`);
    }
  });
});
