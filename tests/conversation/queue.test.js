import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, carry, enqueue, newQueue, takeBack } from "../../shared/conversation/queue.js";

const path = "/made-up/one.jsonl";
// A pretend singer. `state` and `turn` are what core reports.
function stage(...texts) {
  const world = { now: 0, state: "working", turn: 4, path, sent: [], stopped: false, images: true };
  const queue = newQueue();
  for (const text of texts) enqueue(queue, { text, images: [] }, path);
  const io = {
    now: () => world.now,
    resting: () => world.shown !== "working",
    look: async () => world.gone ? { gone: world.gone } : { state: world.state, turn: world.turn },
    read: async () => (world.path ? { path: world.path, items: [] } : null),
    stopped: () => world.stopped,
    available: async () => world.images,
    send: async (item, turn) => {
      world.sent.push(item.text);
      if (world.reply) return world.reply(item);
      world.state = "working";
      return { sent: true, started: true, turn };
    },
  };
  const look = async (times = 4) => {
    for (let i = 0; i < times; i++) {
      await advance(queue, io);
      world.now += 2400;
    }
  };
  const end = (state = "done") => Object.assign(world, { state, turn: world.turn + 1 });
  return { world, queue, io, look, end };
}
const words = (list) => list.map((item) => item.text);

test("A follow-up waits for the turn to end, then goes once", async () => {
  const { world, queue, look, end } = stage("line one\nline two");
  await look();
  assert.deepEqual(world.sent, []);
  end();
  await look(8);
  assert.deepEqual(world.sent, ["line one\nline two"]);
  assert.deepEqual([queue.waiting, queue.aside], [[], []]);
});

test("Several follow-ups go in order, each after the last one's own turn", async () => {
  const { world, look, end, queue } = stage("one", "two", "three");
  end("idle");
  await look();
  assert.deepEqual(world.sent, ["one"]);
  // Core can still show the old word for a moment. The turn hasn't moved.
  world.state = "done";
  await look();
  assert.deepEqual(world.sent, ["one"]);
  end();
  await look();
  end();
  await look();
  assert.deepEqual(world.sent, ["one", "two", "three"]);
  assert.equal(queue.waiting.length, 0);
});

test("A stop hook has four seconds to send the singer back to work", async () => {
  const { world, queue, io, end } = stage("one");
  const until = async (time) => {
    for (; world.now <= time; world.now += 500) await advance(queue, io);
  };
  end();
  await until(3500);
  assert.deepEqual(world.sent, []);
  world.state = "working";
  await until(6000);
  end();
  await until(10000);
  assert.deepEqual(world.sent, []);
  await until(10500);
  assert.deepEqual(world.sent, ["one"]);
});

test("A message can still be taken back while the queue waits", async () => {
  const { world, queue, look, end } = stage("one", "two");
  end();
  await look(1);
  assert.equal(takeBack(queue, queue.waiting[0].id).text, "one");
  await look();
  assert.deepEqual([world.sent, queue.waiting], [["two"], []]);
});

test("A short pause in the middle of work doesn't let a follow-up in", async () => {
  const { world, look, end } = stage("one");
  end();
  await look(1);
  world.state = "working";
  await look();
  end();
  await look(1);
  assert.deepEqual(world.sent, []);
  await look();
  assert.deepEqual(world.sent, ["one"]);
});

test("Nothing goes to a singer who is blocked, out of usage or can't be confirmed", async () => {
  for (const [change, note] of [
    [{ state: "blocked" }, ""],
    [{ state: "error" }, ""],
    [{ stopped: true }, "out of usage, so they go after your next message"],
    [{ path: null }, "can’t confirm the conversation yet"],
  ]) {
    const { world, queue, look, end } = stage("one");
    end();
    Object.assign(world, change);
    await look();
    assert.deepEqual([world.sent, words(queue.waiting), queue.note], [[], ["one"], note]);
    Object.assign(world, { state: "idle", stopped: false, path });
    await look();
    assert.deepEqual([world.sent, queue.note], [["one"], ""]);
  }
});

test("A new conversation, process or missing image sets follow-ups aside unsent", async () => {
  for (const [change, why] of [
    [{ path: "/made-up/two.jsonl" }, "New conversation"],
    [{ gone: "New process" }, "New process"],
    [{ gone: "Terminal closed" }, "Terminal closed"],
    [{ images: false }, "Image unavailable"],
  ]) {
    const { world, queue, look, end } = stage("one", "two");
    end();
    Object.assign(world, change);
    await look();
    Object.assign(world, { path, gone: null, images: true });
    await look();
    assert.deepEqual([world.sent, words(queue.aside), queue.aside[0].why], [[], ["one", "two"], why]);
  }
});

