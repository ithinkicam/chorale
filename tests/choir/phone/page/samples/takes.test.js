import assert from "node:assert/strict";
import { test } from "node:test";
import { makeTakes } from "../../../../../preview/samples/takes.js";

const slots = () => [
  { id: "a", revision: 1, start: 0, end: 1.5, loop: true, gain: 0.8 },
  { id: "b", revision: 3, start: 0.25, end: 2, loop: false, gain: 1 },
];

test("a take comes back as it was saved, newest first", () => {
  const takes = makeTakes(), first = takes.save("First", slots());
  const louder = slots();
  louder[1].gain = 0.4;
  const second = takes.save("Softer", louder);
  assert.deepEqual(takes.all(), [second, first]);
  assert.deepEqual(takes.get(first.id), { id: first.id, label: "First", slots: slots() });
  assert.equal(takes.get(second.id).slots[1].gain, 0.4);
  assert.notEqual(first.id, second.id);
});

test("going back to an old take loses nothing newer", () => {
  const takes = makeTakes(), first = takes.save("First", slots());
  takes.save("Second", []);
  const again = takes.save("First again", takes.get(first.id).slots);
  assert.deepEqual(takes.all().map((take) => take.label), ["First again", "Second", "First"]);
  assert.deepEqual(again.slots, first.slots);
});

test("changing what was passed in, or the list handed out, changes no take", () => {
  const takes = makeTakes(), live = slots(), { id } = takes.save("Kept", live);
  live[0].gain = 0;
  live.pop();
  takes.all().length = 0;
  assert.deepEqual(takes.get(id).slots, slots());
  assert.equal(takes.all().length, 1);
});

test("a take can't be changed by whoever reads it", () => {
  const takes = makeTakes(), { id } = takes.save("Kept", slots());
  for (const take of [takes.get(id), takes.all()[0]]) {
    assert.throws(() => (take.label = "Other"), TypeError);
    assert.throws(() => take.slots.push({}), TypeError);
    assert.throws(() => (take.slots[0].gain = 0), TypeError);
  }
  assert.deepEqual(takes.get(id), { id, label: "Kept", slots: slots() });
});

test("a take keeps only the settings, so a file's name or sound can't come along", () => {
  const { slots: [slot] } = makeTakes().save("Kept", [{ ...slots()[0], name: "private.wav", buffer: {} }]);
  assert.deepEqual(slot, slots()[0]);
});

test("an unknown take is null, and each history is its own", () => {
  const one = makeTakes(), other = makeTakes(), { id } = one.save("Kept", slots());
  assert.equal(one.get("nothing"), null);
  assert.equal(other.get(id), null);
  assert.deepEqual(other.all(), []);
});

test("A take is found again by its settings, whatever order they are named in", () => {
  const takes = makeTakes(), kept = takes.save("Kept", slots());
  const turned = slots().map((slot) => Object.fromEntries(Object.entries(slot).reverse()));
  assert.equal(takes.like(turned), kept);
  turned[0].gain = 0.1;
  assert.equal(takes.like(turned), null);
  assert.equal(takes.like(slots().slice(0, 1)), null);
});
