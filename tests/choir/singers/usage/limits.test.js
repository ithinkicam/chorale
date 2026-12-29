import { test } from "node:test";
import assert from "node:assert/strict";
import { fromAntigravity, fromClaude, fromCodex, merge } from "../../../../shared/choir/room/usage/limits.js";

const at = Date.UTC(2030, 0, 7, 15);
const seconds = (hours) => (at + hours * 3600000) / 1000;
const window_ = (used, hours, minutes) => ({ usedPercent: used, resetsAt: seconds(hours), windowDurationMins: minutes });

test("Each program's limits come out in one shape", () => {
  const five = { name: "5 hours", used: 25, resetsAt: at + 3600000, minutes: 300, at };
  const week = { name: "Week", used: 50, resetsAt: at + 48 * 3600000, minutes: 10080, at };
  assert.deepEqual(fromClaude({ five_hour: { used_percentage: 25, resets_at: seconds(1) }, seven_day: { used_percentage: 50, resets_at: seconds(48) } }, at), [five, week]);
  const codex = { limitName: null, primary: window_(25, 1, 300), secondary: window_(50, 48, 10080) };
  assert.deepEqual(fromCodex({ rateLimits: codex, rateLimitsByLimitId: { codex } }, at), [five, week]);
  assert.deepEqual(fromCodex({ rateLimits: codex }, at), [five, week]);
  const buckets = [
    { window: "weekly", remaining_fraction: 0.5, reset_time: new Date(week.resetsAt).toISOString() },
    { window: "5h", remaining_fraction: 0.75, reset_time: new Date(five.resetsAt).toISOString() },
  ];
  const report = (...groups) => ({ command: { data: { groups } } });
  assert.deepEqual(fromAntigravity(report({ name: "Gemini Models", buckets }), at), [five, week]);
  assert.deepEqual(fromAntigravity(report({ name: "Gemini Models", buckets }, { name: "Other Models", buckets: [buckets[1]] }), at).map((l) => l.name), ["Gemini, 5 hours", "Gemini, Week", "Other, 5 hours"]);
});

test("What a report leaves out or gets wrong is unknown, never zero", () => {
  for (const report of [null, undefined, {}, [], "signed out", { rateLimits: null }, { rateLimitsByLimitId: { a: null } }, { command: { data: { groups: [{ buckets: null }] } } }])
    for (const read of [fromClaude, fromCodex, fromAntigravity]) assert.deepEqual(read(report, at), []);
  for (const used of [null, "25", NaN, -1]) assert.deepEqual(fromClaude({ five_hour: { used_percentage: used, resets_at: 1 } }, at), []);
  const noReset = [{ name: "Week", used: 5, resetsAt: null, minutes: 10080, at }];
  for (const reset of [undefined, null, "", false, 0]) {
    assert.deepEqual(fromClaude({ seven_day: { used_percentage: 5, resets_at: reset } }, at), noReset);
    assert.deepEqual(fromCodex({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: reset } } }, at), noReset);
  }
  assert.deepEqual(fromAntigravity({ command: { data: { groups: [{ buckets: [{ window: "5h" }, { window: "5h", remaining_fraction: 3 }, { window: "5h", remaining_fraction: -0.5 }] }] } } }, at), []);
});

test("Nothing that says whose account it is gets through", () => {
  const mine = "owner@example.test";
  const said = [
    fromClaude({ email: mine, five_hour: { used_percentage: 1, resets_at: 2, email: mine } }, at),
    fromCodex({ accountId: mine, rateLimitsByLimitId: { [mine]: { limitId: mine, limitName: mine, planType: mine, primary: window_(1, 1, 300) } } }, at),
    fromAntigravity({ email: mine, command: { data: { groups: [{ name: "Gemini Models", description: mine, buckets: [{ id: mine, window: "5h", remaining_fraction: 1 }] }] } } }, at),
  ];
  assert.deepEqual(said.map((s) => s.length), [1, 1, 1]);
  assert.doesNotMatch(JSON.stringify(said), /owner/);
});

test("An idle session repeating an old report never hides a newer one", () => {
  const say = (used, hours, when) => fromClaude({ five_hour: { used_percentage: used, resets_at: seconds(hours) } }, when);
  const kept = say(60, 2, at);
  assert.deepEqual(merge(kept, say(20, 2, at + 5)), kept);
  assert.deepEqual(merge(kept, say(90, -3, at + 5)), kept, "A window that has ended");
  assert.deepEqual(merge(kept, say(61, 2, at + 5)), say(61, 2, at + 5));
  assert.deepEqual(merge(kept, say(3, 7, at + 5)), say(3, 7, at + 5), "The next window");
  assert.equal(merge(kept, fromClaude({ seven_day: { used_percentage: 9, resets_at: seconds(90) } }, at)).length, 2);
  assert.deepEqual(merge(kept, []), kept);
});

test("Saying the same again doesn't make a reading newer, unless something else in it is", () => {
  const say = (five, week, when) => fromClaude({ five_hour: { used_percentage: five, resets_at: seconds(2) }, seven_day: { used_percentage: week, resets_at: seconds(90) } }, when);
  const kept = say(60, 9, at);
  assert.deepEqual(merge(kept, say(60, 9, at + 5)), kept);
  assert.deepEqual(merge(kept, say(61, 9, at + 5)), say(61, 9, at + 5));
});

test("Without a reset time the latest report counts, and one with a time is better", () => {
  const say = (used, resets_at, when) => fromClaude({ five_hour: { used_percentage: used, resets_at } }, when);
  assert.deepEqual(merge(say(90, null, at), say(5, null, at + 5)), say(5, null, at + 5));
  assert.deepEqual(merge(say(90, null, at), say(5, seconds(2), at + 5)), say(5, seconds(2), at + 5));
  assert.deepEqual(merge(say(20, seconds(2), at), say(90, null, at + 5)), say(20, seconds(2), at));
});
