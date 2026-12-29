import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { portrait } from "../../../../shared/choir/portraits.js";
import { figure, usual, poses, things, clothes, words } from "../../../../playroom/drawn/figure.js";

const every = (check) => {
  for (const outfit of Object.keys(clothes)) for (const pose of Object.keys(poses)) for (const thing of Object.keys(things))
    check({ outfit, pose, thing }, [outfit, pose, thing].join(", "));
};
const live = (outfit) => portrait({ hood: "none", outfit: clothes[outfit] });
const bare = (outfit) => portrait({ hood: "none", outfit: clothes[outfit], hands: false });

test("Cami's live portrait hasn't changed by a pixel", () => {
  const print = (outfit) => createHash("sha256").update(JSON.stringify(live(outfit))).digest("hex").slice(0, 16);
  assert.deepEqual(Object.keys(clothes).map(print), ["fa53578352018ea7","7906b9fb3a5c52ea"]);
});

test("The usual choice is her live portrait exactly, and it is still", () => {
  for (const outfit of Object.keys(clothes)) assert.deepEqual(figure({ ...usual, outfit }), live(outfit), outfit);
  assert.equal(usual.moving, false);
});

test("No pose or belonging touches her face, and her hair and clothes keep their colors", () => {
  every((choice, name) => {
    const art = figure(choice), was = bare(choice.outfit);
    assert.ok(art.length === 48 && art.every((row) => row.length === 48), name);
    for (let y = 0; y < 30; y++) for (let x = 13; x < 34; x++) assert.equal(art[y][x], was[y][x], `${name} ${x},${y}`);
    for (let y = 0; y < 19; y++) for (let x = 0; x < 38; x++) assert.equal(art[y][x], was[y][x], `${name} ${x},${y}`);
    for (let y = 44; y < 48; y++) for (let x = 13; x < 32; x++) assert.equal(art[y][x], was[y][x], `${name} ${x},${y}`);
  });
});

test("Every choice looks different, and nothing is cut off at the edge", () => {
  const seen = new Map();
  every((choice, name) => {
    const drawn = JSON.stringify(figure(choice));
    assert.ok(!seen.has(drawn), name + " looks like " + seen.get(drawn));
    seen.set(drawn, name);
    const wide = figure(choice, 0, 4);
    wide.forEach((row, y) => row.forEach((color, x) => {
      if (y < 4 || y >= 52 || x < 4 || x >= 52) assert.ok(!color, `${name} leaves the picture at ${x - 4},${y - 4}`);
    }));
  });
});

test("Both hands are always there, and an empty hand is really empty", () => {
  every((choice, name) => {
    const extra = figure(choice).flatMap((row, y) => row.filter((color, x) => color !== bare(choice.outfit)[y][x]));
    const skin = extra.filter((color) => color === "#ffc3a6").length;
    assert.ok(skin >= 20, name + " " + skin);
    if (choice.thing === "Nothing") assert.deepEqual([...new Set(extra)].filter((color) => color !== "#ffc3a6" && color !== "#16132d"), [], name);
  });
});

test("Whatever she holds is in her hand, not beside it", () => {
  every((choice, name) => {
    if (choice.thing === "Nothing") return;
    const art = figure(choice), empty = figure({ ...choice, thing: "Nothing" });
    const skin = (x, y) => art[y]?.[x] === "#ffc3a6" && y > 29;
    const touching = art.some((row, y) => row.some((color, x) => color && color !== "#16132d" && color !== "#ffc3a6" && color !== empty[y][x] &&
      (skin(x - 1, y) || skin(x + 1, y) || skin(x, y - 1) || skin(x, y + 1))));
    assert.ok(touching, name);
  });
});

test("In both hands the baton slants, and the mug shows its handle", () => {
  for (const outfit of Object.keys(clothes)) {
    const drawn = (thing) => {
      const art = figure({ outfit, pose: "Both hands in front", thing }), empty = figure({ outfit, pose: "Both hands in front", thing: "Nothing" });
      return art.flatMap((row, y) => row.flatMap((color, x) => (color === empty[y][x] ? [] : [{ x, y, color }])));
    };
    const wood = drawn("A baton").filter(({ color }) => color === "#fff6fa");
    const height = (all) => Math.max(...all.map(({ y }) => y)) - Math.min(...all.map(({ y }) => y));
    assert.ok(height(wood) >= 5, "the baton lies flat: " + height(wood));
    const mint = drawn("A mug").filter(({ color }) => color === "#4cc8c0");
    const right = Math.max(...mint.map(({ x }) => x));
    assert.ok(mint.filter(({ x }) => x === right).length >= 3, "the handle is hidden");
    const rows = new Map(mint.map(({ x, y }) => [y, mint.filter((one) => one.y === y).map((one) => one.x)]));
    assert.ok([...rows.values()].some((xs) => Math.max(...xs) - Math.min(...xs) + 1 > new Set(xs).size), "the handle has no hole");
  }
});

test("A waving hand stands out from her hair", () => {
  for (const outfit of Object.keys(clothes)) for (const frame of [0, 1]) {
    const was = bare(outfit), art = figure({ outfit, pose: "Waving", thing: "Nothing" }, frame), hair = ["#fff3ef", "#c9acd1", "#cfbcdf"];
    for (let y = 24; y < 32; y++) for (let x = 0; x < 11; x++) if (art[y][x] === "#ffc3a6" && art[y][x] !== was[y][x])
      for (const near of [art[y][x - 1], art[y][x + 1], art[y - 1][x]]) assert.ok(!hair.includes(near), `${outfit} ${x},${y}`);
  }
});

test("Moving is a pixel at most, and ends where it began", () => {
  every((choice, name) => {
    const still = figure(choice), moved = figure(choice, 1);
    assert.notDeepEqual(moved, still, name);
    assert.deepEqual(figure(choice, 2), still, name);
    const near = (y, x, color) => [-1, 0, 1].some((j) => [-1, 0, 1].some((i) => still[y + j]?.[x + i] === color));
    moved.forEach((row, y) => row.forEach((color, x) => {
      if (color && color !== still[y][x] && color !== bare(choice.outfit)[y][x]) assert.ok(near(y, x, color), `${name} ${x},${y}`);
    }));
  });
});

test("Choices are named for what she does or holds, with a source for each", () => {
  const all = { ...poses, ...things };
  for (const [name, { from }] of Object.entries(all)) assert.ok(from.length > 10, name);
  assert.doesNotMatch(Object.keys(all).join(" ") + Object.values(all).map((one) => one.from).join(" "),
    /happy|sad|tired|calm|proud|cross|angry|sleepy|busy|excited|mood|feel|worried|cheer/i);
  assert.equal(words({ pose: "Hands down", thing: "Nothing" }), "Hands down, holding nothing");
  assert.equal(words({ pose: "Waving", thing: "A mug" }), "Waving, holding a mug");
});
