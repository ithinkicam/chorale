import { test } from "node:test";
import { strict as assert } from "node:assert";
import { director } from "../../shared/choir/cast.js";
import { camiPicture, camiPictures, defaultInks, portrait } from "../../shared/choir/portraits.js";
test("portraits are deterministic 48 by 48 grids for each hood and pose", () => {
  for (const hood of ["codex", "claude", "antigravity", "opencode", "lyra", "none"])
    for (const pose of ["idle", "working", "waiting", "done"]) {
      const p = { hood, pose, skin: 3, hair: 4, glasses: true };
      const art = portrait(p);
      assert.equal(art.length, 48);
      assert.ok(
        art.every(
          (row) =>
            row.length === 48 &&
            row.every((c) => c === null || /^#[0-9a-f]{6}$/i.test(c)),
        ),
      );
      assert.deepEqual(art, portrait(p));
    }
});
test("ink overrides affect artwork", () =>
  assert.notDeepEqual(
    portrait({}),
    portrait({}, { ...defaultInks, blue: "#000000" }),
  ));

const { edge, clasp } = defaultInks;
const names = Object.keys(camiPictures);
const extra = names.filter((name) => name !== "usual");

test("Cami's usual picture is her live portrait, to the pixel", () => {
  assert.deepEqual(camiPicture("usual"), portrait(director()));
  for (const name of [undefined, null, "", "toString", "somebody else"])
    assert.deepEqual(camiPicture(name), camiPicture("usual"));
});

test("Each of Cami's pictures is its own, square, and drawn the same every time", () => {
  assert.equal(names.length, 4);
  assert.equal(new Set(names.map((name) => JSON.stringify(camiPicture(name)))).size, 4);
  for (const name of names) {
    const rows = camiPicture(name);
    assert.deepEqual(camiPicture(name), rows);
    assert.ok(rows.every((row) => row.length === rows.length));
  }
});

// The bottle stands in front of the ends of her hair.
test("Cami's new pictures have her own hair and earrings, inside a dark line", () => {
  const her = portrait({ ...director(), hands: false });
  for (const [name, x, y] of [["plain", 3, 3], ["espresso", 5, 3], ["bottle", 2, 16]]) {
    const rows = camiPicture(name);
    for (let j = 0; j < 16; j++)
      her[j].slice(0, 30).forEach((ink, i) => ink && assert.equal(rows[y + j][x + i], ink, name));
    assert.ok(rows.flat().filter((ink) => ink === clasp).length >= 8);
    rows.forEach((row, j) => row.forEach((ink, i) => {
      if (!ink || ink === edge) return;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const beyond = rows[j + b]?.[i + a];
        if (beyond === null) assert.fail(name + " has a gap in its line at " + i + ", " + j);
      }
    }));
  }
});

test("Each of Cami's pictures has a plain name of its own", () => {
  const spoken = Object.values(camiPictures);
  assert.equal(new Set(spoken).size, 4);
  for (const words of spoken) assert.match(words, /^[A-Z][a-z ]+$/);
  assert.deepEqual(extra, ["plain", "espresso", "bottle"]);
});
