import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksOf, inCell, shares } from "../../shared/conversation/blocks.js";

const kinds = (text) => blocksOf(text).map((part) => part.kind);

test("A table in a reply is read with its cells, and the words around it stay as written", () => {
  assert.deepEqual(blocksOf("Before\n\n| Dish | Serves |\n|:---|---:|\n| [Soup](https://example.test/a) | 4 |\n| `a|b` \\| c | |\n| Short |\n\nAfter"), [
    { kind: "text", text: "Before\n" },
    {
      kind: "table",
      head: ["Dish", "Serves"],
      rows: [["[Soup](https://example.test/a)", "4"], ["`a|b` | c", ""], ["Short", ""]],
    },
    { kind: "text", text: "\nAfter" },
  ]);
  assert.equal(blocksOf("Dish | Serves\n--- | ---\nSoup | 4")[0].rows[0][1], "4");
});

test("Bars that don't make a table stay as written", () => {
  for (const text of ["a | b", "a | b\nc | d", "| a | b |\n|---|", "Title\n---", "```sh\n| a |\n|---|\n```", "a | b\n--- | ---x"])
    assert.deepEqual(blocksOf(text), [{ kind: "text", text }]);
});

test("Words past the last heading stay in the last cell", () => {
  const { rows } = blocksOf("| A | B |\n|---|---|\n| a | b | c | d |\nThen pick x | y | z today\n| `a\\|b` | c |\n| 1 | 2 | | |\n| 1 | 2 \\| |")[0];
  assert.deepEqual(rows, [["a", "b | c | d"], ["Then pick x", "y | z today"], ["`a|b`", "c"], ["1", "2"], ["1", "2 |"]]);
});

test("A cell that looks like a heading, list or rule keeps its characters", () => {
  for (const [cell, written] of [
    ["# of servings", "\\# of servings"], ["### 4", "\\### 4"], ["- none", "\\- none"], ["+ 2", "\\+ 2"], ["* x", "\\* x"],
    ["> 5", "\\> 5"], [">5", "\\>5"], ["1. Soup", "1\\. Soup"], ["2) Pie", "2\\) Pie"], ["---", "\\---"],
    ["**Bold**", "**Bold**"], ["-5", "-5"], ["1.5", "1.5"], ["#tag", "#tag"], ["[a](https://b.test)", "[a](https://b.test)"],
  ])
    assert.equal(inCell(cell), written);
});

test("A command or message in a plain block isn't a drawing, and a fence in a list hides its table", () => {
  for (const text of ["```\nnpm run build -- --watch\n```", "```text\nDear all,\n\nSupper is at six.\n```", "```\n---\nname: x\n---\n```"])
    assert.deepEqual(blocksOf(text), [{ kind: "text", text }]);
  const list = "- ```md\n  | a |\n  |---|\n  ```\n";
  assert.deepEqual(kinds(list + "\n| a |\n|---|\n| 1 |"), ["text", "table"]);
  assert.deepEqual(kinds("```\nsrc\n├── a\n└── b\n```"), ["drawing"]);
  assert.deepEqual(kinds("```text\n+-------+     +-----+\n| Phone | --> | Mac |\n+-------+     +-----+\n```"), ["drawing"]);
  assert.deepEqual(blocksOf("```\n |\n      ```\n |\n```"), [{ kind: "drawing", text: " |\n      ```\n |" }]);
});

test("Only a finished block of plain characters is taken for a drawing", () => {
  assert.deepEqual(blocksOf("```text\n  head\n   |\n```"), [{ kind: "drawing", text: "  head\n   |" }]);
  assert.deepEqual(kinds("A\n~~~\n| a |\n|---|\n~~~\nB"), ["text", "drawing", "text"]);
  assert.deepEqual(kinds("````\n```\n |\n````"), ["drawing"]);
  assert.deepEqual(kinds("```js\nx\n```"), ["text"]);
  assert.deepEqual(kinds("```text\nnot finished"), ["text"]);
  assert.deepEqual(blocksOf(""), []);
});

test("A long column gets more room than a short one, and none is squeezed away", () => {
  assert.deepEqual(shares({ head: ["A", "What it gives us"], rows: [["[x](https://example.test/a-long-address)", "y".repeat(90)]] }), [8, 40]);
});

test("A finished Mermaid block is a diagram", () => {
  const source = 'flowchart LR\n A[Phone] -->|asks| B{"Allowed?"}\n B --> C[(Mac<br/>mini)]';
  const text = "```mermaid\n" + source + "\n```";
  assert.deepEqual(blocksOf("Look\n" + text), [{ kind: "text", text: "Look" }, { kind: "diagram", source, text }]);
  assert.deepEqual(kinds("```mermaid\nflowchart LR"), ["text"]);
});
