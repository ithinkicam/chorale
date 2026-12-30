import { test } from "node:test";
import { settle } from "../../../shared/conversation/queue.js";
import assert from "node:assert/strict";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { liveApis } from "../../../scripts/phone-api.js";
import { coreWith, phoneQueue } from "../../../scripts/phone/queue.js";
import { temporary } from "../../tidy/temporary.js";

const jpeg = "data:image/jpeg;base64,/9j/2Q==";
const uuid = (n) => String(n).padStart(36, "0");

// A pretend singer in a pretend core. Nothing here reaches Herdr.
async function stage({ folder, world, ...options } = {}) {
  folder ??= join(temporary("phone-queue"), "queue");
  world ??= {
    now: 0, state: "working", turn: 4, pid: 42, address: "t2", path: "/made-up/one.jsonl", key: "aaaa1111",
    allowed: true, stop: null, sent: [], listed: true,
  };
  const about = () => ({
    address: world.address, name: "Wren", app: "claude-code", created: 1000, pid: world.pid,
    path: world.path, draftKey: world.key, allowed: world.allowed, june: world.june === true,
  });
  const source = { identity: about, lastStop: async () => world.stop };
  const queue = phoneQueue({
    folder,
    now: () => world.now,
    resolve: async () => (world.listed ? source : null),
    photos: async (text, images) => {
      if (world.photosFail) throw Error("No helper");
      return text + (images.length ? " [" + images.length + " pictures]" : "");
    },
    hc: async (args) => {
      if (args[0] === "get")
        return world.gone
          ? { code: 3, stdout: "", stderr: "" }
          : { code: 0, stdout: JSON.stringify({ state: "live", created_ms: 1000, foreground: { pid: world.pid }, status: { app: "claude-code", state: world.state }, status_ms: world.since, turn: world.turn }) };
      world.sent.push(args.at(-1));
      world.saved = JSON.parse(await readFile(join(folder, "queue.json"), "utf8"));
      world.typed?.();
      if (world.reply) return world.reply();
      world.state = "working";
      return { code: 0, stdout: JSON.stringify({ started: true, turn: world.turn }) };
    },
    ...options,
  });
  /** One look that gets as far as typing, and no further. */
  const type = () =>
    new Promise((done) => {
      world.typed = done;
      void queue.tick();
    });
  const look = async (times = 6) => {
    for (let i = 0; i < times; i++) {
      await queue.tick();
      world.now += 2500;
    }
  };
  const end = (state = "done") => Object.assign(world, { state, since: world.now, turn: world.turn + 1 });
  const turns = (state) => Object.assign(world, { state, since: world.now });
  const add = (n, text, images = []) => queue.add(source, { id: uuid(n), text, images, draftKey: world.key });
  const view = (snapshot = {}) => queue.view(source, { status: world.state, transcript: true, canSend: world.state !== "working", ...snapshot });
  const kept = async () => JSON.parse(await readFile(join(folder, "queue.json"), "utf8"));
  return { folder, world, source, queue, look, type, end, turns, add, view, kept };
}
const words = (list) => list.map((item) => item.text);
const whys = (list) => list.map((item) => item.why);

test("A phone message waits for the turn to end and goes once, in order", async () => {
  const { world, look, end, add, view } = await stage();
  await add(1, "one");
  await add(2, "two");
  await look();
  assert.deepEqual(world.sent, []);
  const { queue } = await view();
  assert.deepEqual([words(queue.waiting), queue.aside], [["one", "two"], []]);
  end();
  await look();
  assert.deepEqual(world.sent, ["one"]);
  end();
  await look();
  end();
  await look();
  assert.deepEqual(world.sent, ["one", "two"]);
  assert.deepEqual((await view()).queue.waiting, []);
});

test("The Mac's follow-up goes first, because the phone waits longer", async () => {
  const { world, end, add, queue } = await stage();
  await add(1, "from the phone");
  end();
  // The Mac looks twice a second, and needs a moment to read and type.
  for (; world.now < settle + 2000; world.now += 500) await queue.tick();
  assert.deepEqual(world.sent, []);
  // The Mac's message starts a turn, and the phone begins its wait again.
  world.state = "working";
  await queue.tick();
  end();
  for (const until = world.now + settle + 2000; world.now < until; world.now += 500) await queue.tick();
  assert.deepEqual(world.sent, []);
  for (const until = world.now + 3000; world.now < until; world.now += 500) await queue.tick();
  assert.deepEqual(world.sent, ["from the phone"]);
});

