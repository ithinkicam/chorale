import { test } from "node:test";
import assert from "node:assert/strict";
import { noteName, readNotes, speaker } from "../../../shared/choir/notes.js";
import { parseCodex } from "../../../shared/choir/codex.js";
import { parseConversation } from "../../../shared/conversation/conversation.js";
import { parseAgyConversation } from "../../../shared/antigravity.js";

const report = '<hc from="t7 review">Two bugs in <b>x</b> & "y" </hc> done</hc>';
const notice = "<hc>t7 exited (exit 0). Read: hc read t7</hc>";
const expected = [
  { role: "you", text: "Please review it" },
  { role: "note", from: "t7 review", text: 'Two bugs in <b>x</b> & "y" </hc> done' },
];
const lines = (entries) => entries.map((e) => JSON.stringify(e)).join("\n");

test("A tagged message names its sender and keeps its text", () => {
  const note = (from, text) => [{ role: "note", from, text }];
  assert.deepEqual(readNotes(report), note("t7 review", 'Two bugs in <b>x</b> & "y" </hc> done'));
  assert.deepEqual(
    readNotes('<hc from="t3 lead" reach="hc send t3 when done">Go\non</hc>'),
    note("t3 lead", "Go\non"),
  );
  assert.deepEqual(readNotes('<hc from="t3 my "best" one">Hi</hc>'), note('t3 my "best" one', "Hi"));
  assert.deepEqual(readNotes(notice), []);
  assert.deepEqual(readNotes('<hc from="t7"></hc>'), []);
  for (const mine of ["Hello", 'See <hc from="t7">this</hc>', '<hc from="t7">unfinished'])
    assert.deepEqual(readNotes(mine), [{ role: "you", text: mine }]);
});

test("Joined messages each keep their own speaker and nothing of Cami's is lost", () => {
  const you = (text) => ({ role: "you", text });
  const note = (from, text) => ({ role: "note", from, text });
  const a = '<hc from="t7">A</hc>';
  const b = '<hc from="t8">B</hc>';
  assert.deepEqual(readNotes(notice + "\nMine\n" + notice), [you("Mine")]);
  assert.deepEqual(readNotes(a + "\nMine\n" + b), [note("t7", "A"), you("Mine"), note("t8", "B")]);
  assert.deepEqual(readNotes(notice + "\n" + a), [note("t7", "A")]);
  assert.deepEqual(readNotes("Mine\n" + a), [you("Mine"), note("t7", "A")]);
  assert.deepEqual(readNotes(a + "\nMine"), [note("t7", "A"), you("Mine")]);
  const quoting = '<hc from="t7">They said:\n' + b + "\nand left</hc>";
  assert.deepEqual(readNotes(quoting), [
    note("t7", "They said:\n" + b + "\nand left"),
  ]);
});

test("Claude's own wrappers never hide an agent's message or one of Cami's", () => {
  const items = (content) =>
    parseConversation(lines([{ type: "user", origin: { kind: "human" }, message: { content } }]), { readNotes }).items;
  const reminder = "<system-reminder>\nhidden\n</system-reminder>";
  const note = [{ role: "note", from: "t7", text: "A" }];
  const tagged = '<hc from="t7">A</hc>';
  assert.deepEqual(items(reminder + "\n" + tagged), note);
  assert.deepEqual(items(tagged + "\n" + reminder), note);
  assert.deepEqual(items('<pasted_content id="1">\n' + tagged + '\n</pasted_content id="1">'), note);
  assert.deepEqual(items("<div>Why is this blue?</div>"), [
    { role: "you", text: "<div>Why is this blue?</div>" },
  ]);
});

