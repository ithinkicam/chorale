import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { phoneQueue } from "../../../../scripts/phone/queue.js";
import { agentSource } from "../../../../scripts/phone-source.js";
import { temporary } from "../../../tidy/temporary.js";

const uuid = (n) => String(n).padStart(36, "0");
const words = (list) => list.map((item) => item.text);

/** A pretend Claude Code singer, with a queue of its own. Nothing here reaches Herdr. */
function stage({ native = ["claude-code"], folder = join(temporary("handed"), "queue"), world, app = "claude-code" } = {}) {
  world ??= { now: 100000, state: "working", turn: 4, pid: 42, path: "/made-up/one.jsonl", allowed: true, typed: [], read: [], listed: true };
  const about = () => ({ address: "t2", name: "Wren", app, created: 1000, pid: world.pid, path: world.path, draftKey: "aaaa1111", allowed: world.allowed, june: false });
  const source = {
    identity: about,
    lastStop: async () => null,
    taken: async (list) => {
      if (world.unreadable) throw Error("No transcript");
      return list.map(({ text }) => world.read.includes(text));
    },
  };
  const queue = phoneQueue({
    folder, native,
    now: () => world.now,
    resolve: async () => (world.listed ? source : null),
    photos: async (text) => text,
    hc: async (args) => {
      if (args[0] === "get")
        return { code: 0, stdout: JSON.stringify({ state: "live", created_ms: 1000, foreground: { pid: world.pid }, status: { app, state: world.state }, turn: world.turn }) };
      world.typed.push(args.slice(1));
      world.saved = JSON.parse(await readFile(join(folder, "queue.json"), "utf8"));
      if (world.reply) return world.reply();
      return { code: 0, stdout: JSON.stringify({ started: true, status: "working", turn: world.turn }) };
    },
  });
  const look = async (times = 6) => {
    for (let i = 0; i < times; i++) {
      await queue.tick();
      world.now += 2500;
    }
  };
  const add = (n, text) => queue.add(source, { id: uuid(n), text, images: [], draftKey: "aaaa1111" });
  const view = async () => (await queue.view(source, { status: world.state, transcript: true, canSend: world.state !== "working" })).queue;
  return { folder, world, queue, look, add, view };
}

test("Claude Code gets a message in its own queue, once, only while Herdr says it is working", async () => {
  const { world, queue, look, add, view } = stage();
  await add(1, "one");
  await add(2, "two");
  await look();
  assert.deepEqual(world.typed, [["--if", "working", "--", "t2", "one"], ["--if", "working", "--", "t2", "two"]]);
  assert.equal(world.saved.queues[0].queue.waiting[0].sending, true, "saved as on its way before it was typed");
  const { waiting, aside } = await view();
  assert.deepEqual([words(waiting), waiting.map(({ handed, sending }) => [handed, sending]), aside], [["one", "two"], [[true, true], [true, true]], []]);
  await assert.rejects(queue.edit(waiting[0].id), { status: 409 });
  await assert.rejects(queue.remove(waiting[0].id), { status: 409 });
  assert.equal(queue.clear("t2"), false);
  assert.deepEqual(queue.list([{ address: "t2" }]).counts, { t2: { waiting: 2, aside: 0 } });
});

test("A handed message is delivered only when it turns up in the conversation", async () => {
  const { world, look, add, view } = stage();
  await add(1, "one");
  await add(2, "two");
  await look();
  world.read = ["one"];
  await look(1);
  assert.deepEqual(words((await view()).waiting), ["two"]);
  world.state = "done";
  world.read.push("two");
  await look();
  const { waiting, aside } = await view();
  assert.deepEqual([waiting, aside, world.typed.length], [[], [], 2]);
});

test("One never seen in the conversation is set aside once the singer rests, and never goes again", async () => {
  const { world, look, add, view } = stage();
  await add(1, "one");
  await look();
  world.unreadable = true;
  world.state = "done";
  await look();
  assert.deepEqual(words((await view()).waiting), ["one"], "not being able to look is no answer");
  world.unreadable = false;
  await look(2);
  assert.deepEqual(words((await view()).waiting), ["one"], "the conversation can be a moment behind");
  await look();
  const { waiting, aside } = await view();
  assert.deepEqual([waiting, aside.map(({ why }) => why), world.typed.length], [[], ["Handed over, but not seen in the conversation · check Terminal"], 1]);
});

test("What was typed before a restart is still only looked for", async () => {
  const first = stage();
  await first.add(1, "one");
  await first.look();
  first.queue.close();
  const { world, look, view } = stage({ folder: first.folder, world: first.world });
  await look(2);
  assert.deepEqual([words((await view()).waiting), world.typed.length], [["one"], 1]);
  world.read = ["one"];
  await look(1);
  assert.deepEqual([(await view()).waiting, world.typed.length], [[], 1]);
});

