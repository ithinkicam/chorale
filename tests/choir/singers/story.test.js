import { test } from "node:test";
import assert from "node:assert/strict";
import { reword, seat, seatOf } from "../../../shared/choir/people.js";
import { checkStory, limits, retell, storyOf } from "../../../shared/choir/terms.js";

const eight = Array.from({ length: limits.memories }, (_, i) => "Memory " + i);

test("A story keeps the words as written and leaves blank parts out", () => {
  const story = { about: "<b>Alto</b>\n\nهمخوان 🌙", keepsake: "A brass button", memories: ["Second", "First"] };
  assert.deepEqual(checkStory(story), story);
  assert.deepEqual(checkStory({ about: "  one  two \r\n\r\n\r\n\r\nthree ", keepsake: " ", memories: ["", " a  b "] }),
    { about: "one two\n\nthree", memories: ["a b"] });
  for (const empty of [{}, { about: "", keepsake: null, memories: [] }, { about: "\n \n" }])
    assert.deepEqual(checkStory(empty), {});
});

test("A story that can't be kept whole is refused, and a ninth memory is never trimmed away", () => {
  const most = { about: "🌙".repeat(400), keepsake: "x".repeat(120), memories: eight.map((m) => m.padEnd(200, ".")) };
  assert.deepEqual(checkStory(most), most);
  for (const bad of [
    null, "words", [], { about: "x".repeat(401) }, { about: "a\u202eb" }, { about: "a\u0000b" }, { about: 4 },
    { keepsake: "x".repeat(121) }, { keepsake: "a\nb" }, { memories: "one" }, { memories: { 0: "one" } },
    { memories: ["x".repeat(201)] }, { memories: ["a\nb"] }, { memories: [4] }, { memories: [...eight, "Ninth"] },
  ])
    assert.equal(checkStory(bad), undefined, JSON.stringify(bad));
});

test("A damaged part of a saved story costs only itself", () => {
  assert.deepEqual(storyOf({ story: { about: ["x"], keepsake: "A button", memories: ["One", 4, "a\u202eb", "Two"] } }),
    { keepsake: "A button", memories: ["One", "Two"] });
  assert.deepEqual(storyOf({ story: { about: "Hi", memories: "no" } }), { about: "Hi" });
  for (const none of [undefined, null, {}, { story: null }, { story: "x" }, { story: [] }, { story: {} }, { story: { about: "" } }])
    assert.equal(storyOf(none), null);
});

test("Each part of a story changes alone, and a memory goes only when it is named", () => {
  const story = { about: "Hi", keepsake: "A button", memories: ["Two", "One"] };
  const before = structuredClone(story);
  assert.deepEqual(retell(story, { about: null }), { keepsake: "A button", memories: ["Two", "One"] });
  assert.deepEqual(retell(story, { keepsake: "A shell" }), { ...story, keepsake: "A shell" });
  assert.deepEqual(retell(story, { remember: "Three" }).memories, ["Three", "Two", "One"]);
  assert.deepEqual(retell(story, { remember: " One " }), story);
  assert.deepEqual(retell(story, { forget: "Two" }).memories, ["One"]);
  assert.deepEqual(retell(story, { forget: "T" }), story);
  assert.deepEqual(story, before);
  const full = { memories: eight };
  assert.equal(retell(full, { remember: "Ninth" }), undefined);
  assert.deepEqual(retell(full, { remember: "Ninth", forget: eight[7] }).memories, ["Ninth", ...eight.slice(0, 7)]);
  for (const bad of ["", " ", null, 4, "a\nb"]) assert.equal(retell(story, { remember: bad }), undefined);
});

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const room = (saved, finds, now = 0) =>
  seat(Object.keys(finds).map((address) => ({ address, app: "codex" })), saved, { found: (a) => finds[a], now });
const story = { about: "Hi", keepsake: "A button", memories: ["Two", "One"] };
const told = () =>
  reword(room(undefined, { t1: { session: id(1), pid: 1 } }), "p1", { about: "Hi", keepsake: "A button", remember: "One" });

test("A list edited by hand past eight can be trimmed one at a time, and never grows", () => {
  const long = { about: "Hi", memories: [...eight, "Ninth", "Tenth"] };
  assert.deepEqual(retell(long, { forget: "Tenth" }), { about: "Hi", memories: [...eight, "Ninth"] });
  assert.deepEqual(retell(long, { about: "Hello" }), { ...long, about: "Hello" });
  assert.equal(retell(long, { remember: "Eleventh" }), undefined);
});

test("A story follows the conversation, and nobody new inherits it", () => {
  const start = reword(told(), "p1", { remember: "Two" });
  const reread = JSON.parse(JSON.stringify(start));
  assert.equal(room(reread, { t1: { session: id(1), pid: 1 } }), reread);
  for (const [address, look] of [
    ["t9", { session: id(1), pid: 9 }],
    ["t1", { session: id(2), pid: 1, follows: [id(1)] }],
  ])
    assert.deepEqual(seatOf(room(start, { [address]: look }), address).story, story);
  const next = room(start, { t1: { session: id(3), pid: 5 } });
  assert.equal("story" in seatOf(next, "t1"), false);
  assert.deepEqual(next.people.p1.story, story);
  // Two people can come to share a name. The story stays with the person.
  next.people.p2.name = next.people.p1.name;
  assert.equal("story" in seatOf(room(next, { t1: { session: id(3), pid: 5 } }), "t1"), false);
});

test("Someone on record from before has no story, and choosing one leaves the rest alone", () => {
  const old = room(undefined, { t1: { session: id(1), pid: 1 } });
  assert.equal("story" in old.people.p1, false);
  const before = structuredClone(old);
  const next = reword(old, "p1", { keepsake: "A button" });
  assert.deepEqual(old, before);
  before.people.p1.story = { keepsake: "A button" };
  assert.deepEqual(next, before);
  assert.deepEqual(reword(next, "p1", { pronouns: "ze/zir" }).people.p1.story, { keepsake: "A button" });
  assert.equal(reword(next, "p1", { keepsake: " A button " }), next);
  assert.equal(reword(next, "p1", { pronouns: "ze/zir", about: "a\u202eb" }), null);
  assert.equal("story" in reword(next, "p1", { keepsake: null }).people.p1, false);
});

test("A damaged story on record costs only its damaged part", () => {
  const bad = told();
  bad.people.p1.story = { about: 4, keepsake: "A button", memories: ["One", null, "Two"] };
  const clean = room(bad, {});
  assert.deepEqual(clean.people.p1, { ...bad.people.p1, story: { keepsake: "A button", memories: ["One", "Two"] } });
  bad.people.p1.story = "words";
  assert.equal("story" in room(bad, {}).people.p1, false);
});
