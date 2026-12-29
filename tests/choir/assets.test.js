import { test } from "node:test";
import { strict as assert } from "node:assert";
import { portraitSvg } from "../../scripts/choir-assets.js";

test("merges horizontal runs and groups paths by colour", () => {
  const rows = Array.from({ length: 48 }, () => Array(48).fill(null));
  rows[0][0] = rows[0][1] = rows[2][4] = "#abcdef";
  const svg = portraitSvg(rows);
  assert.match(svg, /M0 0h2v1h-2zM4 2h1v1h-1z/);
  assert.equal((svg.match(/<path /g) || []).length, 1);
});