test("The same request twice, or its lost reply tried again, queues one message", async () => {
  const one = await stage();
  await Promise.all([one.add(1, "once"), one.add(1, "once")]);
  await one.add(1, "once");
  assert.deepEqual(words((await one.view()).queue.waiting), ["once"]);
  assert.deepEqual((await one.view()).queue.received, [uuid(1)]);
  one.queue.close();
  const again = await stage({ folder: one.folder, world: one.world });
  await again.add(1, "once");
  assert.deepEqual(words((await again.view()).queue.waiting), ["once"]);
  again.end();
  await again.look();
  await again.add(1, "once");
  again.end();
  await again.look();
  assert.deepEqual(again.world.sent, ["once"]);
});

test("Waiting messages survive a server restart, in a file only Cami's account can read", async () => {
  const one = await stage();
  await one.add(1, "still here", [jpeg]);
  assert.equal((await stat(one.folder)).mode & 0o777, 0o700);
  for (const name of await readdir(one.folder))
    assert.equal((await stat(join(one.folder, name))).mode & 0o777, 0o600, name);
  one.queue.close();
  const two = await stage({ folder: one.folder, world: one.world });
  two.end();
  await two.look();
  assert.deepEqual(two.world.sent, ["still here [1 pictures]"]);
  assert.deepEqual((await readdir(two.folder)).sort(), ["lock", "queue.json"]);
});

test("A restart in the middle of a send sets the message aside, never to go again", async () => {
  const one = await stage();
  await one.add(1, "one");
  await one.add(2, "two");
  one.end();
  one.world.reply = () => new Promise(() => {});
  await one.look(3);
  await one.type();
  assert.deepEqual(one.world.sent, ["one"]);
  // The file said so before a word was typed.
  assert.equal(one.world.saved.queues[0].queue.waiting[0].sending, true);
  one.queue.close();
  one.world.reply = null;
  const two = await stage({ folder: one.folder, world: one.world });
  await two.look();
  two.end();
  await two.look();
  assert.deepEqual(two.world.sent, ["one"]);
  assert.deepEqual(whys((await two.view()).queue.aside), ["May have been sent · check Terminal", "Held"]);
});

test("An uncertain send is set aside, and a refused one stays", async () => {
  for (const [reply, aside, waiting] of [
    [() => Promise.reject(Error("timed out")), ["May have been sent · check Terminal"], []],
    [async () => ({ code: 1, stdout: "", stderr: "" }), ["May have been sent · check Terminal"], []],
    [async () => ({ code: 9, stdout: "", stderr: '{"error":{"kind":"status_mismatch"}}' }), [], ["one"]],
  ]) {
    const { world, look, end, add, view } = await stage();
    await add(1, "one");
    end();
    world.reply = reply;
    await look(5);
    world.reply = null;
    const { queue } = await view();
    assert.deepEqual([whys(queue.aside), words(queue.waiting)], [aside, waiting]);
    if (aside.length) {
      await look(9);
      assert.equal(world.sent.length, 1);
    }
  }
});

test("Nothing goes after a usage stop, to a prompt, or once sending is switched off", async () => {
  const { world, look, end, add, view } = await stage();
  await add(1, "one");
  end();
  world.stop = { until: null };
  await look();
  assert.match((await view({ stop: { until: null } })).queue.note, /out of usage/);
  assert.equal((await view({ stop: { until: null } })).canQueue, false);
  world.stop = null;
  world.state = "blocked";
  await look();
  assert.deepEqual(world.sent, []);
  end();
  world.allowed = false;
  await look();
  assert.deepEqual(world.sent, []);
  assert.deepEqual(whys((await view()).queue.aside), ["Sending is off"]);
  assert.equal((await view()).canQueue, false);
  await assert.rejects(add(2, "two"), { status: 403 });
});

test("A new conversation, process or closed terminal sets messages aside and never redirects them", async () => {
  for (const [change, why] of [
    [{ path: "/made-up/two.jsonl", key: "bbbb2222" }, "New conversation"],
    [{ pid: 43, key: "bbbb2222" }, "New process"],
    [{ gone: true }, "Terminal closed"],
  ]) {
    const { world, look, end, add, view } = await stage();
    await add(1, "one");
    end();
    Object.assign(world, change);
    await look();
    assert.deepEqual([world.sent, whys((await view()).queue.aside)], [[], [why]]);
  }
});

