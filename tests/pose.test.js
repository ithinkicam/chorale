import { test } from "node:test";
import assert from "node:assert/strict";
import { pose, stateWord, reduceMotionFrom } from "../shared/pose.js";
import { spriteFor, pixels } from "../shared/sprite.js";

const ROBE = "#7b5c9e";
const firstFilledRow = (grid) => grid.findIndex((row) => row.some(Boolean));
const count = (grid, colour) => grid.flat().filter((c) => c === colour).length;

test("A working chorister sings, with a note beside its head that breathes slowly", () => {
  const p = pose("claude-code", "working", { robe: ROBE });
  assert.equal(p.glyph.name, "note");
  assert.deepEqual(p.grid, pixels(spriteFor("claude-code"), ROBE));
  assert.ok(p.motion, "the note moves");
  assert.equal(p.motion.property, "opacity");
  assert.ok(p.motion.period >= 3000, "slowly");
  assert.equal(p.dim, false);
});

test("A blocked chorister raises a still hand", () => {
  const p = pose("antigravity", "blocked", { robe: ROBE });
  assert.equal(p.glyph.name, "hand");
  assert.equal(p.motion, null);
});

test("A done chorister bows: its head and arms sit one pixel lower and a sparkle shows", () => {
  const base = pixels(spriteFor("claude-code"), ROBE);
  const p = pose("claude-code", "done", { robe: ROBE });
  assert.equal(p.glyph.name, "sparkle");
  assert.equal(p.motion, null);
  assert.equal(firstFilledRow(p.grid), firstFilledRow(base) + 1);
  assert.deepEqual(p.grid.slice(-4), base.slice(-4), "the feet stay put");
  assert.equal(p.grid.length, 16);
});

test("An idle chorister dozes: eyes closed, a z beside its head, drawn dimmed", () => {
  const awake = pose("claude-code", "working", { robe: ROBE });
  const p = pose("claude-code", "idle", { robe: ROBE });
  assert.ok(count(awake.grid, "#000000") > 0);
  assert.equal(count(p.grid, "#000000"), 0);
  assert.equal(p.glyph.name, "z");
  assert.equal(p.dim, true);
  assert.equal(p.motion, null);
  const plain = pose("someone-else", "idle", { robe: ROBE });
  assert.equal(count(plain.grid, "#2b2b2b"), 0);
});

test("With Reduce motion on, no chorister moves", () => {
  for (const status of ["working", "blocked", "done", "idle"]) {
    assert.equal(pose("claude-code", status, { robe: ROBE, reduceMotion: true }).motion, null);
  }
});

test("Reduce motion is read from the macOS setting, and a missing setting means off", () => {
  assert.equal(reduceMotionFrom({ code: 0, stdout: "1\n" }), true);
  assert.equal(reduceMotionFrom({ code: 0, stdout: "0\n" }), false);
  assert.equal(reduceMotionFrom({ code: 1, stdout: "", stderr: "does not exist" }), false);
  assert.equal(reduceMotionFrom(null), false);
});

test("Every state has a word: working, Needs you, done, idle", () => {
  assert.equal(stateWord("working"), "working");
  assert.equal(stateWord("blocked"), "Needs you");
  assert.equal(stateWord("done"), "done");
  assert.equal(stateWord("idle"), "idle");
  assert.equal(stateWord(undefined), "idle");
});