test("A refused hand-over stays editable, and a doubtful one is set aside for good", async () => {
  const refused = stage();
  refused.world.reply = async () => ({ code: 9, stdout: "", stderr: '{"error":{"kind":"status_mismatch"}}' });
  await refused.add(1, "one");
  await refused.look(2);
  const { waiting } = await refused.view();
  assert.deepEqual([waiting[0].handed, waiting[0].sending], [undefined, undefined]);
  assert.equal((await refused.queue.edit(waiting[0].id)).text, "one");
  const doubtful = stage();
  doubtful.world.reply = () => Promise.reject(Error("timed out"));
  await doubtful.add(1, "one");
  await doubtful.look();
  assert.deepEqual((await doubtful.view()).aside.map(({ why }) => why), ["May have been sent · check Terminal"]);
  assert.equal(doubtful.world.typed.length, 1);
});

test("Nothing is handed to a prompt, another conversation, or a singer who may not be sent to", async () => {
  for (const change of [(w) => (w.state = "blocked"), (w) => (w.path = "/made-up/two.jsonl"), (w) => (w.pid = 43), (w) => (w.allowed = false), (w) => (w.listed = false)]) {
    const { world, look, add } = stage();
    await add(1, "one");
    change(world);
    await look();
    assert.deepEqual(world.typed, [], String(change));
  }
});

test("A handed message whose conversation has gone is set aside, and the next one isn't sent after it", async () => {
  const { world, look, add, view } = stage();
  await add(1, "one");
  await look();
  world.pid = 43;
  await look();
  assert.deepEqual((await view()).aside.map(({ why }) => why), ["Handed to an earlier conversation · check Terminal"]);
  assert.equal(world.typed.length, 1);
});

test("A handed message is set aside when its singer starts again on the same conversation, whichever look comes first", async () => {
  for (const first of ["page", "server"]) {
    const { world, look, add, view, folder } = stage();
    await add(1, "one");
    await look();
    world.pid = 99;
    if (first === "page") await view();
    else await look();
    const { waiting, aside } = await view();
    assert.deepEqual([waiting, aside.map(({ why }) => why)], [[], ["Handed to an earlier conversation · check Terminal"]], first);
    assert.equal(JSON.parse(await readFile(join(folder, "queue.json"), "utf8")).queues[0].queue.aside.length, 1, "and that is saved");
    await look();
    assert.equal(world.typed.length, 1);
  }
});

test("Other programs, and a server where this is off, still wait for the turn to end", async () => {
  for (const options of [{ app: "codex" }, { native: [] }, { native: ["codex"], app: "codex" }]) {
    const { world, look, add } = stage(options);
    await add(1, "one");
    await look();
    assert.deepEqual(world.typed, []);
    Object.assign(world, { state: "idle", turn: 5 });
    await look();
    assert.deepEqual(world.typed, [["--if", "idle", "--", "t2", "one"]]);
  }
});

test("A Claude Code conversation shows which handed messages it has taken in, and each counts once", async () => {
  const at = Date.parse("2026-01-02T03:04:05Z");
  const line = (seconds, prompt, kind = "human") => JSON.stringify({ type: "attachment", uuid: "u" + seconds, timestamp: new Date(at + seconds * 1000).toISOString(), attachment: { type: "queued_command", prompt, origin: { kind } } });
  const typed = (seconds, content) => JSON.stringify({ type: "user", uuid: "t" + seconds, timestamp: new Date(at + seconds * 1000).toISOString(), origin: { kind: "human" }, message: { role: "user", content } });
  const waiting = JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: new Date(at + 2000).toISOString(), content: "still waiting" });
  const text = [line(-60, "yes"), waiting, line(1, "yes"), line(2, "from a machine", "agent"), typed(3, "first\nsecond part")].join("\n");
  const source = agentSource({
    address: "t2", name: "Wren", app: "claude-code", how: "claude", created: 1, pid: 2, session: "s", path: "/made-up/one.jsonl", sendEnabled: true,
    run: async () => ({ code: 0, stdout: "full\n" + text }),
  });
  const ask = (...list) => source.taken(list.map((one) => ({ text: one, at })));
  assert.deepEqual(await ask("yes", "yes", "still waiting", "from a machine"), [true, false, false, false]);
  // Two that waited together can come out as one. Part of a longer message is never one of them.
  assert.deepEqual(await ask("first", "second part"), [true, true]);
  assert.deepEqual(await ask("first", "first\nsecond part"), [false, true]);
  assert.deepEqual(await ask("second part"), [false]);
});
