import { test } from "node:test";
import assert from "node:assert/strict";
import { listed, opens, pieces, said, seats, side, story, strands } from "../../../../preview/coming-back/together/together.js";

const early = story.slice(0, opens);
const piece = (events, name) => pieces(events).find((p) => p.name === name);

test("An ask never means somebody took it", () => {
  const tea = piece(early, "The tea shelf");
  assert.deepEqual(tea.asked.map((s) => [s.asker, s.asked, s.holder]), [["Mina", "Pip", null]]);
  assert.deepEqual(tea.people, ["Mina"], "Pip is not on it");
  assert.deepEqual(side(early, "Pip").holds, []);
  assert.equal(side(early, "Pip").waiting.length, 1);
  assert.deepEqual(piece(story, "The tea shelf").people, ["Mina", "Pip"], "until Pip picks it up");
});
test("Nobody can pick up another singer's ask, or end what they don't hold", () => {
  const ask = { id: "a", piece: "P", who: "Bea", did: "asked", to: "Max", words: "Look" };
  const [taken] = strands([ask, { id: "b", piece: "P", who: "Sol", did: "picked up", of: "a" }]);
  assert.equal(taken.holder, null);
  const [ended] = strands([ask, { id: "c", piece: "P", who: "Max", did: "checked", of: "a", words: "Fine" }]);
  assert.equal(ended.end, null);
  const [late] = strands([ask, { id: "d", piece: "P", who: "Max", did: "picked up", of: "missing" }]);
  assert.equal(late.holder, null);
});
test("One part can ship while the singer who began it still explores another", () => {
  const pose = piece(story, "The reading pose");
  assert.deepEqual(pose.now.map((s) => s.holder), ["Theo"]);
  assert.deepEqual(pose.ended.map((s) => [s.holder, s.end.did]), [["Bea", "shipped"], ["Max", "checked"]]);
});
test("A singer's side keeps where they left off beside what others did since", () => {
  const theo = side(story, "Theo");
  assert.match(theo.holds[0].words, /far hand/);
  assert.deepEqual(theo.since.map((e) => [e.who, e.did]), [["Bea", "picked up"], ["Bea", "asked"], ["Max", "picked up"], ["Max", "checked"], ["Bea", "shipped"]]);
  assert.deepEqual(side(early, "Theo").holds[0].others, ["Bea", "Max"]);
});
test("A thought stays a thought", () => {
  const pose = piece(story, "The reading pose");
  assert.equal(pose.thoughts.length, 1);
  assert.ok(strands(story).every((s) => !s.words.includes("hang over")));
});
test("Working says nothing about on what", () => {
  assert.deepEqual([seats.Leon, side(story, "Leon").holds, side(story, "Leon").spoke], ["Working", [], false]);
});
test("A singer who finished everything has nothing open, and only one with no step hasn't said", () => {
  const sol = side(early, "Sol");
  assert.deepEqual([sol.holds, sol.spoke, sol.ended.map((s) => s.piece)], [[], true, ["The umbrella rack"]]);
  assert.equal(side(early, "Pip").spoke, false, "being asked isn't saying anything");
});
test("Names and events read as sentences", () => {
  assert.deepEqual([listed([]), listed(["Bea"]), listed(["Bea", "Max", "Pip"])], ["", "Bea", "Bea, Max and Pip"]);
  assert.equal(said(story[8], story), "Bea picked up: Try the first pose on the phone.");
  assert.equal(said(story[7], story), "Theo wondered: Could the book hang over the edge?");
  assert.equal(said(story.at(-1), story), "Bea shipped “Try the first pose on the phone”: The first pose is on the phone.");
});
