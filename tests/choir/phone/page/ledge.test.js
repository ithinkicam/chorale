import assert from "node:assert/strict";
import { test } from "node:test";
import { book, resting, scenes } from "../../../../mobile/attention/ledge.js";
import { drawNook, nookSize } from "../../../../mobile/attention/nook-art.js";
import { faceId, faceSvg } from "../../../../shared/choir/faces.js";
import { portrait } from "../../../../shared/choir/portraits.js";

test("Any singer can read on the ledge, with only their eyes and lean changing", () => {
  for (const hood of ["codex", "claude", "antigravity", "opencode"])
    for (let i = 0; i < 48; i++) {
      const rows = portrait({ hood, skin: i % 6, hair: (i + (i >> 3)) % 6, style: i % 4, glasses: i % 2 === 1, beard: i % 3 === 1, moustache: i % 5 === 1 });
      const steps = scenes(rows);
      assert.ok(steps, hood + i);
      assert.ok(steps.every(({ rows }) => rows.length === 42 && rows.every((row) => row.length === 50)));
      const reading = steps[0].rows;
      reading.slice(0, 30).forEach((row, y) => row.slice(0, 48).forEach((color, x) => {
        if (color !== rows[y][x]) assert.ok(y >= 20 && y <= 23 && [16, 17, 28, 29].includes(x), `${hood}${i} at ${x}, ${y}`);
      }));
      const colours = (rows) => rows.slice(0, 28).flat().filter(Boolean).length;
      assert.equal(colours(steps[3].rows), colours(reading), "leaning loses nothing");
    }
});

test("The moment is short, begins and ends at the book, and looks up once", () => {
  const steps = scenes(portrait({}));
  assert.ok(steps.reduce((sum, { hold }) => sum + hold, 0) <= 3000);
  assert.deepEqual(steps.at(-1).rows, steps[0].rows);
  assert.notDeepEqual(steps[3].rows, steps[0].rows);
});

test("The nook keeps inside its picture, puts the book in front, and hangs only feet over the ledge", () => {
  const { wide, tall, feet } = nookSize, painted = Array.from({ length: tall }, () => Array(wide).fill(null));
  const [step] = scenes(portrait({ hood: "claude" }));
  drawNook((x, y, w, h, color) => {
    assert.match(color, /^#[0-9a-f]{6}$/, "every part has a colour");
    assert.ok(x >= 0 && y >= 0 && x + w <= wide && y + h <= tall, [x, y, w, h].join());
    for (let j = y; j < y + h; j++) painted[j].fill(color, x, x + w);
  }, step);
  // Below the skirt, a straight stocking has no gaps from side to side.
  for (const y of [79, 80, 81]) assert.ok(painted[y].slice(35, 44).every(Boolean), "a hole in the stocking");
  let marker;
  book((x, y, w, h, color) => (marker = color === "#ff6484" ? [x, y, h] : marker), step.skin);
  const [x, y, h] = marker;
  for (let j = y; j < y + h; j++) assert.equal(painted[31 + j][22 + x], "#ff6484", "nothing hides the bookmark");
  for (const row of painted.slice(tall - feet + 1)) row.forEach((color, x) => color && assert.ok(x >= 33 && x < 62, "only feet: " + x));
});

test("A face it doesn't know isn't drawn", () => {
  for (const person of [{ expression: "deadpan" }, { pose: "done" }, { hood: "none" }]) assert.equal(scenes(portrait(person)), null);
});

test("Only a singer's own address leads to their resting picture", () => {
  const face = { skin: 1, hair: 2, style: 0, glasses: true, beard: false, moustache: false };
  for (const pose of ["idle", "working", "waiting", "done"]) {
    const rest = resting(`api/faces/${faceId(face, "claude", pose, "#603995")}.svg`);
    assert.equal(rest, `api/faces/${faceId(face, "claude", "idle", "#603995")}.svg`);
    assert.ok(faceSvg(rest.slice(10, -4)));
  }
  for (const other of [null, undefined, "api/faces/wren.svg", "https://example.com/api/faces/120000-claude-done-603995.svg", "api/faces/120000-claude-done-603995.svg?x"]) assert.equal(resting(other), null);
});
