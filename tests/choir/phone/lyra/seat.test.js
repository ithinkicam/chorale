import { test } from "node:test";
import assert from "node:assert/strict";
import { rehearsal } from "../../../../scripts/phone/lyra/terminal/seat.js";

test("Lyra keeps only chosen exchanges in her rehearsal notebook", async () => {
  const pages = [], prompts = [];
  const book = {read: async () => pages, add: async pair => pages.push(...pair)};
  const reply = async input => { prompts.push(input); return "blue\x1b]52;c;bad\x07"; };
  const ask = rehearsal(book, reply);
  assert.doesNotMatch(await ask("secret"), /\x1b/);
  assert.equal(pages.length, 0);
  await ask("colour?");
  await ask("/keep");
  await ask("/keep");
  assert.equal(pages.length, 2);
  const again = rehearsal(book, reply);
  assert.match(await again("/pages"), /colour/);
  await again("hello");
  assert.match(prompts.at(-1).system, /colour/);
  assert.doesNotMatch(JSON.stringify(prompts.at(-1)), /secret/);
  await again("/shell ls");
  await again("a".repeat(1201));
  assert.equal(prompts.length, 3);
});

import { temporary } from "../../../tidy/temporary.js";
import { lyraHistory } from "../../../../scripts/phone/lyra/history.js";

test("Lyra reopens a saved page and refuses a stale notebook", async () => {
  const folder = temporary("lyra-pages");
  const open = () => rehearsal(lyraHistory(folder), async () => "A lavender star");
  const first = open(), second = open();
  await first("A cover?");
  await second("Another cover?");
  assert.match(await first("/keep"), /Saved this exchange to your notebook: “A cover\?”/);
  assert.match(await second("/keep"), /changed/);
  assert.match(await open()("/pages"), /lavender star/);
  await first("A second verse?");
  await first("/keep");
  assert.equal((await lyraHistory(folder).read()).length, 4);
});

import { roster } from "../../../../shared/choir/roster.js";
import { faceId, faceSvg } from "../../../../shared/choir/faces.js";
import { names } from "../../../../shared/choir/names.js";

test("Lyra has her lavender hood and her own name in rehearsal", () => {
  const [row] = roster([{address:"t7",app:"lyra",status:"working"}]).rows;
  assert.equal(row.name, "Lyra");
  assert.equal(row.hood, "lyra");
  assert.equal(row.pose, "working");
  assert.match(faceSvg(faceId(row.face, row.hood, row.pose, "#ffffff")), /#c6adfa/i);
  assert.ok(!names.includes("Lyra"));
});
