import test from "node:test";
import assert from "node:assert/strict";
import { portrait } from "../../../shared/choir/portraits.js";
import { keepsakes, wearing } from "../../../playroom/drawn/keepsakes.js";
import { people, situations, who } from "../../../preview/familiar/marlow.js";

const different = (a, b) =>
  a.flatMap((row, y) => row.flatMap((color, x) => (color === b[y][x] ? [] : [[x, y]])));

test("each keepsake can be told apart, and none covers the face", () => {
  const plain = portrait(people.moved);
  assert.equal(different(wearing(people.moved, "Nothing"), plain).length, 0);
  const seen = new Set();
  for (const keepsake of keepsakes.slice(1)) {
    const art = wearing(people.moved, keepsake), changed = different(art, plain);
    assert.ok(changed.length >= 18, keepsake + " is too small to notice");
    assert.ok(changed.every(([x, y]) => x < 10 || x > 36 || y < 11 || y > 30), keepsake);
    assert.ok(art.every((row) => row.length === 48) && art.length === 48);
    seen.add(JSON.stringify(art));
  }
  assert.equal(seen.size, keepsakes.length - 1);
});

test("every question has one reply of each kind, in an order that gives nothing away", () => {
  const orders = situations.map(({ replies }) => replies.map(([key]) => key));
  for (const order of orders) assert.deepEqual([...order].sort(), Object.keys(who).sort());
  for (let place = 0; place < 3; place++)
    assert.ok(new Set(orders.map((order) => order[place])).size > 1);
});
