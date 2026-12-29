import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { open } from "./window.js";
import { folderWith, kit } from "../../../native/fake.js";
import { left } from "../../../shared/choir/room/left.js";
import { noteWords } from "../../../shared/choir/room/note-words.js";
import { peopleKey } from "../../../shared/choir/people.js";

const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const id = (n) => "00000000-0000-4000-8000-00000000000" + n;
const items = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "agent" : "you", text: "Made-up line " + i }));
const page = (n, long = 40) => ({ path: "/" + n, sessionId: id(n), items: items(long), truncated: false, spoken: [1], from: 0 });
const nine = Date.UTC(2026, 0, 5, 14);

let at;
afterEach(() => at?.close());
/** Wren is on screen, with Rook a tab away. */
async function start(leave = {}) {
  at = await open({ t1: page(1), t2: page(2) });
  const { world } = at;
  world.record = { created_ms: 1, turn: 9, status: { state: "idle" } };
  world.hc = async (args) => ({ code: 0, stdout: JSON.stringify({ address: args[1], foreground: { pid: 7, start_ms: 1 }, ...world.record }) });
  world.shared[peopleKey] = {
    people: { p1: { name: "Wren", face, app: "claude-code", sessions: [id(1)] }, p2: { name: "Rook", face, app: "claude-code", sessions: [id(2)] } },
    seats: { t1: { person: "p1", session: id(1), pid: 7 }, t2: { person: "p2", session: id(2), pid: 7 } },
  };
  for (const [n, args] of Object.entries(leave)) await say(n, ...args);
  await at.look("t1");
  return world;
}
/** What a singer does to leave a note, with the real command. */
async function say(n, ...args) {
  const env = { HOME: at.world.home, CLAUDE_CODE_SESSION_ID: id(n) };
  const code = await left(args, { env, cwd: at.world.home, now: () => nine, locate: async () => ({ address: "t" + n, created: 1, turn: 8 }), out() {}, err() {} });
  assert.equal(code, 0);
}
const folder = () => join(at.world.home, ".local/share/chorale/room/left");
const button = () => at.has("bookmark");
const shown = () => at.has("left-note");
const full = ["The program is laid out.", "--next", "Set the last page.", "--needs", "Which names?", "--suggests", "Everyone who helped."];
const said = (note) => noteWords({ next: "", needs: "", suggests: "", ...note }, "Wren", "Jan 5, 2026, " + new Date(nine).toLocaleTimeString("en-US", { timeStyle: "short" }).replace(/\s/g, " "));

test("On the Mac, a singer's note opens on demand, in the same words as the phone", async () => {
  await start({ 1: full });
  assert.equal(shown(), false);
  at.press("bookmark");
  await at.pass(50);
  const { heading, rows } = said({ line: full[0], next: full[2], needs: full[4], suggests: full[6], progress: "ended" });
  assert.equal(at.words("left-note"), [heading, ...rows.map(([, words]) => words), "Read on"].join(" "));
  at.press("read-on");
  await at.pass(50);
  assert.equal(shown(), false);
  assert.ok(button());
});

test("On the Mac, a conversation without a note has no bookmark, and one left later appears", async () => {
  await start();
  assert.equal(button(), false);
  await say(1, "Now there is one.");
  await at.pass(2000);
  assert.ok(button());
  await say(1, "--clear");
  await at.pass(2000);
  assert.equal(button(), false);
});

test("On the Mac, a note shows only in the conversation it belongs to", async () => {
  await start({ 1: ["Wren's own words."] });
  at.press("bookmark");
  await at.look("t2");
  assert.equal(button() || shown(), false);
  await at.look("t1");
  assert.ok(button());
  assert.equal(shown(), false, "it waits to be opened again");
  // A clear gives the same terminal another conversation.
  at.press("bookmark");
  await at.pass(50);
  assert.ok(shown());
  at.world.pages.t1 = page(3);
  await at.pass(2000);
  assert.equal(button() || shown(), false);
});

