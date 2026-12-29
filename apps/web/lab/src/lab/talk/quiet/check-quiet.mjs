// Unit checks for quiet alert rules and serialized save behavior.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALERTS_NONE,
  ALERTS_ON,
  asBefore,
  buildNextChoices,
  createQuietSaver,
  isSameChoices,
  quietHoursInvalid,
  statusForChoices,
  validChoices,
} from "./model.js";

test("reuses phone choices validator and computes status wording", () => {
  assert.deepEqual(validChoices(asBefore), { needs: true, finishes: false, quiet: null });
  assert.equal(validChoices({ needs: true, finishes: false, quiet: { from: "22:00", to: "22:00", zone: "UTC" } }), null);
  assert.equal(validChoices({ needs: true, finishes: false, quiet: { from: "22:00", to: "07:00", zone: "Not/A_Zone" } }), null);
  assert.equal(statusForChoices({ needs: false, finishes: false, quiet: null }), ALERTS_NONE);
  assert.equal(statusForChoices({ needs: true, finishes: false, quiet: null }), ALERTS_ON);
  assert.equal(statusForChoices(null), ALERTS_ON);
});

test("invalid quiet hours keep last valid quiet window while allowing checkbox changes", () => {
  const previous = { from: "22:00", to: "07:00", zone: "America/New_York" };
  assert.equal(quietHoursInvalid(true, "22:00", "22:00"), true);
  assert.equal(quietHoursInvalid(true, "", "07:00"), true);
  assert.equal(quietHoursInvalid(false, "22:00", "22:00"), false);

  const built = buildNextChoices(
    { needs: true, finishes: true, quietEnabled: true, from: "21:00", to: "21:00", zone: "America/New_York" },
    previous,
  );
  assert.equal(built.invalid, true);
  assert.deepEqual(built.choices, { needs: true, finishes: true, quiet: previous });

  const cleared = buildNextChoices(
    { needs: false, finishes: false, quietEnabled: false, from: "21:00", to: "21:00", zone: "America/New_York" },
    previous,
  );
  assert.equal(cleared.invalid, false);
  assert.deepEqual(cleared.choices, { needs: false, finishes: false, quiet: null });
  assert.equal(isSameChoices(cleared.choices, { needs: false, finishes: false, quiet: null }), true);
});

test("saver serializes updates so only the latest change commits and errors report cleanly", async () => {
  const events = [];
  const resolvers = [];
  const saver = createQuietSaver(
    (choices) =>
      new Promise((resolve, reject) => {
        resolvers.push({ choices, resolve, reject });
      }),
    (event) => events.push(event),
  );

  const first = { needs: true, finishes: true, quiet: null };
  const second = { needs: false, finishes: true, quiet: { from: "23:00", to: "06:30", zone: "UTC" } };
  const p1 = saver.enqueue(first, () => false);
  await Promise.resolve();
  assert.equal(resolvers.length, 1);

  // Enqueue second change while first save is still in flight.
  const p2 = saver.enqueue(second, () => false);
  resolvers[0].resolve(first);
  await p1;
  assert.deepEqual(events, [{ type: "saved", choices: first, stale: true, invalidNow: false }], "confirmed first save stays recorded as rollback point");

  // Second save runs after first resolves and commits cleanly.
  assert.equal(resolvers.length, 2);
  resolvers[1].resolve(second);
  await p2;
  assert.deepEqual(events.at(-1), { type: "saved", choices: second, stale: false, invalidNow: false });

  const p3 = saver.enqueue(first, () => true);
  await Promise.resolve();
  resolvers[2].reject(new Error("offline"));
  await p3;
  assert.deepEqual(events.at(-1), { type: "error", invalidNow: true });
});

test("dispose stops UI callbacks while letting queued saves finish", async () => {
  const events = [];
  const sent = [];
  const resolvers = [];
  const saver = createQuietSaver(
    (choices) => {
      sent.push(choices);
      return new Promise((resolve) => { resolvers.push(() => resolve(choices)); });
    },
    (event) => events.push(event),
  );
  const first = { needs: false, finishes: true, quiet: null };
  const second = { needs: false, finishes: false, quiet: null };
  const p1 = saver.enqueue(first, () => false);
  await Promise.resolve();
  const p2 = saver.enqueue(second, () => false);

  saver.dispose();
  resolvers[0]();
  await p1;
  assert.equal(sent.length, 2, "queued second save still runs after dispose");
  resolvers[1]();
  await p2;
  assert.equal(events.length, 0, "unmounted saver does not emit UI callbacks");

  saver.revive();
  const pending = saver.enqueue(asBefore, () => false);
  await Promise.resolve();
  resolvers[2]();
  await pending;
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "saved");
});