test("What an earlier conversation held is shown in the new one", async () => {
  const { world, add, view, source, queue } = await stage();
  await add(1, "one");
  Object.assign(world, { path: "/made-up/two.jsonl", key: "bbbb2222" });
  assert.deepEqual(whys((await view()).queue.aside), ["From an earlier conversation"]);
  await assert.rejects(queue.add(source, { id: uuid(2), text: "late", images: [], draftKey: "aaaa1111" }), { status: 409 });
  await add(3, "new");
  assert.deepEqual(words((await view()).queue.waiting), ["new"]);
});

test("Messages for a singer who has gone are listed with their words until Cami removes them", async () => {
  const { world, look, add, queue } = await stage();
  await add(1, "one");
  assert.deepEqual(queue.list([{ address: "t2" }]), { counts: { t2: { waiting: 1, aside: 0 } }, unsent: [], problem: "" });
  world.gone = true;
  await look(2);
  const { unsent } = queue.list([]);
  assert.deepEqual([unsent[0].name, words(unsent[0].items), whys(unsent[0].items)], ["Wren", ["one"], ["Terminal closed"]]);
  assert.equal(await queue.remove(unsent[0].items[0].id), true);
  assert.deepEqual(queue.list([]).unsent, []);
});

test("June's messages stay with June, wherever she is and while she is away", async () => {
  const { world, add, queue, view } = await stage();
  world.june = true;
  await add(1, "for June");
  const away = await queue.view({ june: true }, { status: "Not running", running: false, address: null, transcript: false });
  assert.deepEqual(words(away.queue.waiting), ["for June"]);
  // Someone else has her old terminal.
  Object.assign(world, { june: false, key: "stranger" });
  assert.deepEqual(words((await view()).queue.waiting), []);
  assert.deepEqual(words((await view()).queue.aside), []);
  Object.assign(world, { june: true, key: "aaaa1111", address: "t9", pid: 77 });
  assert.deepEqual(whys((await view()).queue.aside), ["Terminal changed"]);
});

test("If June is now in another terminal, her message isn't typed into the old one", async () => {
  const { world, add, look, end, view } = await stage();
  world.june = true;
  await add(1, "for June");
  // The old terminal still answers, with the same process.
  world.address = "t9";
  end();
  await look();
  assert.deepEqual([world.sent, whys((await view()).queue.aside)], [[], ["Terminal changed"]]);
});

test("Edit keeps the server's copy until the page has it, and never touches one on its way", async () => {
  const { world, look, type, end, add, view, queue } = await stage();
  await add(1, "one", [jpeg]);
  await add(2, "two");
  const [first, second] = (await view()).queue.waiting;
  assert.deepEqual([first.photos, second.photos], [1, 0]);
  assert.deepEqual(await queue.edit(first.id), { text: "one", images: [jpeg] });
  // The reply was lost, so it is asked for again, on this page or another.
  assert.deepEqual(await queue.edit(first.id), { text: "one", images: [jpeg] });
  assert.deepEqual(whys((await view()).queue.aside), ["Taken back to edit"]);
  assert.equal(await queue.remove(first.id), true);
  assert.equal(await queue.remove(first.id), false);
  await assert.rejects(queue.edit(first.id), { status: 409 });
  end();
  world.reply = () => new Promise((done) => (world.finish = () => done({ code: 0, stdout: '{"started":true,"turn":5}' })));
  await look(3);
  await type();
  assert.equal((await view()).queue.waiting[0].sending, true);
  await assert.rejects(queue.edit(second.id), { status: 409 });
  await assert.rejects(queue.remove(second.id), { status: 409 });
  world.finish();
});

test("Cami's own Send waits for nothing, and a follow-up never overlaps it", async () => {
  const { world, look, end, add, source, queue } = await stage();
  await add(1, "one");
  end("idle");
  await look(3);
  let finish;
  const direct = queue.direct(source, () => new Promise((done) => (finish = () => done({ started: true, turn: world.turn }))));
  await look();
  assert.deepEqual(world.sent, []);
  finish();
  await direct;
  await look();
  assert.deepEqual(world.sent, [], "her turn hasn't ended");
  end();
  await look();
  assert.deepEqual(world.sent, ["one"]);
});

