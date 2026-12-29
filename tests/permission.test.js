import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPrompt, answer, cardHeading } from "../shared/permission.js";

const screen = (name) => readFileSync(new URL(`./fixtures/prompts/${name}.txt`, import.meta.url), "utf8").split("\n");

test("A numbered permission prompt is read as its choices, each answered by its number key", () => {
  const p = readPrompt(screen("claude-bash"));
  assert.deepEqual(p.choices.map((c) => c.label), [
    "Yes",
    "Yes, and don’t ask again for: python3 *",
    "Yes, and switch to auto mode · auto mode handles these prompts for you",
    "No",
  ]);
  assert.deepEqual(p.choices.map((c) => c.keys), [["1"], ["2"], ["3"], ["4"]]);
});

test("Antigravity's numbered prompt is read the same way, and earlier lines marked with > are ignored", () => {
  const p = readPrompt(screen("agy-bash"));
  assert.equal(p.choices.length, 4);
  assert.equal(p.choices[0].label, "Yes, run command");
  assert.equal(p.choices[3].label, "No, cancel");
  assert.deepEqual(p.choices[3].keys, ["4"]);
});

test("An unnumbered prompt is answered by moving from the marked choice with up or down, then enter", () => {
  const claude = readPrompt(screen("claude-trust"));
  assert.deepEqual(claude.choices.map((c) => [c.label, c.keys]), [
    ["No, exit", ["enter"]],
    ["Yes, I trust this folder", ["down", "enter"]],
  ]);
  const agy = readPrompt(screen("agy-trust"));
  assert.deepEqual(agy.choices.map((c) => [c.label, c.keys]), [
    ["Yes, I trust this folder", ["enter"]],
    ["No, exit", ["down", "enter"]],
  ]);
});

test("A choice that wraps onto the next line keeps its whole text", () => {
  const rows = [
    "Run this command?",
    "> 1. Yes, run command",
    "  2. Yes, and always allow in this conversation for commands",
    "     that start with 'python3'",
    "  3. No, cancel",
    "",
    "  ↑/↓ Navigate",
  ];
  const p = readPrompt(rows);
  assert.deepEqual(p.choices.map((c) => c.label), [
    "Yes, run command",
    "Yes, and always allow in this conversation for commands that start with 'python3'",
    "No, cancel",
  ]);
});

test("A screen with no prompt gives no choices", () => {
  assert.equal(readPrompt(["● Ran (ls)", "", "  done.", "────", "> ", "────", "? for shortcuts"]), null);
  assert.equal(readPrompt([]), null);
  assert.equal(readPrompt(["❯ Run this exact command and nothing else", "────", "  ⏸ manual mode on"]), null);
});

test("A choice is sent only while the agent is still blocked on the same prompt", async () => {
  const sent = [];
  const keys = async (k) => sent.push(k);
  const choice = readPrompt(screen("claude-bash")).choices[0];
  const fresh = screen("claude-bash");

  assert.equal(await answer({ choice, status: "blocked", rows: fresh, keys }), true);
  assert.deepEqual(sent, [["1"]]);

  assert.equal(await answer({ choice, status: "working", rows: fresh, keys }), false);
  assert.equal(await answer({ choice, status: "blocked", rows: screen("agy-bash"), keys }), false);
  assert.equal(await answer({ choice, status: "blocked", rows: ["> "], keys }), false);
  assert.deepEqual(sent, [["1"]]);
});

test("The card's heading is herdr's summary of the prompt", () => {
  assert.equal(cardHeading('approve Bash: python3 -c "print(43)"'), 'Approve Bash: python3 -c "print(43)"');
  assert.equal(cardHeading("trust this folder"), "Trust this folder");
  assert.equal(cardHeading(null), "Waiting for you");
  assert.equal(cardHeading(""), "Waiting for you");
});

test("A choice above the marked one is reached with up", () => {
  const p = readPrompt(["Pick one", "  First", "  Second", "> Third", "", "enter Confirm"]);
  assert.deepEqual(p.choices.map((c) => c.keys), [["up", "up", "enter"], ["up", "enter"], ["enter"]]);
});
