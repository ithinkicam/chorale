import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { plainer } from "../../../shared/conversation/plainer.js";
import { pieces, spokenParts } from "../../../shared/conversation/aloud.js";

const marked = new Function("module", "const exports = module.exports;\n" + readFileSync(new URL("../../../vendor/marked/marked.umd.js", import.meta.url), "utf8") + "\nreturn module.exports;")({ exports: {} });
const said = (text) => spokenParts(marked.lexer(plainer(text, true)));

test("Reading aloud says the words of a reply without its marks", () => {
  assert.deepEqual(said("## The pantry\n\nIt is **sorted** by _shelf_.\n\n1. Top\n2. Middle\n   - Cinnamon\n\n- [x] Swept\n- [ ] Mopped\n\n> Lovely"), [
    "The pantry.", "It is sorted by shelf.", "1. Top", "2. Middle", "Cinnamon", "Done: Swept", "To do: Mopped", "Quote: Lovely",
  ]);
  assert.deepEqual(said("Salt &amp; pepper, 5 &lt; 6, it&#x27;s &#39;so&#39;"), ["Salt & pepper, 5 < 6, it's 'so'"]);
});

test("Reading aloud names code, tables, diagrams, drawings and pictures instead of reading them", () => {
  assert.deepEqual(said("Run this:\n\n```js\nconst secret = 1;\nlet b;\n```\n\nDone."), ["Run this:", "Code, 2 lines, not read.", "Done."]);
  assert.deepEqual(said("| Shelf | Jars |\n|---|---|\n| Top | 4 |\n| Low | 2 |"), ["Table, 2 rows, not read. Its columns are Shelf, Jars."]);
  assert.deepEqual(said("```mermaid\nflowchart TD\nA-->B\n```"), ["Diagram, not read."]);
  assert.deepEqual(said("```\n┌──┐\n│hi│\n└──┘\n```"), ["Drawing, not read."]);
  assert.deepEqual(said("![A full shelf](https://a.test/x.png) and ![](/tmp/x.png)"), ["Image: A full shelf and Image"]);
});

test("Reading aloud says a link's words, the site of a bare address, and a file's own name", () => {
  assert.deepEqual(said("See [the list](https://a.test/long/path?x=1) or https://www.example.test/a/b?c=d."), ["See the list or link to example.test."]);
  assert.deepEqual(said("I changed `scripts/phone/queue.js` and ~/Dev/pantry/list.md, and/or `npm test`."), ["I changed queue.js and list.md, and/or npm test."]);
  assert.deepEqual(said("[scripts/phone/queue.js](/Users/x/scripts/phone/queue.js:12)"), ["queue.js"]);
});

test("Reading aloud skips decorative emoji and says the ones that mean something", () => {
  assert.deepEqual(said("🎉 Sorted! :tada: 👩‍🍳"), ["Sorted!"]);
  assert.deepEqual(said("✅ Salt\n\n❌ Pepper\n\n⚠️ Hot"), ["Yes: Salt", "No: Pepper", "Warning: Hot"]);
  assert.deepEqual(said("👍"), ["👍"], "a reply that is only an emoji still says something");
});

test("Reading aloud leaves out footnote marks, tags and codes", () => {
  assert.deepEqual(said("Six.[^a] Bring a <b>coat</b>.\n\n[^a]: Or later."), ["Six. Bring a coat.", "Note 1: Or later."]);
  assert.deepEqual(said("<details><summary>More</summary>\nInside.\n</details>"), ["More Inside."]);
  assert.deepEqual(said("Salt &mdash; and pepper&hellip; it&rsquo;s fine 2&times;3"), ["Salt — and pepper… it’s fine 2×3"]);
  assert.deepEqual(said("Ask wren@example.test or <mailto:rowan@example.test>."), ["Ask wren@example.test or rowan@example.test."]);
  assert.deepEqual(said("Read https://www.example.test/@wren/a-long-story, <https://a.test/@x> or mailto:sage@example.test now."), ["Read link to example.test, link to a.test or sage@example.test now."]);
});

test("Long replies are read in short pieces and no word is lost", () => {
  const long = Array.from({ length: 60 }, (_, i) => `Jar ${i} costs $3.50, says Dr. Moss${i % 9 ? "," : "."}`).join(" ") + " " + "x".repeat(500);
  const parts = pieces(long);
  assert.ok(parts.length > 5 && parts.every((p) => p && p.length <= 220));
  assert.equal(parts.join("").replace(/\s/g, ""), long.replace(/\s/g, ""));
  assert.deepEqual(pieces("One. Two."), ["One. Two."]);
});
