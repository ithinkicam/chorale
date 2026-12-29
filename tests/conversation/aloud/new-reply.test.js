import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "../../../preview/new-reply/news.js";
import { chime, tones } from "../../../preview/new-reply/sound.js";

const settled = { way: "words", hidden: false, busy: false, rested: Infinity, latest: 2000, first: 2000 };
const at = (more) => decide({ ...settled, ...more });

test("A reply is told once it has settled, and several close together are told once", () => {
  assert.equal(at(), "tell");
  assert.equal(at({ way: "sound" }), "tell");
  assert.equal(at({ latest: 1999, first: 1999 }), "wait");
  assert.equal(at({ latest: 100, first: 9999 }), "wait");
  // Replies that never stop coming don't keep it quiet for good.
  assert.equal(at({ latest: 100, first: 10000 }), "tell");
});

test("New reply never lands on a reading or on the message box, and comes a moment after", () => {
  for (const first of [2000, 10000, 600000]) assert.equal(at({ busy: true, first }), "wait");
  assert.equal(at({ rested: 999, first: 600000 }), "wait");
  assert.equal(at({ rested: 1000 }), "tell");
});

test("Nothing is told when she chose quiet or the page is out of sight", () => {
  for (const more of [{ way: "quiet" }, { hidden: true }])
    for (const busy of [true, false]) assert.equal(at({ ...more, busy }), "drop");
});

test("The soft sound is short and quiet, and starts and ends at nothing", () => {
  const made = [];
  const wire = { connect: (to) => to }, main = [];
  const context = {
    currentTime: 5, destination: wire,
    createOscillator() {
      const one = { ...wire, frequency: {}, start: (t) => (one.from = t), stop: (t) => (one.to = t) };
      made.push(one);
      return one;
    },
    createGain() {
      const one = made.at(-1) ?? {};
      const loud = one.type ? (one.loud = []) : main;
      const set = (v, t) => loud.push([v, t]);
      return { ...wire, gain: { setValueAtTime: set, linearRampToValueAtTime: set } };
    },
  };
  const stop = chime(context);
  assert.equal(made.length, tones.length);
  for (const { type, from, to, loud } of made) {
    assert.equal(type, "sine");
    assert.ok(from >= 5 && to <= 6);
    assert.deepEqual([loud[0], loud.at(-1)], [[0, from], [0, to]]);
    assert.ok(Math.max(...loud.map(([v]) => v)) <= 0.15);
  }
  context.currentTime = 5.1;
  stop();
  assert.equal(main.at(-1)[0], 0);
  assert.ok([main.at(-1)[1], ...made.map(({ to }) => to)].every((t) => t < 5.2), "it can be cut off at once");
});