test("A Send that meets a follow-up on its way is refused", async () => {
  const { world, end, look, type, add, source, queue } = await stage();
  await add(1, "one");
  end();
  world.reply = () => new Promise(() => {});
  await look(3);
  await type();
  await assert.rejects(queue.direct(source, async () => assert.fail("sent")), { status: 409 });
});

test("Photos that can't be prepared set the message aside before anything is typed", async () => {
  const { world, end, look, add, view } = await stage();
  await add(1, "look", [jpeg]);
  end();
  world.photosFail = true;
  await look();
  assert.deepEqual([world.sent, whys((await view()).queue.aside)], [[], ["Image unavailable"]]);
});

test("A file that can't be read is left alone, and the phone says so", async () => {
  const one = await stage();
  await one.add(1, "one");
  one.queue.close();
  await writeFile(join(one.folder, "queue.json"), "{ damaged");
  const two = await stage({ folder: one.folder, world: one.world });
  assert.match(two.queue.list([]).problem, /can’t be read/);
  assert.equal((await two.view()).canQueue, false);
  await assert.rejects(two.add(2, "two"), { status: 503 });
  assert.equal(await readFile(join(one.folder, "queue.json"), "utf8"), "{ damaged");
});

test("A message that can't be saved isn't accepted, and one can't go unless the file can say so", async () => {
  const { world, end, look, add, view, folder } = await stage();
  await add(1, "one");
  const { chmod } = await import("node:fs/promises");
  await chmod(folder, 0o500);
  await assert.rejects(add(2, "two"), { status: 503 });
  assert.deepEqual(words((await view()).queue.waiting), ["one"]);
  end();
  await look();
  assert.deepEqual(world.sent, []);
  await chmod(folder, 0o700);
  await look();
  assert.deepEqual(world.sent, ["one"]);
});

test("Only one server can hold the messages", async () => {
  const one = await stage();
  await one.add(1, "one");
  const two = await stage({ folder: one.folder, world: one.world });
  assert.equal((await two.view()).canQueue, false);
  await assert.rejects(two.add(2, "two"), { status: 503 });
  one.end();
  await two.look();
  assert.deepEqual(one.world.sent, []);
  one.queue.close();
  await two.add(2, "two");
  assert.deepEqual(words((await two.view()).queue.waiting), ["one", "two"]);
});

test("Queue is offered only where a message could wait", async () => {
  const { world, view, add, end } = await stage();
  assert.equal((await view()).canQueue, true);
  assert.equal((await view({ transcript: false })).canQueue, false);
  assert.equal((await view({ canSend: true })).canQueue, false, "a singer who takes messages mid-turn is sent to");
  end("idle");
  assert.equal((await view()).canQueue, false);
  await add(1, "one");
  assert.equal((await view()).canQueue, true, "a second message must not overtake the first");
  world.state = "blocked";
  assert.equal((await view()).canQueue, true, "words can wait behind a request, and never answer it");
  assert.equal((await view({ stop: { until: null } })).canQueue, false);
});

test("Twenty messages can wait for one singer, and no more", async () => {
  const { add } = await stage();
  for (let i = 1; i <= 20; i++) await add(i, "m" + i);
  await assert.rejects(add(21, "too many"), { status: 429 });
});

// The same rules through the server's own doors.
async function doors(options = {}) {
  const s = await stage();
  const direct = [];
  const source = {
    ...s.source,
    read: async () => ({ name: "Wren", address: "t2", turns: [], status: s.world.state, draftKey: s.world.key, canSend: s.world.state !== "working", transcript: true }),
    send: async (text) => {
      if (s.world.turnedDown) throw s.world.turnedDown;
      direct.push(text);
      return { turn: s.world.turn };
    },
  };
  const make = () => liveApis({
    host: "test.example", login: "owner", queue: s.queue,
    source: { current: async () => source },
    directory: { list: async () => (s.world.unlisted ? [] : [{ address: "t2", name: "Wren", status: "working" }]), open: async (a) => (a === "t2" ? source : null) },
    ...options,
  });
  const world = { apis: make() };
  async function ask(url, data, headers = {}) {
    const req = Readable.from([Buffer.from(JSON.stringify(data ?? {}))]);
    Object.assign(req, { url, method: data ? "POST" : "GET", headers: {
      host: "test.example", "tailscale-user-login": "owner", origin: "https://test.example",
      "content-type": "application/json", "x-chorale": "1", ...headers } });
    const res = { status: 200, setHeader() {}, writeHead(n) { this.status = n; return this; }, end(body) { this.body = body; } };
    await (url.startsWith("/api/june") ? world.apis.june : world.apis.agents)(req, res);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
  }
  const message = async (n, text, extra) => ({
    key: (await ask("/api/agents/t2")).body.key, id: uuid(n), text, draftKey: s.world.key, queue: true, ...extra });
  return { ...s, ask, message, direct, restart: () => (world.apis = make()) };
}

