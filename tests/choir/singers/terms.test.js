import { test } from "node:test";
import assert from "node:assert/strict";
import { reword, seat, seatOf } from "../../../shared/choir/people.js";
import { choices, drawTerms, longest, termsOf, wording } from "../../../shared/choir/terms.js";

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const agent = (address, app = "claude-code") => ({ address, app });
const unused = () => assert.fail("picked again");
const room = (saved, finds, { random = Math.random, app, now = 0 } = {}) =>
  seat(Object.keys(finds).map((a) => agent(a, app)), saved, {
    found: (a) => finds[a],
    now,
    random,
  });
const first = () => room(undefined, { t1: { session: id(1), pid: 10 } });
const words = (state, address = "t1") => termsOf(seatOf(state, address));

test("A new singer arrives with a gender and pronouns, whatever their program", () => {
  let next = 0.05;
  const stream = () => (next = (next * 7.13 + 0.271) % 1);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const { gender, pronouns } = words(room(undefined, { t1: { session: id(1), pid: 1 } }, { random: stream }));
    assert.ok(choices.gender.includes(gender) && choices.pronouns.includes(pronouns));
    seen.add(gender);
  }
  assert.equal(seen.size, 3);
  const same = ["codex", "claude-code", "antigravity"].map((app) =>
    words(room(undefined, { t1: { session: id(1), pid: 1 } }, { app, random: () => 0.4 })));
  assert.deepEqual(same[1], same[0]);
  assert.deepEqual(same[2], same[0]);
  for (const edge of [0, 0.999999]) assert.ok(drawTerms(() => edge).pronouns);
});

test("Refreshing, resuming, clearing or changing model never redraws a singer's words", () => {
  const start = reword(first(), "p1", { gender: "Neutral", pronouns: "ze/zir" });
  const kept = { gender: "Neutral", pronouns: "ze/zir" };
  for (const [finds, options] of [
    [{ t1: { session: id(1), pid: 10 } }],
    [{ t9: { session: id(1), pid: 99 } }],
    [{ t9: { session: id(1), pid: 99 } }, { app: "codex" }],
    [{ t1: { session: id(2), pid: 10, follows: [id(1)] } }],
    [{ t1: { session: id(1), pid: 10 } }, { now: 9e9 }],
  ]) {
    const next = room(start, finds, { random: unused, ...options });
    assert.deepEqual(words(next, Object.keys(finds)[0]), kept);
  }
});

test("A fork gets words of their own and the original keeps theirs", () => {
  const start = reword(first(), "p1", { gender: "Lunar", pronouns: "name only" });
  const forked = room(start, { t1: { session: id(1), pid: 10 }, t2: { session: id(2), pid: 20 } });
  assert.deepEqual(words(forked), { gender: "Lunar", pronouns: "name only" });
  assert.ok(choices.gender.includes(words(forked, "t2").gender));
});

test("Someone on record from before stays not specified until it is chosen", () => {
  const old = first();
  delete old.people.p1.gender;
  delete old.people.p1.pronouns;
  const before = structuredClone(old);
  const same = room(old, { t1: { session: id(1), pid: 10 } }, { random: unused });
  assert.equal(same, old);
  const later = room(old, { t9: { session: id(1), pid: 11 } }, { random: unused });
  assert.deepEqual(later.people, before.people);
  assert.deepEqual(words(later, "t9"), { gender: null, pronouns: null });
  const moved = seat([agent("t1", "codex")], undefined, { legacy: { t1: 1 }, random: unused });
  assert.equal(seatOf(moved, "t1").name, "June");
  assert.deepEqual(words(moved), { gender: null, pronouns: null });
});

test("Changing one of the two leaves the other, and everything else, alone", () => {
  const start = reword(first(), "p1", { gender: "Feminine", pronouns: "she/her" });
  const before = structuredClone(start);
  const next = reword(start, "p1", { pronouns: "they/them" });
  assert.deepEqual(start, before);
  before.people.p1.pronouns = "they/them";
  assert.deepEqual(next, before);
  const cleared = reword(next, "p1", { gender: null });
  assert.deepEqual(words(cleared), { gender: null, pronouns: "they/them" });
  const reread = JSON.parse(JSON.stringify(cleared));
  assert.equal(room(reread, { t1: { session: id(1), pid: 10 } }, { random: unused }), reread);
});

test("A choice that changes nothing or can't be kept writes nothing", () => {
  const start = reword(first(), "p1", { gender: "Neutral" });
  assert.equal(reword(start, "p1", { gender: " Neutral " }), start);
  assert.equal(reword(start, "p1", {}), start);
  for (const [person, changes] of [
    ["p9", { gender: "Neutral" }], ["__proto__", { gender: "Neutral" }],
    ["p1", { gender: "Feminine", pronouns: "a\nb" }], ["p1", { gender: "x".repeat(longest + 1) }],
  ])
    assert.equal(reword(start, person, changes), null);
  assert.equal(reword(undefined, "p1", { gender: "Neutral" }), null);
});

test("Words are kept as chosen, including several, custom and other scripts", () => {
  for (const text of [
    "she/her and they/them", "ze/zir", "name only", "elle / iel", "neutral, some days feminine",
    "او", "می\u200cخواهم", "🌙/🌙s", "<script>alert(1)</script>", "x".repeat(longest),
  ])
    assert.equal(wording(text), text);
  assert.equal(wording("  she/her   or  they/them "), "she/her or they/them");
  for (const empty of ["", "   ", null]) assert.equal(wording(empty), null);
  for (const bad of ["a\u0000b", "a\u202eb", "a\u2066b", "\ud800", undefined, 4, {}, ["she/her"]])
    assert.equal(wording(bad), undefined);
});

test("Damaged words on record cost only themselves", () => {
  const start = reword(first(), "p1", { gender: "Neutral", pronouns: "ze/zir" });
  const bad = structuredClone(start);
  bad.people.p1.gender = { no: 1 };
  const clean = room(bad, {}, { random: unused });
  assert.equal(clean.people.p1.name, start.people.p1.name);
  assert.equal("gender" in clean.people.p1, false);
  assert.equal(clean.people.p1.pronouns, "ze/zir");
});
