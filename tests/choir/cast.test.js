import test from "node:test";
import assert from "node:assert/strict";
import { cast, director } from "../../shared/choir/cast.js";

test("cast is twelve unique, reproducible singers", () => {
  const a = cast(0),
    b = cast(0);
  assert.equal(a.length, 12);
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map((x) => x.id)).size, 12);
  assert.equal(
    new Set(a.map((x) => `${x.skin}/${x.hair}/${x.style}/${x.glasses}`)).size,
    12,
  );
  assert.ok(a.every((x) => x.pose === "idle" && x.name && x.hood && x.outfit));
});

test("seed changes traits and director has rendering fields", () => {
  assert.notDeepEqual(cast(0), cast(1));
  assert.deepEqual(director().pose, "idle");
  assert.equal(director().name, "Cami");
});

test("The reference cast keeps its names and singers keep choir uniforms", () => {
  assert.equal(
    cast()
      .map((p) => p.name)
      .join(" "),
    "Agnes June Kit Pip Sol Theo Iris Nell Mina Bea Leon Max",
  );
  for (let seed = 0; seed < 256; seed++) {
    const people = cast(seed);
    assert.equal(new Set(people.map((p) => p.name)).size, 12);
    assert.equal(
      new Set(people.map((p) => [p.skin, p.hair, p.style, p.glasses].join()))
        .size,
      12,
    );
    assert.ok(people.every((p) => p.outfit === "choir" && p.hood !== "none"));
    assert.equal(new Set(people.map((p) => p.hood)).size, 4);
  }
  assert.equal(director().outfit, "hoodie");
  assert.equal(director().glasses, false);
  assert.equal(director("robes").outfit, "robes");
});