test("The phone can queue, see, edit and remove through the server, for June too", async () => {
  const { ask, message, direct } = await doors();
  assert.equal((await ask("/api/agents/t2")).body.canQueue, true);
  assert.deepEqual((await ask("/api/agents/t2", await message(1, "one", { images: [jpeg] }))).body, { ok: true, queued: true });
  assert.equal((await ask("/api/june", await message(2, "two"))).status, 200);
  const { waiting } = (await ask("/api/june")).body.queue;
  assert.deepEqual([words(waiting), direct], [["one", "two"], []]);
  assert.deepEqual((await ask("/api/agents")).body.queue, { counts: { t2: { waiting: 2, aside: 0 } }, unsent: [], problem: "" });
  assert.deepEqual((await ask("/api/agents/queue", { edit: waiting[0].id })).body, { text: "one", images: [jpeg] });
  for (const { id } of waiting) assert.equal((await ask("/api/agents/queue", { remove: id })).status, 200);
  // Its reply may have been lost, so asking again is not an error.
  assert.equal((await ask("/api/agents/queue", { remove: waiting[0].id })).status, 200);
  assert.equal((await ask("/api/agents/queue", { edit: waiting[0].id })).status, 409);
  assert.deepEqual((await ask("/api/agents/t2")).body.queue.waiting, []);
});

test("A queued message is held to the same checks as a sent one", async () => {
  const { ask, message, queue, restart } = await doors();
  const good = await message(1, "one");
  for (const [change, status] of [
    [{ text: "/clear" }, 400], [{ text: "!ls" }, 400], [{ text: "a\u001b" }, 400], [{ text: " " }, 400],
    [{ text: "a".repeat(16001) }, 400], [{ images: ["file:///secret"] }, 400], [{ id: "short" }, 400],
    [{ answer: { request: "a".repeat(32), choice: 0 } }, 400], [{ draftKey: undefined }, 400], [{ draftKey: "other" }, 409], [{ key: "old" }, 409],
  ]) assert.equal((await ask("/api/agents/t2", { ...good, ...change })).status, status, JSON.stringify(change).slice(0, 60));
  for (const headers of [{ origin: "https://other.example" }, { "x-chorale": "" }, { "tailscale-user-login": "visitor" }]) {
    assert.equal((await ask("/api/agents/t2", good, headers)).status, 403);
    assert.equal((await ask("/api/agents/queue", { remove: "a.1" }, headers)).status, 403);
  }
  assert.equal((await ask("/api/agents/queue", { remove: 7 })).status, 400);
  assert.equal((await ask("/api/agents/queue")).status, 403);
  assert.deepEqual(queue.list([]).unsent, []);
  assert.equal((await ask("/api/agents/t2", good)).status, 200);
  assert.equal((await ask("/api/agents/t2", good)).status, 200, "a second try is confirmed");
  restart();
  const again = { ...good, key: (await ask("/api/agents/t2")).body.key };
  assert.equal((await ask("/api/agents/t2", again)).status, 200);
  assert.deepEqual(words((await ask("/api/agents/t2")).body.queue.waiting), ["one"]);
});

test("A page from before the queue still sends, and a server without one offers none", async () => {
  const { ask, message, direct, end } = await doors();
  end("idle");
  assert.equal((await ask("/api/agents/t2", await message(1, "hello", { queue: undefined }))).status, 200);
  assert.deepEqual(direct, ["hello"]);
  const bare = await doors({ queue: undefined });
  const { body } = await bare.ask("/api/agents/t2");
  assert.deepEqual([body.canQueue, body.queue], [undefined, undefined]);
  assert.equal((await bare.ask("/api/agents/t2", await bare.message(1, "x"))).status, 409);
  assert.equal((await bare.ask("/api/agents/queue", { remove: "a.1" })).status, 404);
});