test("On the Mac, a new conversation's note waits until its messages are on screen", async () => {
  const world = await start({ 3: ["The next conversation's words."] });
  // Long replies take several goes to prepare, with the old page still up.
  world.pages.t1 = { ...page(3), items: Array.from({ length: 40 }, (_, i) => ({ role: "agent", text: i + " long reply ".repeat(300) })) };
  let waited = 0;
  for (let i = 0; i < 80 && !button(); i++) {
    await at.pass(50);
    if (at.state().left && at.state().history.path === "/1") {
      waited++;
      assert.equal(button(), false);
    }
  }
  assert.ok(waited > 0 && button());
  assert.equal(at.state().history.path, "/3");
});

test("On the Mac, opening and closing a note leaves the draft, the queue and the reading place alone", async () => {
  await start({ 1: full });
  const { box, queue } = at.state();
  box.set_value("Half a made-up thought");
  queue.waiting.push({ id: 1, text: "Queued words", images: [], path: "/1" });
  at.world.list[0].status = "working";
  at.draw();
  for (const up of [0, 400]) {
    if (up) await at.wheel(-up);
    await at.pass(500);
    const before = JSON.stringify([at.top(), at.frame().y, at.room(), at.tall("draft-area"), queue.waiting, queue.aside]);
    at.press("bookmark");
    await at.pass(1000);
    assert.ok(shown());
    assert.equal(JSON.stringify([at.top(), at.frame().y, at.room(), at.tall("draft-area"), queue.waiting, queue.aside]), before);
    assert.equal(box.value(), "Half a made-up thought");
    at.press("read-on");
    await at.pass(1000);
    assert.equal(JSON.stringify([at.top(), at.frame().y, at.room(), at.tall("draft-area"), queue.waiting, queue.aside]), before);
  }
  // It lies over the messages, so nothing under it is laid out again.
  at.press("bookmark");
  await at.pass(50);
  assert.ok(at.find((el) => el.set.absolute && el.kids.some((kid) => kid.name === "left-note")));
  let stopped = 0;
  at.find((el) => el.name === "left-note").set.on_scroll_wheel({ delta: { x: 0, y: 100 } }, { stop_propagation: () => stopped++ });
  assert.equal(stopped, 1, "the wheel over a note doesn't move the messages");
});

test("On the Mac, a private conversation has no bookmark, even with a note still on disk", async () => {
  await start({ 1: ["Before it turned private."] });
  at.press("bookmark");
  const [name] = readdirSync(folder());
  renameSync(join(folder(), name), join(folder(), "kept"));
  await say(1, "--private");
  renameSync(join(folder(), "kept"), join(folder(), name));
  await at.pass(2000);
  assert.equal(button() || shown(), false);
});

test("On the Mac, a note others could read or have swapped isn't shown", async () => {
  await start({ 1: ["Made-up words."] });
  const [name] = readdirSync(folder()), path = join(folder(), name);
  chmodSync(path, 0o644);
  await at.pass(2000);
  assert.equal(button(), false);
  chmodSync(path, 0o600);
  await at.pass(2000);
  assert.ok(button());
  renameSync(path, path + ".real");
  symlinkSync(path + ".real", path);
  await at.pass(2000);
  assert.equal(button(), false);
});

test("On the Mac, an open note survives a missed look", async () => {
  const world = await start({ 1: ["Made-up words."] });
  at.press("bookmark");
  world.lost = true;
  await at.pass(3000);
  assert.ok(shown());
  world.lost = false;
  world.pages.t1 = null;
  await at.pass(3000);
  assert.equal(button() || shown(), false, "nobody can say whose conversation this is");
});

test("On the Mac, a note taken back while open stays closed when another is left", async () => {
  await start({ 1: ["The first words."] });
  at.press("bookmark");
  await at.pass(50);
  await say(1, "--clear");
  await at.pass(2000);
  await say(1, "The second words.");
  await at.pass(2000);
  assert.ok(button());
  assert.equal(shown(), false);
});

