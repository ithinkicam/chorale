// What the real shelf says, as built from this repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { guide } from "../projects/guide.js";
import { groups } from "../../playroom/list.js";
import { buildIndex } from "./index.js";

const near = (path) => fileURLToPath(new URL(path, import.meta.url));
const { projects } = buildIndex(near("../selection.json"));
const written = ({ title, stopped, changed, ideas, passages }) => JSON.stringify([title, stopped, changed, ideas, passages]);

test("The real shelf holds the strands there is something to come back to", () => {
  assert.deepEqual(projects.map((p) => [p.id, p.state]), [
    ["getting-your-bearings", "done"],
    ["chorale-coming-back", "done"],
    ["chorale-green-room", "resting"],
    ["singers-gifts", "resting"],
    ["new-reply", "done"],
    ["list-line", "let go"],
    ["conversation-animations", "resting"],
    ["chat-history", "done"],
    ["usage-limits", "done"],
    ["sending-home", "done"],
    ["phone-reader", "done"],
  ]);
});

test("A project that is waiting says who it waits on", () => {
  for (const p of projects.filter((one) => one.state === "waiting")) assert.match(p.stopped, /waiting on (you|[A-Z]\w+)/, p.id);
});

test("Each real project is told whole, dated by its work, with a way back", () => {
  for (const p of projects) {
    for (const words of [p.stopped, p.changed]) assert.ok(!words.endsWith("…"), `${p.id} is cut short`);
    // A project that is still only a plan has no work to date.
    assert.match(p.updated, p.id === "singers-gifts" ? /^$/ : /^\d{4}-\d{2}-\d{2}$/, p.id);
    assert.ok(p.passages.length, p.id);
  }
});

test("Nothing on the real shelf names a private place", () => {
  for (const p of projects)
    assert.doesNotMatch(JSON.stringify(p), /\/Users\/|\/Volumes\/|~\/|household-wiki|\.ts\.net|[\w.+-]+@[\w-]+\.\w|\(link\)/, p.id);
});

test("Archived sketches still have a route back to a project and leave Up next", () => {
  const offered = new Set(groups.flatMap(group => group.items.map(item => item.name)));
  for (const project of projects) {
    const item = guide[project.id];
    if (["done","let go"].includes(project.state)) assert.equal(item?.next,undefined,project.id);
    for (const name of item?.archive ?? []) {
      assert.ok(offered.has(name),name);
      assert.ok(!item.sketches?.includes(name),name);
    }
  }
  assert.ok(guide["chorale-coming-back"].archive.includes("coming-back"));
});
