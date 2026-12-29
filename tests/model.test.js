import { test } from "node:test";
import assert from "node:assert/strict";
import { header, waitingCard, stepsLine } from "../shared/model.js";

test("The header names the agent and says its status in words: working, waiting for you, or done", () => {
  assert.deepEqual(header({ name: "Claude", status: "working" }), { name: "Claude", status: "working" });
  assert.deepEqual(header({ name: "Claude", status: "blocked" }), { name: "Claude", status: "waiting for you" });
  assert.deepEqual(header({ name: "Claude", status: "done" }), { name: "Claude", status: "done" });
  assert.deepEqual(header({ name: "Claude", status: "idle" }), { name: "Claude", status: "done" });
});

test("A blocked agent shows a Waiting for you card with the last lines of its screen", () => {
  const rows = Array.from({ length: 30 }, (_, i) => (i % 5 === 4 ? "   " : `line ${i + 1}`));
  const card = waitingCard({ status: "blocked", rows });
  assert.equal(card.title, "Waiting for you");
  assert.equal(card.lines.length, 12);
  assert.equal(card.lines.at(-1), "line 29");
  assert.equal(card.lines[0], "line 16");
  assert.ok(card.lines.every((l) => l.trim() !== ""));
  for (const status of ["working", "done", "idle"]) assert.equal(waitingCard({ status, rows }), null);
});

test("A run of steps shows as one line naming the count and the first three steps", () => {
  const steps = (...names) => names.map((description) => ({ id: description, name: "Tool", description, result: "" }));
  assert.equal(stepsLine(steps("Read STATE.md")), "Ran 1 step: Read STATE.md");
  assert.equal(stepsLine(steps("A", "B", "C")), "Ran 3 steps: A, B, C");
  assert.equal(stepsLine(steps("A", "B", "C", "D")), "Ran 4 steps: A, B, C, …");
});
