import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./window.js";

test("The Mac palette and Faces keep the same draft, queue and reading place", async () => {
  const items = Array.from({length:60}, (_, i) => ({role:"you", text:"Line " + i}));
  const at = await open({t1:{path:"/verse", items}, t2:{path:"/other", items}});
  try {
    await at.look("t1");
    await at.wheel(-480);
    const { box, queue } = at.state();
    box.set_value("One more verse?");
    const before = at.top();
    at.world.command("chorale-composer.words");
    at.draw();
    await at.pass(500);
    assert.equal(at.has("show-portraits"), true);
    assert.deepEqual(at.top(), before);
    assert.equal(at.state().queue, queue);
    assert.equal(at.state().box, box);
    await at.look("t2");
    assert.equal(at.has("show-portraits"), false);
    await at.look("t1");
    assert.equal(at.has("show-portraits"), true);
    at.find(el => el.name === "show-portraits").clicks();
    at.draw();
    await at.pass(500);
    assert.equal(at.has("show-portraits"), false);
    assert.equal(at.state().box.value(), "One more verse?");
  } finally {
    at.close();
  }
});

const long = Array.from({ length: 60 }, (_, i) => ({
  role: i % 2 ? "agent" : "you",
  text: "Line " + i + " " + "made up words ".repeat(38),
}));
const verse = { path: "/verse", items: long, truncated: false };
const place = (at) => {
  const [words, y] = at.top();
  return [/Line \d+/.exec(words)[0], y];
};
const command = async (at) => {
  at.world.command("chorale-composer.words");
  at.draw();
  await at.pass(500);
};
const faces = async (at) => {
  at.press("show-portraits");
  at.draw();
  await at.pass(500);
};
async function reading(work) {
  const at = await open({ t1: verse });
  try {
    await at.look("t1");
    await work(at);
  } finally {
    at.close();
  }
}

test("Long replies stay where they were when portraits go and when they come back", () =>
  reading(async (at) => {
    await at.wheel(-3000);
    const before = place(at);
    await command(at);
    assert.deepEqual(place(at), before);
    const room = at.room();
    await faces(at);
    assert.deepEqual([place(at), at.room()], [before, room]);
  }));

test("A lookup that fails for a moment keeps names and words only, the reading place and the way back", () =>
  reading(async (at) => {
    await command(at);
    await at.wheel(-3000);
    const before = place(at);
    at.world.pages.t1 = null;
    await at.pass(2500);
    assert.equal(at.has("show-portraits"), true);
    assert.deepEqual(place(at), before);
    await faces(at);
    assert.equal(at.has("show-portraits"), false);
  }));

test("A new conversation starts with portraits, even after a failed lookup, and the old choice stays with the old one", () =>
  reading(async (at) => {
    await command(at);
    at.world.pages.t1 = null;
    await at.pass(2500);
    at.world.pages.t1 = { ...verse, path: "/new" };
    await at.pass(2500);
    assert.equal(at.has("show-portraits"), false);
    assert.deepEqual(at.world.shared["chorale-dev.words-only"], [JSON.stringify(["claude-code", "/verse"])]);
  }));

test("Faces is a button with a spoken name", () =>
  reading(async (at) => {
    await command(at);
    const { set } = at.find((el) => el.name === "show-portraits");
    assert.deepEqual([set.role, set.accessibility_label], ["button", "Show portraits in this conversation"]);
  }));