test("A follow-up that may have arrived is never sent again, and holds the rest", async () => {
  for (const reply of [() => ({ sent: false, unsure: true }), () => { throw Error("lost"); }]) {
    const { world, queue, look, end } = stage("one", "two");
    world.reply = reply;
    end();
    await look(8);
    assert.deepEqual(world.sent, ["one"]);
    assert.deepEqual(queue.aside.map((i) => [i.text, i.why]), [
      ["one", "May have been sent · check Terminal"],
      ["two", "Held"],
    ]);
  }
});

test("A send core refused, with nothing typed, stays queued for the next chance", async () => {
  const { world, queue, look, end } = stage("one");
  world.reply = () => ((world.state = "working"), (world.reply = null), { sent: false, unsure: false });
  end();
  await look();
  assert.deepEqual([world.sent, words(queue.waiting)], [["one"], ["one"]]);
  end();
  await look();
  assert.deepEqual([world.sent, queue.waiting], [["one", "one"], []]);
});

test("One queued for a new conversation survives the last one's send, whatever comes of it", async () => {
  for (const [result, aside] of [
    [{ sent: true, started: true, turn: 5 }, []],
    [{ sent: false, unsure: true }, [["old", "May have been sent · check Terminal"], ["new", "Held"]]],
    [null, [["old", "May have been sent · check Terminal"], ["new", "Held"]]],
  ]) {
    const { world, queue, look, end } = stage("old", "also old");
    world.reply = async () => {
      enqueue(queue, { text: "new", images: [] }, "/made-up/two.jsonl");
      if (!result) throw Error("lost");
      world.reply = null;
      return result;
    };
    end();
    await look(3);
    assert.deepEqual(world.sent, ["old"]);
    assert.deepEqual(queue.aside.map((i) => [i.text, i.why]), [["also old", "New conversation"], ...aside]);
    assert.deepEqual(words(queue.waiting), aside.length ? [] : ["new"]);
    if (aside.length) continue;
    Object.assign(end(), { path: "/made-up/two.jsonl" });
    await look();
    assert.deepEqual(world.sent, ["old", "new"]);
  }
});

test("A follow-up that starts no turn holds the ones behind it", async () => {
  const { world, queue, look, end } = stage("/quiet", "two");
  world.reply = () => ({ sent: true, started: false, turn: world.turn });
  end();
  await look(8);
  assert.deepEqual([world.sent, words(queue.aside)], [["/quiet"], ["two"]]);
});

test("A follow-up can be taken back until it is on its way", async () => {
  const { world, queue, io, look, end } = stage("one", "two");
  assert.equal(takeBack(queue, queue.waiting[0].id).text, "one");
  end();
  const read = io.read;
  io.read = async () => (takeBack(queue, queue.waiting[0]?.id), read());
  await look();
  assert.deepEqual([world.sent, queue.waiting], [[], []]);
  enqueue(queue, { text: "three", images: [] }, path);
  io.read = read;
  let taken;
  io.send = async (item) => ((taken = takeBack(queue, item.id)), { sent: true, started: true, turn: 9 });
  await look();
  assert.equal(taken, null);
  assert.equal(queue.waiting.length, 0);
});

test("Two looks at once send a follow-up only once", async () => {
  const { world, queue, io, look, end } = stage("one");
  end();
  await look(1);
  world.now += 4000;
  await Promise.all([advance(queue, io), advance(queue, io), advance(queue, io)]);
  assert.deepEqual(world.sent, ["one"]);
});

test("Follow-ups for an earlier conversation or view are set aside, not redirected", () => {
  const { queue } = stage("one");
  enqueue(queue, { text: "two", images: [] }, "/made-up/two.jsonl");
  assert.deepEqual([words(queue.aside), words(queue.waiting)], [["one"], ["two"]]);
  const next = newQueue();
  enqueue(next, { text: "here", images: [] }, path);
  queue.busy = true;
  assert.equal(carry(queue, next, "Moved"), false);
  queue.busy = false;
  assert.equal(carry(queue, next, "Moved"), true);
  assert.deepEqual([words(next.waiting), words(next.aside)], [["here"], ["one", "two"]]);
  assert.equal(new Set([...next.waiting, ...next.aside].map((i) => i.id)).size, 3);
  assert.deepEqual([queue.waiting, queue.aside], [[], []]);
});
