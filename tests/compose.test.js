import { test } from "node:test";
import assert from "node:assert/strict";
import { pressKey } from "../shared/compose.js";

function fakeHc() {
  const calls = [];
  return { calls, hc: async (args) => (calls.push(args), { code: 0, stdout: "", stderr: "" }) };
}

test("Enter sends the text to the agent's terminal with hc send and clears the box", async () => {
  const f = fakeHc();
  const outcome = await pressKey({ key: "Enter", shift: false, text: "run the tests", address: "t1", hc: f.hc });
  assert.deepEqual(f.calls, [["send", "t1", "run the tests"]]);
  assert.deepEqual(outcome, { action: "send", clear: true });
});

test("Shift-Enter starts a new line instead of sending", async () => {
  const f = fakeHc();
  const outcome = await pressKey({ key: "Enter", shift: true, text: "first line", address: "t1", hc: f.hc });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(outcome, { action: "newline", clear: false });
});

test("An empty or blank message is not sent", async () => {
  for (const text of ["", "   ", "\n \t\n"]) {
    const f = fakeHc();
    const outcome = await pressKey({ key: "Enter", shift: false, text, address: "t1", hc: f.hc });
    assert.deepEqual(f.calls, []);
    assert.deepEqual(outcome, { action: "none", clear: false });
  }
});

test("keys other than Enter leave the box alone", async () => {
  const f = fakeHc();
  const outcome = await pressKey({ key: "a", shift: false, text: "hello", address: "t1", hc: f.hc });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(outcome, { action: "none", clear: false });
});