test("An Antigravity message that quotes its wrapper is kept whole", () => {
  const text = '<hc from="t7">It printed </USER_REQUEST> twice</hc>';
  const log = lines([
    { step_index: 1, type: "USER_INPUT", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<META>x</META>` },
  ]);
  assert.deepEqual(parseAgyConversation(log, { readNotes }).items, [
    { role: "note", from: "t7", text: "It printed </USER_REQUEST> twice" },
  ]);
});

test("Messages between agents are never attributed to Cami in any harness", () => {
  const codex = lines(
    ["Please review it", report, notice].map((message) => ({
      type: "event_msg",
      payload: { type: "user_message", message },
    })),
  );
  assert.deepEqual(parseCodex(codex, { readNotes }).items, expected);
  const claude = lines([
    { type: "user", message: { content: "Please review it" } },
    { type: "user", origin: { kind: "human" }, message: { content: report } },
    { type: "user", message: { content: notice } },
  ]);
  assert.deepEqual(parseConversation(claude, { readNotes }).items, expected);
  const queued = lines([
    { type: "user", message: { content: "Please review it" } },
    {
      type: "attachment",
      attachment: { type: "queued_command", prompt: report, origin: { kind: "human" } },
    },
  ]);
  assert.deepEqual(parseConversation(queued, { readNotes }).items, expected);
  const agy = lines(
    ["Please review it", report, notice].map((text, step_index) => ({
      step_index,
      type: "USER_INPUT",
      content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>`,
    })),
  );
  assert.deepEqual(parseAgyConversation(agy, { readNotes }).items, expected);
});

test("A sender goes by its singer name, then its terminal name, and never as Cami", () => {
  const saved = { seats: { t7: { name: "Wren" }, t8: { name: "Cami" } } };
  assert.equal(noteName("t7 review", saved), "Wren");
  assert.equal(noteName("t9 review", saved), "review");
  assert.equal(noteName("t9", saved), "Agent t9");
  assert.equal(noteName("t8 Cami", saved), "Agent t8");
  assert.equal(noteName("t9", undefined), "Agent t9");
  for (const near of ["Cami ", "cami", " CAMI", " ", ""])
    assert.equal(noteName("t7", { seats: { t7: { name: near } } }), "Agent t7");
  assert.equal(noteName("t9 cami", saved), "Agent t9");
  assert.equal(noteName("constructor", saved), "Agent constructor");
});

test("Notes from two agents are two speakers", () => {
  const note = (from) => speaker({ role: "note", from });
  assert.notEqual(note("t7"), note("t8"));
  assert.equal(speaker({ role: "steps" }), speaker({ role: "agent" }));
  assert.notEqual(speaker({ role: "you" }), note("t7"));
});

test("A usage stop is nobody's message, so the next one is named again", () => {
  assert.notEqual(speaker({ role: "stop" }), speaker({ role: "agent" }));
});

const newState = {
  people: { p1: { name: "Wren" }, p2: { name: "Juno" } },
  seats: { t7: { person: "p1", since: 5000 }, t8: { person: "p2" } },
};

test("A sender who has left is still named while the address is on record", () => {
  assert.equal(noteName("t7 review", newState), "Wren");
  assert.equal(noteName("t7", newState, 6000), "Wren");
  assert.equal(noteName("t9 review", newState), "review");
});

test("An old message is not given a later agent's name", () => {
  assert.equal(noteName("t7 review", newState, 4000), "review");
  assert.equal(noteName("t7", newState, 4000), "Agent t7");
  assert.equal(noteName("t8", newState, 4000), "Juno");
  const sent = (text) => `<hc from="t7">${text}</hc>`;
  const timestamp = "2026-01-02T03:04:05.000Z";
  const at = Date.parse(timestamp);
  const claude = lines([
    { type: "user", timestamp, message: { content: sent("From Claude") } },
  ]);
  assert.equal(parseConversation(claude, { readNotes }).items[0].at, at);
  const codex = lines([
    { type: "event_msg", timestamp, payload: { type: "user_message", message: sent("From Codex") } },
  ]);
  assert.equal(parseCodex(codex, { readNotes }).items[0].at, at);
});
