import { test } from "node:test";
import assert from "node:assert/strict";
import { ageWords, limitWords, paceWords, runsOut, tightest, timeWords } from "../../../../shared/choir/room/usage/words.js";

process.env.TZ = "America/New_York";
const now = new Date(2030, 0, 7, 10).getTime(), hour = 3600000;
const five = (used, hoursLeft, at = now) => ({ name: "5 hours", used, resetsAt: at + hoursLeft * hour, minutes: 300, at });
const plain = (words) => words.replace(/\u202f/g, " ");

test("Times are said as someone would say them", () => {
  assert.equal(plain(timeWords(now + 2 * hour, now)), "12:00 PM");
  assert.equal(plain(timeWords(now + 24 * hour, now)), "Tue 10:00 AM");
  assert.equal(plain(timeWords(now + 8 * 24 * hour, now)), "Jan 15 10:00 AM");
  assert.equal(ageWords(now - 1000, now), "just now");
  assert.equal(ageWords(now - 7 * 60000, now), "7 min ago");
});

test("A limit says what is left and when it starts again", () => {
  assert.equal(plain(limitWords(five(41.9, 2), now)), "59% left, resets 12:00 PM");
  assert.equal(plain(limitWords(five(100, 2), now)), "used up, resets 12:00 PM");
  assert.equal(limitWords({ ...five(41, 2), resetsAt: null }, now), "59% left");
});

test("Once a limit has started again the old number is gone, not zero", () => {
  const old = five(90, 1, now - 2 * hour);
  assert.equal(limitWords(old, now), "started again since the last look");
  assert.equal(paceWords(old, now), "");
  assert.equal(tightest([{ name: "Claude", limits: [old, five(10, 2)] }], now).limit.used, 10);
  assert.equal(tightest([{ name: "Claude", limits: [old] }, { name: "Codex", limits: [] }], now), null);
});

test("The pace is only said when it would run out early and enough has gone by", () => {
  assert.equal(runsOut(five(60, 3)), now + (4 / 3) * hour);
  assert.equal(plain(paceWords(five(60, 3), now)), "At this pace it runs out about 11:20 AM.");
  assert.equal(runsOut(five(40, 3)), null, "It lasts");
  assert.equal(runsOut(five(25, 4.8)), null, "Too early to say");
  assert.equal(runsOut(five(10, 4.4)), null, "Too little to say");
  assert.equal(runsOut(five(100, 3)), null, "Already gone");
  assert.equal(paceWords(five(60, 3), now + 2 * hour), "", "That time has passed");
});