test("A message that has waited twelve hours is set aside", async () => {
  const { world, look, end, add, view } = await stage();
  await add(1, "one");
  world.now += 12 * 3600000 + 1;
  end();
  await look();
  assert.deepEqual([world.sent, whys((await view()).queue.aside)], [[], ["Waited over 12 hours"]]);
});

test("The phone's list says whom it still holds a message for, until news of the next turn can arrive", async () => {
  const { world, queue, look, end, add, view } = await stage();
  assert.equal(queue.holds("t2"), false);
  await add(1, "one");
  assert.deepEqual([queue.holds("t2"), queue.holds("t9")], [true, false]);
  end();
  for (let i = 0; !world.sent.length && i < 40; i++) {
    await queue.tick();
    world.now += 500;
  }
  assert.deepEqual([world.sent, words((await view()).queue.waiting)], [["one"], []]);
  assert.equal(queue.holds("t2"), true);
  world.now += 2000;
  assert.equal(queue.holds("t2"), false);
  await add(2, "two");
  await queue.remove((await view()).queue.waiting[0].id);
  assert.equal(queue.holds("t2"), false);
  await add(3, "three");
  world.gone = true;
  await look(2);
  assert.deepEqual([queue.holds("t2"), whys((await view()).queue.aside)], [false, ["Terminal closed"]]);
});

const hours = (n) => n * 3600000;

test("Time a singer spends stopped on a request doesn't count toward the twelve hours", async () => {
  const { world, queue, look, end, turns, add, view, kept } = await stage();
  await add(1, "one");
  world.now = hours(4);
  turns("blocked");
  await queue.tick();
  world.now = hours(6);
  await add(2, "asked for later");
  // A request can say more about itself and still be the same one.
  turns("blocked");
  await queue.tick();
  const file = JSON.stringify(await kept());
  world.now = hours(15);
  await queue.tick();
  assert.equal(JSON.stringify(await kept()), file, "nothing is saved while nothing changes");
  assert.deepEqual(words((await view()).queue.waiting), ["one", "asked for later"]);
  turns("working");
  // Four hours so far for the first, and none for the second.
  world.now = hours(22);
  await queue.tick();
  assert.deepEqual(words((await view()).queue.waiting), ["one", "asked for later"]);
  end();
  await look();
  assert.deepEqual(world.sent, ["one"]);
  world.now = hours(27) + 60000;
  await queue.tick();
  assert.deepEqual(whys((await view()).queue.aside), ["Waited over 12 hours"]);
});

test("Time stopped on a request is remembered through a restart, even one it began or ended in", async () => {
  for (const [name, before, during] of [
    ["seen before", ["blocked"], []],
    ["ended while the server was off", ["blocked"], ["working"]],
    ["began while the server was off", [], ["blocked"]],
  ]) {
    const one = await stage();
    await one.add(1, "one");
    one.world.now = hours(1);
    before.forEach(one.turns);
    await one.queue.tick();
    one.queue.close();
    if (!before.length) one.turns(...during);
    one.world.now = hours(14);
    if (before.length) during.forEach(one.turns);
    const two = await stage({ folder: one.folder, world: one.world });
    await two.queue.tick();
    assert.deepEqual(words((await two.view()).queue.waiting), ["one"], name);
    two.end();
    await two.look();
    assert.deepEqual(two.world.sent, ["one"], name);
  }
});

test("Time an earlier program at the terminal spent stopped isn't credited to messages for the next one", async () => {
  const { world, queue, turns, add, view } = await stage();
  await add(1, "for the first");
  turns("blocked");
  await queue.tick();
  Object.assign(world, { pid: 43 });
  world.now = hours(1);
  turns("working");
  await add(2, "for the next");
  // Nobody looks until it too has stopped, eleven hours on.
  world.now = hours(12);
  turns("blocked");
  await queue.tick();
  world.now = hours(14);
  turns("working");
  await queue.tick();
  assert.deepEqual(words((await view()).queue.waiting), ["for the next"]);
  world.now = hours(15) + 1;
  await queue.tick();
  assert.deepEqual(whys((await view()).queue.aside), ["Terminal changed", "Waited over 12 hours"]);
});

test("A file from before stopped time was kept is still read, and all its time so far counts", async () => {
  const one = await stage();
  await one.add(1, "one");
  one.queue.close();
  const saved = await one.kept();
  assert.deepEqual([Object.keys(saved.queues[0]).includes("stopped"), Object.keys(saved.queues[0].queue.waiting[0]).includes("still")], [false, false]);
  one.world.now = hours(11);
  const two = await stage({ folder: one.folder, world: one.world });
  await two.queue.tick();
  assert.deepEqual(words((await two.view()).queue.waiting), ["one"]);
  two.world.now = hours(12) + 1;
  await two.queue.tick();
  assert.deepEqual(whys((await two.view()).queue.aside), ["Waited over 12 hours"]);
});

