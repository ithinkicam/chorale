import test from "node:test";
import assert from "node:assert/strict";
import { back, when } from "../../../../preview/coming-back/note.js";
import { checked, longest } from "../../../../preview/coming-back/written.js";
import { evening, singers } from "../../../../preview/coming-back/singers.js";

const hour = 3600000;
const now = new Date(2026, 11, 23, 18, 30).getTime();
const note = { line: "The index is rebuilt.", next: "Check it tomorrow.", at: now - 4 * hour, turn: 9 };
const singer = (more) => ({ name: "Perrin", state: "idle", since: now - 4 * hour, turn: 10, note, ...more });
const words = (seen) => JSON.stringify(seen);
const asks = { ...note, needs: "Keep both copies?" };

test("coming back says at once whether the singer left a question", () => {
  const plain = back(singer(), now), asking = back(singer({ note: asks }), now);
  assert.equal(plain.title, "Perrin left a note for you");
  assert.equal(plain.question, "The note has no question for you.");
  assert.equal(plain.later, null, "the note's own turn ending isn't more work");
  assert.equal(asking.title, "Perrin left a question for you");
  assert.match(asking.question, /no answer yet when this was written/);
});

test("without a note the page says so, and claims nothing about what is needed", () => {
  for (const state of ["idle", "done", "working"]) {
    const seen = back(singer({ note: null, state, lastReply: { text: "Trying the other way.", at: now } }), now);
    assert.equal(seen.title, "Perrin left no note");
    assert.equal(seen.note, null);
    assert.match(seen.question, /can’t say whether anything needs you/);
    assert.ok(!words(seen).includes("other way"), "a reply must never stand in for a note");
  }
});

test("a note from before later work says it may be out of date", () => {
  for (const more of [{ turn: 11 }, { turn: 10, state: "working" }]) {
    const seen = back(singer({ ...more, note: asks }), now);
    assert.equal(seen.title, "Perrin left a question for you, and has worked since");
    assert.match(seen.later, /worked since the note/);
    assert.match(seen.question, /may already be settled/);
    assert.equal(seen.note.needs, asks.needs, "an old question is still shown");
    assert.match(back(singer(more), now).question, /can’t say whether anything needs you now/);
  }
});

test("work later in the note's own turn is admitted", () => {
  const writing = back(singer({ turn: 9, state: "working", note: asks }), now);
  assert.match(writing.later, /not stopped since writing this/);
  assert.match(writing.question, /may already be settled/);
  const ended = (minutes) => back(singer({ since: note.at + minutes * 60000 }), now).later;
  assert.equal(ended(4), null);
  assert.match(ended(35), /last worked 35 minutes after/);
  assert.match(ended(90), /last worked 1 hour after/);
});

test("a missing or impossible time is never called up to date", () => {
  for (const [at, since] of [[undefined, note.at], [note.at, undefined], [NaN, note.at], [null, note.at], [note.at, null],
    [note.at, note.at - 1], [note.at, now + hour], [now + hour, now + 2 * hour]]) {
    const seen = back(singer({ since, note: { ...asks, at } }), now);
    assert.match(seen.later, /can’t tell/);
    assert.match(seen.question, /may already be settled/);
  }
});

test("a turn count that makes no sense is never called up to date", () => {
  for (const turn of [undefined, null, 4, 9, NaN]) {
    const seen = back(singer({ turn }), now);
    assert.match(seen.later, /can’t tell/);
    assert.match(seen.question, /can’t say/);
    assert.match(back(singer({ turn, note: asks }), now).question, /may already be settled/);
  }
});

test("a singer waiting on a person, or stopped by an error, says so first", () => {
  for (const left of [note, asks, null]) {
    const seen = back(singer({ state: "blocked", note: left }), now);
    assert.equal(seen.title, "Perrin is waiting for your answer");
    assert.match(seen.question, /waiting for you in Terminal/);
    assert.doesNotMatch(seen.question, /no question/);
  }
  assert.match(back(singer({ state: "blocked" }), now).status, /^Waiting since 2:30 pm, 4 hours ago\.$/);
  assert.equal(back(singer({ state: "blocked", since: null }), now).status, "Waiting since an unknown time.");
  assert.equal(back(singer({ state: "error" }), now).title, "Perrin stopped with an error");
});