test("On the Mac, a conversation that can't be read shows no note", async () => {
  const world = await start({ 1: ["Made-up words."] });
  at.press("bookmark");
  await at.pass(50);
  assert.ok(shown());
  Object.defineProperty(world.pages, "t1", { configurable: true, get() { throw new Error("made-up failure"); } });
  await at.pass(3000);
  assert.equal(button() || shown(), false);
});

test("On the Mac, a note says whether more work followed", async () => {
  const world = await start({ 1: ["Made-up words."] });
  at.press("bookmark");
  const says = async (words) => {
    await at.pass(2000);
    assert.ok(at.words("left-note").includes(words), at.words("left-note"));
  };
  await says("At the last stop.");
  world.pages.t1 = { ...world.pages.t1, spoken: [1, nine + 1] };
  await says("More work followed.");
  world.pages.t1 = { ...world.pages.t1, spoken: [1, null] };
  await says("Later activity unknown.");
  world.pages.t1 = { ...world.pages.t1, spoken: [], from: nine + 1 };
  await says("Later activity unknown.");
  world.pages.t1 = { ...world.pages.t1, spoken: [], from: nine - 1 };
  await says("At the last stop.");
  world.record = { ...world.record, turn: 8, status: { state: "working" } };
  await says("Written during this turn.");
  world.record = { ...world.record, turn: 12 };
  await says("More work followed.");
  world.record = { ...world.record, created_ms: 2 };
  await says("Later activity unknown.");
});

test("On the Mac, Escape closes a note", async () => {
  await start({ 1: ["Made-up words."] });
  at.press("bookmark");
  await at.pass(50);
  at.key("escape");
  await at.pass(50);
  assert.equal(shown(), false);
});

test("On the Mac, notes are looked for no more often than the conversation, and an unchanged one draws nothing", async () => {
  const world = await start({ 1: ["Made-up words."] });
  await at.pass(3000);
  const looks = world.looks, draws = at.draws();
  await at.pass(15000);
  assert.ok(world.looks - looks <= 10, world.looks - looks + " looks");
  assert.ok(world.looks - looks >= 5, "it still looks");
  assert.equal(at.draws(), draws);
});

test("On the Mac, a transcript says when Cami and other singers last spoke", async () => {
  const line = (uuid, at, content) => JSON.stringify({ type: "user", uuid, timestamp: at, message: { content }, origin: { kind: "human" } });
  const text = [
    line("a", "2026-01-05T10:00:00Z", "A made-up question"),
    JSON.stringify({ type: "assistant", uuid: "b", timestamp: "2026-01-05T11:00:00Z", message: { content: [{ type: "text", text: "An answer" }] } }),
    line("c", "2026-01-05T12:00:00Z", "Another"),
  ].join("\n");
  globalThis.choraleTranscript = { text };
  const made = await folderWith(`
export const home = () => "/home";
export const hc = async () => ({ code: 0, stdout: '{"foreground":{"pid":7}}' });
export const readTextFile = async () => JSON.stringify({ sessionId: "${id(1)}", cwd: "/x" });
export const exec = async (file) => ({ code: 0, stdout: file.endsWith("perl") ? globalThis.choraleTranscript.cut + "\\n" + globalThis.choraleTranscript.text : "1" });`, { "package.json": '{"type":"module"}' }, kit);
  const { readConversation } = await import(pathToFileURL(join(made, "reader.js")));
  const times = [10, 12].map((hour) => Date.UTC(2026, 0, 5, hour));
  for (const [cut, from] of [["full", 0], ["partial", times[0]]]) {
    globalThis.choraleTranscript.cut = cut;
    const found = await readConversation({ address: "t1", app: "claude-code" });
    assert.deepEqual([found.spoken, found.from], [times, from]);
  }
});
