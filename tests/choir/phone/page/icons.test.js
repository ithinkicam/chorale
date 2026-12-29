import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { iconPng } from "../../../../scripts/phone/icons.js";

test("Icons scale pixel art evenly onto the background", () => {
  const rows = Array.from({ length: 48 }, () => Array(48).fill(null));
  rows[0][0] = "#ff0000";
  const png = iconPng(rows, 180, "#100e24");
  assert.equal(png.readUInt32BE(16), 180);
  assert.equal(png.readUInt32BE(20), 180);
  const raw = inflateSync(png.subarray(41, png.length - 16));
  const at = (x, y) => [
    ...raw.subarray(y * 541 + 1 + x * 3, y * 541 + 4 + x * 3),
  ];
  assert.deepEqual(at(0, 0), [16, 14, 36]);
  assert.deepEqual(at(18, 18), [255, 0, 0]);
  assert.deepEqual(at(20, 20), [255, 0, 0]);
  assert.deepEqual(at(21, 21), [16, 14, 36]);
});

test("Both shortcut entry paths resolve icons and the manifest inside Chorale", () => {
  const html = readFileSync(new URL("../../../../mobile/page.html", import.meta.url), "utf8");
  for (const entry of ["/chorale", "/chorale/?view=live"]) {
    const base = new URL(entry, "https://example.test");
    for (const [rel, file] of [
      ["manifest", "manifest.webmanifest"],
      ["apple-touch-icon", "icon-180.png"],
      ["icon", "icon-48.png"],
    ]) {
      const tag = html.split("\n").find(line => line.includes(`rel="${rel}"`));
      const href = tag.match(/href="([^"]+)"/)[1];
      assert.equal(new URL(href, base).pathname, "/chorale/" + file);
    }
  }
});