test("a usage stop comes from the program and stays apart from the singer's words", () => {
  const stop = { at: now - 2 * hour, until: now + 1.5 * hour };
  const seen = back(singer({ stop }), now);
  assert.equal(seen.title, "Perrin is out of usage until 8:00 pm");
  assert.match(seen.status, /Stopped 4:30 pm, 2 hours ago/);
  assert.match(seen.later, /before the stop/);
  assert.ok(!words(seen.note).includes("usage"));
  assert.match(back(singer({ stop: { at: stop.at, until: null } }), now).title, /out of usage$/);
  const bare = back(singer({ stop, note: null }), now);
  assert.match(bare.title, /out of usage until/);
  assert.match(bare.question, /no note, so this page can’t say/);
  const asked = back(singer({ stop, note: asks }), now);
  assert.match(asked.title, /question/);
  assert.match(asked.status, /out of usage until 8:00 pm/i);
});

test("a usage stop on another day names the day, and work since then ends it", () => {
  const day = 24 * hour, stop = { at: now - day, until: now + 4 * day };
  const seen = back(singer({ stop }), now);
  assert.equal(seen.title, "Perrin is out of usage until 6:30 pm on December 27");
  assert.match(seen.status, /Stopped 6:30 pm yesterday/);
  assert.match(back(singer({ stop: { ...stop, until: now + day } }), now).title, /6:30 pm tomorrow$/);
  const reset = { ...stop, until: now - 1 };
  assert.equal(back(singer({ stop: reset }), now).title, "Perrin can carry on again");
  assert.match(back(singer({ stop: reset }), now).status, /Nothing has started again/);
  const again = back(singer({ stop: reset, state: "working" }), now);
  assert.equal(again.status, "Working now.");
  assert.match(again.title, /worked since/);
});

test("a note never looks newer than it is", () => {
  const at = (ms) => when(now - ms, now);
  assert.equal(at(20000), "less than a minute ago");
  assert.equal(at(5 * 60000), "6:25 pm, 5 minutes ago");
  assert.equal(at(hour), "5:30 pm, 1 hour ago");
  assert.equal(at(4.9 * hour), "1:36 pm, 4 hours ago");
  assert.equal(at(20 * hour), "10:30 pm yesterday");
  assert.equal(at(72 * hour), "December 20, 3 days ago");
  assert.equal(at(400 * 24 * hour), "November 18, 2025, 400 days ago");
  for (const bad of [now + hour, NaN, undefined, null]) assert.equal(when(bad, now), "at an unknown time");
});

test("a note is short plain words, and a question brings what the singer suggests", () => {
  assert.ok(checked({ line: "Done." }));
  assert.ok(checked({ line: "x".repeat(longest), needs: "Which?", suggests: "The first." }));
  for (const bad of [
    {}, { line: "" }, { line: "  " }, { line: "x".repeat(longest + 1) }, { line: "two\nlines" },
    { line: "sly \u202e words" }, { line: "Done.", next: 4 }, { line: "Done.", needs: "Which?" },
    { line: "Done.", suggests: "The first." }, { line: "Done.", mood: "tired" },
  ]) assert.equal(checked(bad), null, JSON.stringify(bad));
});

test("the made-up singers cover each way of stopping, and their notes could really be left", () => {
  const seen = singers.map((s) => back(s, evening));
  assert.equal(new Set(singers.map((s) => s.name)).size, 5);
  assert.equal(seen.filter((s) => !s.note).length, 1);
  assert.equal(seen.filter((s) => /a question for you$/.test(s.title)).length, 1);
  assert.equal(seen.filter((s) => /out of usage/.test(s.title)).length, 1);
  assert.equal(seen.filter((s) => /worked since/.test(s.title)).length, 1);
  for (const { name, note, lastReply } of singers) {
    assert.ok(lastReply.text, name);
    if (!note) continue;
    const { at, turn, ...words } = note;
    assert.deepEqual(checked(words), words, name);
    assert.ok(at < evening && Number.isSafeInteger(turn), name);
  }
});
