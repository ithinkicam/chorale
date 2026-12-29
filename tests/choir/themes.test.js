import test from "node:test";
import assert from "node:assert/strict";
import { themes, dyes } from "../../shared/choir/themes.js";
import { cast, director } from "../../shared/choir/cast.js";
import { portrait } from "../../shared/choir/portraits.js";

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/../g)
    .map((pair) => parseInt(pair, 16) / 255);
  return channels.reduce(
    (sum, c, i) =>
      sum +
      [0.2126, 0.7152, 0.0722][i] *
        (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
    0,
  );
}

test("Every palette keeps primary text at seven to one", () => {
  for (const colors of Object.values(themes)) {
    assert.deepEqual(
      Object.keys(colors).sort(),
      Object.keys(themes.Midnight).sort(),
    );
    for (const [foreground, background] of [
      ["text", "background"],
      ["text", "panel"],
      ["text", "selected"],
      ["action", "onAction"],
    ]) {
      assert.ok(
        (luminance(colors[foreground]) + 0.05) /
          (luminance(colors[background]) + 0.05) >=
          7,
      );
    }
  }
});
test("Changing choir dyes leaves both director outfits unchanged", () => {
  for (const outfit of ["hoodie", "robes"]) {
    const cami = director(outfit);
    for (const robe of Object.values(dyes))
      assert.deepEqual(portrait(cami, { robe }), portrait(cami));
  }
});
test("All twelve portraits are distinct across repeated rerolls", () => {
  for (let seed = 0; seed < 24; seed++) {
    const images = cast(seed).map((p) => JSON.stringify(portrait(p)));
    assert.equal(new Set(images).size, 12);
  }
});