test("While the singer can't be seen, no message is set aside for its age", async () => {
  const { world, queue, add, view, turns } = await stage({ hc: async () => ({ code: 1, stdout: "", stderr: "" }) });
  await add(1, "one");
  turns("blocked");
  world.now = hours(13);
  await queue.tick();
  const { waiting, aside } = (await view()).queue;
  assert.deepEqual([words(waiting), aside], [["one"], []]);
});

test("Core is asked with a longer limit for a send, and its refusals keep their meaning", async () => {
  const asked = [];
  const hc = coreWith(async (file, args, options) => {
    asked.push([args[0], options.timeout]);
    throw Object.assign(Error("exit"), args[0] === "send" ? { code: 9, stderr: '{"error":{"kind":"blocked"}}' } : { code: null, killed: true });
  });
  assert.deepEqual(await hc(["send", "t1", "x"]), { code: 9, stdout: "", stderr: '{"error":{"kind":"blocked"}}' });
  await assert.rejects(hc(["get", "t1"]));
  assert.deepEqual(asked, [["send", 45000], ["get", 6000]]);
});

test("The phone's list is clear only when it can be read and holds nothing for a singer", async () => {
  const { queue, add, folder, world } = await stage();
  assert.equal(queue.clear("t2"), true);
  await add(1, "one");
  assert.deepEqual([queue.clear("t2"), queue.clear("t9")], [false, true]);
  await queue.edit((await queue.list([])).unsent[0].items[0].id);
  assert.deepEqual([queue.holds("t2"), queue.clear("t2")], [false, false], "One set aside still counts");
  const other = (await stage({ folder, world })).queue;
  assert.equal(other.clear("t9"), false, "Another server has the list");
  queue.close();
  await writeFile(join(folder, "queue.json"), "{");
  assert.equal((await stage({ folder, world })).queue.clear("t9"), false, "The list is damaged");
});

test("A queued send records only a proven landing and forgets it after two minutes", async () => {
  for (const [stdout, expected] of [
    ['{"started":true,"turn":5}', "started"],
    ['{"started":false,"turn":5}', "none"],
    ['{"started":null,"turn":5}', undefined],
    ["", undefined],
  ]) {
    const { world, add, end, look, view } = await stage();
    world.reply = () => {
      world.state = "working";
      return { code: 0, stdout };
    };
    await add(1, "one");
    const [item] = (await view()).queue.waiting;
    end();
    await look();
    assert.deepEqual(words((await view()).queue.waiting), []);
    const got = (await view()).queue.landed;
    if (expected) assert.deepEqual(got, { [item.id]: expected });
    else assert.equal(got, undefined);
    if (expected) {
      world.now += 120001;
      assert.equal((await view()).queue.landed, undefined);
    }
  }
});

test("A message queued during a request goes only after the request is settled and the turn ends", async () => {
  const { world, look, end, turns, add } = await stage();
  turns("blocked");
  await add(1, "one");
  await look();
  turns("working");
  await look();
  assert.deepEqual(world.sent, []);
  end();
  await look();
  assert.deepEqual(world.sent, ["one"]);
});

test("A Send that finds the singer has just begun waits its turn, only if the page can say so and nothing was typed", async () => {
  const { world, ask, message, direct } = await doors();
  world.state = "idle";
  const plain = await message(1, "one", { queue: undefined });
  world.turnedDown = Object.assign(Error("Wait for Wren"), { untyped: true });
  world.state = "working";
  assert.equal((await ask("/api/agents/t2", plain)).status, 503, "an older page would call it sent");
  assert.deepEqual((await ask("/api/agents/t2", { ...plain, id: uuid(2), orQueue: true })).body, { ok: true, queued: true });
  world.turnedDown = Error("No answer");
  assert.equal((await ask("/api/agents/t2", { ...plain, id: uuid(3), orQueue: true })).status, 503, "it may have been typed");
  const { queue } = (await ask("/api/agents/t2")).body;
  assert.deepEqual([words(queue.waiting), queue.received, direct], [["one"], [uuid(2)], []]);
});
