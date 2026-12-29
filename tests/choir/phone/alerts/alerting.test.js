import { test } from "node:test";
import assert from "node:assert/strict";
import { alerting } from "../../../../scripts/phone/alerts/alerting.js";
import { asBefore } from "../../../../scripts/phone/alerts/choices.js";
import { singerTurns } from "../../../../scripts/phone/alerts/turns.js";
import { pushStore } from "../../../../scripts/phone/alerts/push.js";
import { phone } from "./stand-in.js";
import { join } from "node:path";
import { temporary } from "../../../tidy/temporary.js";

const night = { from: "22:00", to: "07:00", zone: "America/New_York" };
const at = (text) => Date.parse(text + "-05:00");
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

/** Pretend singers, a pretend Herdr and phones that only write down what they get. */
function stage(phones = { a: asBefore }, start = "2026-12-23T15:00") {
  const world = { now: at(start), records: {}, got: [], words: {}, sentAt: {}, core: true, read: 0, to: null };
  let timers = [];
  const held = Object.fromEntries(Object.keys(phones).map((endpoint) => [endpoint, {}]));
  const store = {
    phones: () => Object.entries(phones).map(([endpoint, choices]) => ({ endpoint, choices, since: 0, held: held[endpoint] })),
    hold: async (endpoint, terminal, at) => {
      held[endpoint][terminal] = Math.max(at, held[endpoint][terminal] ?? 0);
    },
    release: async (endpoint, entries) => {
      if (!entries) held[endpoint] = {};
      else
        for (const [terminal, at] of Object.entries(entries))
          if (held[endpoint][terminal] <= at) delete held[endpoint][terminal];
      if (world.disk === false) throw Error("full");
    },
    send: async (payload, { to, topic }) => {
      world.to = to;
      for (const endpoint of Object.keys(phones)) if (to(endpoint)) world.got.push([endpoint, payload.body, payload.url, topic]);
    },
  };
  const get = async (address) => {
    if (!world.core) throw Error("Herdr is away");
    return world.records[address] ?? null;
  };
  const alerts = alerting({
    store, get, contact: "mailto:a@example.invalid", now: () => world.now,
    later: (go, ms) => timers.push({ at: world.now + ms, go }),
    words: async ({ terminal, rest }) => ({ text: ({ t1: "Wren", t2: "Rook", t3: "Lark" })[terminal] + rest, url: "./?view=live&agent=" + terminal }),
    began: async (record, since) => (world.read++, world.words[record.address]?.(since) ?? { asked: false, cut: false }),
    fromPhone: (address) => world.sentAt[address],
    shows: (endpoint, terminal) => world.screen?.[endpoint] === terminal,
  });
  const turns = singerTurns({ now: () => world.now, later: (go, ms) => timers.push({ at: world.now + ms, go }), finished: alerts.finished, holds: (address) => world.held === address });
  const pass = async (seconds) => {
    for (const end = world.now + seconds * 1000; world.now < end; ) {
      world.now += 500;
      const due = timers.filter((t) => t.at <= world.now);
      timers = timers.filter((t) => t.at > world.now);
      due.forEach((t) => t.go());
      await settle();
    }
  };
  const snapshot = () => turns.take(JSON.stringify({ seq: 1, terminals: Object.values(world.records) }));
  const status = async (address, state, extra = {}) => {
    const record = (world.records[address] ??= { address, state: "live", parent: null });
    Object.assign(record, { status: { app: "claude-code", state, ...extra }, status_ms: world.now });
    turns.take(JSON.stringify({ method: "event", params: { type: "status", terminal: address, data: { status: record.status, status_ms: record.status_ms } } }));
    if (state === "blocked") await alerts.needs({ terminal: address, app: "claude-code", rest: " needs your approval", at: world.now });
    await settle();
  };
  const asks = (address, time = world.now) => (world.words[address] = (since) => ({ asked: time >= since, cut: false }));
  const work = async (address, seconds = 20) => {
    await status(address, "working");
    await pass(seconds);
    await status(address, "done");
  };
  snapshot();
  return { world, alerts, turns, pass, status, asks, work, snapshot, got: () => world.got.map((g) => g[1]) };
}
const both = { ...asBefore, finishes: true };

test("A finished turn Cami began sends one alert with the singer's name and nothing else", async () => {
  const s = stage({ a: both, b: asBefore });
  s.asks("t1", s.world.now + 200);
  await s.work("t1");
  await s.pass(9);
  assert.deepEqual(s.world.got, []);
  await s.pass(2);
  assert.deepEqual(s.world.got, [["a", "Wren has finished", "./?view=live&agent=t1", "t1"]]);
  await s.pass(600);
  assert.equal(s.world.got.length, 1);
});

test("Finished turns that weren't Cami's stay quiet, and so does a singer another one started", async () => {
  const s = stage({ a: both });
  await s.work("t1");
  await s.pass(20);
  s.asks("t2", s.world.now - 60000);
  await s.work("t2");
  await s.pass(20);
  s.world.records.t3 = { address: "t3", state: "live", parent: "t1" };
  s.asks("t3", s.world.now + 200);
  await s.work("t3");
  await s.pass(20);
  assert.deepEqual(s.got(), []);
});

test("If Cami has already looked on the Mac, a finished turn stays quiet, unless she sent it from the phone", async () => {
  const s = stage({ a: both });
  for (const address of ["t1", "t2"]) {
    s.asks(address, s.world.now + 200);
    if (address === "t2") s.world.sentAt.t2 = s.world.now;
    await s.work(address);
    await s.pass(3);
    await s.status(address, "idle");
    await s.pass(20);
  }
  assert.deepEqual(s.got(), ["Rook has finished"]);
});

test("A singer sent back to work, or given the next message, hasn't finished yet", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  await s.work("t1");
  await s.pass(6);
  await s.work("t1");
  await s.pass(6);
  assert.deepEqual(s.got(), []);
  await s.pass(6);
  assert.deepEqual(s.got(), ["Wren has finished"]);
});

test("A singer who rests, works and rests again within ten seconds is told of once, after the last rest", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  await s.work("t1");
  await s.pass(4);
  await s.work("t1", 2);
  await s.pass(9);
  assert.deepEqual(s.got(), []);
  await s.pass(2);
  assert.deepEqual(s.got(), ["Wren has finished"]);
  await s.pass(60);
  assert.equal(s.world.got.length, 1);
});

test("While a message still waits for a singer, it hasn't finished, and the last turn gives one alert", async () => {
  const s = stage({ a: both });
  s.world.held = "t1";
  for (const address of ["t1", "t2"]) {
    s.asks(address, s.world.now + 200);
    await s.work(address);
  }
  await s.pass(30);
  assert.deepEqual(s.got(), ["Rook has finished"]);
  await s.status("t1", "working");
  s.world.held = null;
  await s.pass(30);
  assert.equal(s.world.got.length, 1);
  await s.status("t1", "done");
  await s.pass(9);
  assert.equal(s.world.got.length, 1);
  await s.pass(60);
  assert.deepEqual(s.got(), ["Rook has finished", "Wren has finished"]);
});

test("If the waiting message is removed or set aside, the finished alert still comes", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  s.world.held = "t1";
  await s.work("t1");
  await s.pass(30);
  assert.deepEqual(s.got(), []);
  s.world.held = null;
  await s.pass(3);
  assert.deepEqual(s.got(), ["Wren has finished"]);
  await s.pass(60);
  assert.equal(s.world.got.length, 1);
});

test("A message that can't go holds the finished alert for a minute, and each turn still gives one at most", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  s.world.held = "t1";
  await s.work("t1");
  await s.pass(55);
  assert.deepEqual(s.got(), []);
  await s.pass(10);
  assert.deepEqual(s.got(), ["Wren has finished"]);
  // More news of the same rest, an hour of waiting, or looking at it says nothing new.
  s.snapshot();
  await s.status("t1", "done");
  await s.pass(3600);
  await s.status("t1", "idle");
  await s.pass(3600);
  assert.equal(s.world.got.length, 1);
  // The message goes at last, and the turn it starts has an end of its own.
  s.world.sentAt.t1 = s.world.now;
  s.world.held = null;
  await s.work("t1");
  await s.pass(3600);
  assert.deepEqual(s.got(), ["Wren has finished", "Wren has finished"]);
});

test("A message that goes just as its minute ends gives one alert, for the turn it starts", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  s.world.held = "t1";
  await s.work("t1");
  await s.pass(59);
  // Herdr knows it is working before its news arrives.
  s.world.sentAt.t1 = s.world.now;
  s.world.records.t1.status = { app: "claude-code", state: "working" };
  await s.pass(3);
  assert.deepEqual(s.got(), []);
  s.world.held = null;
  await s.work("t1");
  await s.pass(60);
  assert.deepEqual(s.got(), ["Wren has finished"]);
});

test("A singer finishing on one phone's screen is told only to the other phones", async () => {
  const s = stage({ a: both, b: both });
  s.world.screen = { a: "t1" };
  for (const address of ["t1", "t2"]) {
    s.asks(address, s.world.now + 200);
    await s.work(address);
  }
  await s.pass(30);
  const told = (phone) => s.world.got.filter(([to]) => to === phone).map(([, body]) => body);
  assert.deepEqual([told("a"), told("b").sort()], [["Rook has finished"], ["Rook has finished", "Wren has finished"]]);
  // It has left the screen before the next turn's alert is due.
  await s.status("t1", "working");
  s.asks("t1");
  await s.pass(20);
  await s.status("t1", "done");
  await s.pass(5);
  s.world.screen = {};
  await s.pass(10);
  assert.deepEqual(told("a"), ["Rook has finished", "Wren has finished"]);
});

test("A request comes even when that conversation is on the screen", async () => {
  const s = stage({ a: both });
  s.world.screen = { a: "t1" };
  await s.status("t1", "blocked");
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
});

test("A pause for a request is part of the same turn", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  await s.status("t1", "working");
  await s.pass(30);
  await s.status("t1", "blocked");
  await s.pass(300);
  await s.work("t1");
  await s.pass(20);
  assert.deepEqual(s.got(), ["Wren needs your approval", "Wren has finished"]);
});

test("A turn that was stopped, ran out of usage, or can't be read says nothing", async () => {
  const s = stage({ a: both });
  s.world.words.t1 = () => ({ asked: true, cut: true });
  s.world.words.t2 = () => { throw Error("unreadable"); };
  for (const address of ["t1", "t2"]) await s.work(address);
  await s.pass(20);
  s.asks("t3", s.world.now);
  await s.work("t3");
  s.world.core = false;
  await s.pass(20);
  assert.deepEqual(s.got(), []);
});

test("No transcript is read for finished turns unless a phone wants them now", async () => {
  const s = stage({ a: asBefore, b: { ...both, quiet: night } }, "2026-12-23T23:00");
  s.asks("t1", s.world.now + 200);
  await s.work("t1");
  await s.pass(20);
  assert.deepEqual([s.got(), s.world.read], [[], 0]);
});

test("A turn that ended while Herdr's news was away is still noticed", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  await s.status("t1", "working");
  await s.pass(10);
  Object.assign(s.world.records.t1, { status: { app: "claude-code", state: "done" }, status_ms: s.world.now });
  s.snapshot();
  await s.pass(20);
  assert.deepEqual(s.got(), ["Wren has finished"]);
});

test("Each phone gets requests as it chose, and an older one as always", async () => {
  const s = stage({ old: asBefore, off: { ...both, needs: false }, quiet: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  await s.status("t1", "blocked");
  assert.deepEqual(s.world.got.map((g) => g[0]), ["old"]);
});

test("Requests still waiting when quiet hours end come as one alert", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T21:00");
  await s.status("t3", "blocked");
  assert.equal(s.world.got.length, 1);
  s.world.now = at("2026-12-23T23:00");
  await s.status("t1", "blocked", { kind: "permission", msg: "Run the made-up check?" });
  await s.status("t2", "blocked", { kind: "question" });
  s.world.now = at("2026-12-24T06:59");
  await s.alerts.tick(s.turns);
  assert.equal(s.world.got.length, 1);
  s.world.now = at("2026-12-24T07:00");
  await s.alerts.tick(s.turns);
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.world.got.slice(1), [["a", "2 singers need you", "./", "waiting"]]);
});

test("One request left in the morning reads as it would have, and an answered one is dropped", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  await s.status("t1", "blocked", { kind: "permission", msg: "Run the made-up check?" });
  await s.status("t2", "blocked");
  await s.pass(60);
  await s.status("t2", "working");
  // Closed without a word from Herdr's news.
  await s.status("t3", "blocked");
  s.world.records.t3 = null;
  s.world.now = at("2026-12-24T07:00");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.world.got, [["a", "Wren needs your approval: Run the made-up check?", "./?view=live&agent=t1", "t1"]]);
});

test("Nothing waiting in the morning means no alert, then or later", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  s.world.now = at("2026-12-24T07:00");
  await s.alerts.tick(s.turns);
  s.world.now = at("2026-12-24T09:00");
  await s.status("t1", "blocked");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
});

test("The morning alert waits for Herdr, survives a restart, and never repeats if the disk is full", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  await s.status("t1", "blocked");
  s.world.now = at("2026-12-24T08:00");
  const fresh = singerTurns({ now: () => s.world.now, later() {}, finished() {} });
  await s.alerts.tick(fresh);
  s.world.core = false;
  fresh.take(JSON.stringify({ terminals: Object.values(s.world.records) }));
  await s.alerts.tick(fresh);
  assert.deepEqual(s.got(), []);
  s.world.core = true;
  s.world.disk = false;
  await s.alerts.tick(fresh);
  await s.alerts.tick(fresh);
  assert.deepEqual(s.got(), ["Wren needs you"]);
});

test("Whether a phone wants an alert is asked again for every try", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T21:59");
  await s.status("t1", "blocked");
  assert.equal(s.world.to("a"), true);
  s.world.now = at("2026-12-23T22:00");
  assert.equal(s.world.to("a"), false);
});

test("A request left open for days is told after its own night only", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  await s.status("t1", "blocked");
  for (const day of ["24", "25"]) {
    s.world.now = at(`2026-12-${day}T07:00`);
    await s.alerts.tick(s.turns);
  }
  assert.deepEqual(s.got(), ["Wren needs you"]);
});

test("A request replaced by a newer one is left to the newer one's own alert", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T23:00");
  await s.status("t1", "blocked");
  s.world.now = at("2026-12-24T07:00");
  // Herdr already has the new request, and its news is still on the way.
  s.world.records.t1 = { ...s.world.records.t1, status_ms: s.world.now };
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), []);
  await s.status("t1", "working");
  await s.status("t1", "blocked");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
});

test("A new request just after quiet hours isn't mistaken for a repeat of one held back", async () => {
  const s = stage({ quiet: { ...asBefore, quiet: night }, always: asBefore }, "2026-12-24T06:59");
  await s.status("t1", "blocked");
  await s.status("t1", "working");
  await s.pass(80);
  await s.status("t1", "blocked");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.world.got.map((g) => g[0]), ["always", "quiet"]);
});

test("The same singer still buzzes a phone at most once in two minutes", async () => {
  const s = stage();
  for (const seconds of [60, 61, 1]) {
    await s.status("t1", "blocked");
    await s.status("t1", "working");
    await s.pass(seconds);
  }
  assert.equal(s.world.got.length, 2);
});

test("The clocks changing in the night don't move the morning alert", async () => {
  for (const [asked, morning] of [["2027-03-13T23:30-05:00", "2027-03-14T07:00-04:00"], ["2026-10-31T22:30-04:00", "2026-11-01T07:00-05:00"]]) {
    const s = stage({ a: { ...asBefore, quiet: night } });
    s.world.now = Date.parse(asked);
    await s.status("t1", "blocked");
    s.world.now = Date.parse(morning) - 1000;
    await s.alerts.tick(s.turns);
    assert.deepEqual(s.got(), []);
    s.world.now += 1000;
    for (let i = 0; i < 3; i++, s.world.now += 24 * 3600000) await s.alerts.tick(s.turns);
    assert.deepEqual(s.got(), ["Wren needs you"], asked);
  }
});

test("A request that came in the night while the server was off is still told", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-24T03:00");
  s.world.records.t1 = { address: "t1", state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: s.world.now };
  s.world.now += 3600000;
  s.snapshot();
  await s.alerts.tick(s.turns);
  s.world.now = at("2026-12-24T07:00");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), ["Wren needs you"]);
});

test("A request that says more about itself is still the same request", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-24T06:59");
  await s.status("t1", "blocked");
  s.world.now = at("2026-12-24T07:00");
  Object.assign(s.world.records.t1, { status: { app: "claude-code", state: "blocked", msg: "Run the made-up check?" }, status_ms: s.world.now });
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), []);
  s.snapshot();
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), ["Wren needs you: Run the made-up check?"]);
});

test("A program that closed partway through never finishes", async () => {
  const s = stage({ a: both });
  s.asks("t1", s.world.now + 200);
  s.world.sentAt.t1 = s.world.now + 200;
  await s.status("t1", "working");
  await s.pass(5);
  s.world.records.t1.status = null;
  s.turns.take(JSON.stringify({ method: "event", params: { type: "status", terminal: "t1", data: { status: null, status_ms: s.world.now } } }));
  await s.pass(600);
  await s.status("t1", "idle");
  await s.pass(20);
  assert.deepEqual(s.got(), []);
});

/** The real store, with a push service that answers as told. */
async function bedtime(answers, change = async () => {}) {
  const dir = temporary("chorale-bedtime"), { sub } = phone(), sent = [];
  const world = { now: at("2026-12-23T21:59") + 40000 };
  const asked = world.now, record = { address: "t1", state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: asked };
  let store = await pushStore(dir);
  await store.add(sub);
  await store.choose(sub.endpoint, { ...asBefore, quiet: night }, at("2026-12-23T12:00"));
  const make = (kept) => alerting({
    store: { ...kept, phones: kept.phones, send: (payload, options) => kept.send(payload, { ...options,
      fetch: async () => { const status = answers.shift() ?? 201; if (status === 201) sent.push(payload.body); return { status }; },
      wait: async () => { world.now += 40000; } }) },
    words: async ({ rest }) => ({ text: "Wren" + rest, url: "./" }), get: async () => record, began: async () => ({}), contact: "mailto:a@example.invalid", now: () => world.now });
  await make(store).needs({ terminal: "t1", app: "claude-code", rest: " needs you", at: asked });
  await change(store, sub, world);
  // The server restarts overnight.
  store = await pushStore(dir);
  world.now = at("2026-12-24T07:00");
  const later = make(store), turns = { waiting: () => [{ terminal: "t1", at: asked, latest: asked }] };
  await later.tick(turns);
  await later.tick(turns);
  return sent;
}

test("A request whose retry ran into quiet hours is told once in the morning", async () => {
  assert.deepEqual(await bedtime([503]), ["Wren needs you"]);
  // One that got through before bedtime isn't told again.
  assert.deepEqual(await bedtime([201]), ["Wren needs you"]);
});

test("Saving other hours in the night keeps what was held, and no longer wanting requests drops it", async () => {
  const london = { ...night, zone: "Europe/London" };
  assert.deepEqual(await bedtime([503], (store, { endpoint }) => store.choose(endpoint, { ...asBefore, quiet: london }, at("2026-12-24T04:00"))), ["Wren needs you"]);
  assert.deepEqual(await bedtime([503], (store, { endpoint }) => store.choose(endpoint, { ...asBefore, needs: false, quiet: night }, at("2026-12-24T04:00"))), []);
});

test("When several singers need Cami at once, the first alerts right away and the rest come together", async () => {
  const s = stage();
  await s.status("t1", "blocked", { kind: "permission", msg: "Run the check?" });
  await s.pass(2);
  await s.status("t2", "blocked", { kind: "question" });
  await s.pass(2);
  await s.status("t3", "blocked");
  assert.deepEqual(s.world.got, [["a", "Wren needs your approval", "./?view=live&agent=t1", "t1"]]);
  await s.pass(5);
  assert.equal(s.world.got.length, 1);
  await s.pass(2);
  assert.deepEqual(s.world.got, [
    ["a", "Wren needs your approval", "./?view=live&agent=t1", "t1"],
    ["a", "2 singers need you", "./", "waiting-1"],
  ]);
  await s.pass(60);
  assert.equal(s.world.got.length, 2);
});

test("A single singer waiting after the first gets its own full alert when the ten seconds end", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.pass(3);
  await s.status("t2", "blocked", { kind: "question", msg: "Which draft?" });
  assert.equal(s.world.got.length, 1);
  await s.pass(8);
  assert.deepEqual(s.world.got, [
    ["a", "Wren needs your approval", "./?view=live&agent=t1", "t1"],
    ["a", "Rook has a question: Which draft?", "./?view=live&agent=t2", "t2"],
  ]);
});

test("A request queued in a burst that is answered before flush sends nothing, and a new one later alerts right away", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.pass(2);
  await s.status("t2", "blocked");
  await s.pass(2);
  await s.status("t2", "working");
  await s.pass(7);
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
  // Because Rook's held alert was never sent, asking again after the burst alerts immediately.
  await s.status("t2", "blocked");
  assert.deepEqual(s.got(), ["Wren needs your approval", "Rook needs your approval"]);
});

test("A queued request that is answered and arrives again inside the burst alerts once with its newest wording", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.pass(2);
  await s.status("t2", "blocked", { kind: "permission", msg: "Old prompt" });
  await s.pass(2);
  await s.status("t2", "working");
  await s.pass(2);
  await s.status("t2", "blocked", { kind: "question", msg: "New question" });
  assert.equal(s.world.got.length, 1);
  await s.pass(5);
  assert.deepEqual(s.got(), ["Wren needs your approval", "Rook has a question: New question"]);
});

test("Herdr failing during flush never drops a queued request", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.pass(2);
  await s.status("t2", "blocked");
  s.world.core = false;
  await s.pass(9);
  assert.deepEqual(s.got(), ["Wren needs your approval", "Rook needs your approval"]);
});

test("Quiet hours starting during a burst holds the queued requests instead of dropping or sending them", async () => {
  const s = stage({ a: { ...asBefore, quiet: night } }, "2026-12-23T21:59");
  s.world.now += 55000;
  await s.status("t1", "blocked");
  await s.pass(2);
  await s.status("t2", "blocked");
  await s.pass(9);
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
  s.world.now = at("2026-12-24T07:00");
  await s.alerts.tick(s.turns);
  assert.deepEqual(s.got(), ["Wren needs your approval", "Rook needs you"]);
});

test("Each phone tracks its own burst window independently", async () => {
  const s = stage({ a: asBefore, b: { ...asBefore, quiet: night } }, "2026-12-24T06:59");
  s.world.now += 55000;
  await s.status("t1", "blocked");
  await s.pass(6);
  // Phone b is now awake with no burst of its own; phone a is still inside t1's ten seconds.
  await s.status("t2", "blocked", { kind: "permission" });
  assert.deepEqual(s.world.got.map(([to, body]) => [to, body]), [
    ["a", "Wren needs your approval"],
    ["b", "Rook needs your approval"],
  ]);
  await s.pass(5);
  assert.deepEqual(s.world.got.map(([to, body]) => [to, body]), [
    ["a", "Wren needs your approval"],
    ["b", "Rook needs your approval"],
    ["a", "Rook needs your approval"],
  ]);
});

test("A request arriving after the burst deadline by the clock but before its timer joins it instead of losing queued requests", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.pass(2);
  await s.status("t2", "blocked");
  // Jump the clock past the 10-second deadline without running timers.
  s.world.now += 20000;
  await s.status("t3", "blocked");
  assert.deepEqual(s.got(), ["Wren needs your approval"]);
  // Now let the burst's timer fire.
  await s.pass(1);
  assert.deepEqual(s.got(), ["Wren needs your approval", "2 singers need you"]);
});

test("A restart inside the ten-second burst loses no waiting request, and never sends one twice after flush", async () => {
  const dir = join(temporary("chorale-calm-restart"), "push");
  const device = phone("https://web.push.apple.com/a");
  const world = { now: at("2026-12-23T15:00"), records: {}, sent: [] };
  const make = (store) => {
    const timers = [];
    const alerts = alerting({
      store,
      contact: "mailto:a@example.invalid",
      now: () => world.now,
      later: (go, ms) => timers.push({ at: world.now + ms, go }),
      words: async ({ terminal, rest }) => ({ text: ({ t1: "Wren", t2: "Rook" })[terminal] + rest, url: "./?view=live&agent=" + terminal }),
      get: async (address) => world.records[address] ?? null,
      began: async () => ({ asked: false, cut: false }),
    });
    const pass = async (seconds) => {
      for (const end = world.now + seconds * 1000; world.now < end; ) {
        world.now += 500;
        const due = timers.filter((t) => t.at <= world.now);
        for (const t of due) {
          timers.splice(timers.indexOf(t), 1);
          t.go();
        }
        await settle();
      }
    };
    return { alerts, pass };
  };
  let store = await pushStore(dir);
  await store.add(device.sub);
  // Default phone (never saved choices.json before).
  const origSend = store.send.bind(store);
  store.send = (payload, opts) => {
    world.sent.push(payload.body);
    return origSend(payload, { ...opts, fetch: async () => ({ status: 201 }) });
  };
  const first = make(store);
  const block = async (address) => {
    const rec = { address, state: "live", status: { app: "claude-code", state: "blocked", kind: "permission" }, status_ms: world.now };
    world.records[address] = rec;
    await first.alerts.needs({ terminal: address, app: "claude-code", rest: " needs your approval", at: world.now });
  };
  await block("t1");
  world.now += 2000;
  await block("t2");
  const t2At = world.now;
  assert.deepEqual(world.sent, ["Wren needs your approval"]);

  // Simulate restart inside the 10-second window.
  let restarted = await pushStore(dir);
  const origRestartSend = restarted.send.bind(restarted);
  restarted.send = (payload, opts) => {
    world.sent.push(payload.body);
    return origRestartSend(payload, { ...opts, fetch: async () => ({ status: 201 }) });
  };
  const second = make(restarted);
  await second.alerts.tick({ waiting: () => [{ terminal: "t2", at: t2At, latest: t2At }] });
  assert.deepEqual(world.sent, ["Wren needs your approval", "Rook needs your approval"]);

  // A second tick or another restart does not send it again.
  await second.alerts.tick({ waiting: () => [{ terminal: "t2", at: t2At, latest: t2At }] });
  assert.deepEqual(world.sent, ["Wren needs your approval", "Rook needs your approval"]);

  // Now verify normal flush clears held so a later restart does not re-send.
  world.now += 130000;
  await block("t1");
  world.now += 2000;
  world.records.t2 = { address: "t2", state: "live", status: { app: "claude-code", state: "blocked", kind: "permission" }, status_ms: world.now };
  const t2Later = world.now;
  await second.alerts.needs({ terminal: "t2", app: "claude-code", rest: " needs your approval", at: world.now });
  await second.pass(11);
  assert.equal(world.sent.filter((b) => b.startsWith("Rook")).length, 2);

  const third = await pushStore(dir);
  third.send = async (payload) => { world.sent.push(payload.body); };
  await make(third).alerts.tick({ waiting: () => [{ terminal: "t2", at: t2Later, latest: t2Later }] });
  assert.equal(world.sent.filter((b) => b.startsWith("Rook")).length, 2);
});

test("Flush asks Herdr about all waiting singers together", async () => {
  const world = { now: at("2026-12-23T15:00"), got: [], active: 0, maxActive: 0, records: {} };
  const resolvers = [];
  const timers = [];
  const store = {
    phones: () => [{ endpoint: "a", choices: asBefore, since: 0, held: {} }],
    hold: async () => {},
    release: async () => {},
    send: async (payload, { to }) => { if (to("a")) world.got.push(payload.body); },
  };
  const alerts = alerting({
    store,
    contact: "mailto:a@example.invalid",
    now: () => world.now,
    later: (go, ms) => timers.push({ at: world.now + ms, go }),
    words: async ({ terminal, rest }) => ({ text: terminal + rest, url: "./" }),
    get: (address) => {
      world.active++;
      world.maxActive = Math.max(world.maxActive, world.active);
      return new Promise((resolve) => {
        resolvers.push(() => {
          world.active--;
          resolve(world.records[address]);
        });
      });
    },
    began: async () => ({ asked: false, cut: false }),
  });
  for (const address of ["t1", "t2", "t3"]) {
    world.records[address] = { address, state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: world.now };
    await alerts.needs({ terminal: address, app: "claude-code", rest: " needs you", at: world.now });
  }
  assert.equal(world.got.length, 1);
  timers.shift().go();
  await settle();
  assert.equal(world.maxActive, 2, "t2 and t3 should be checked concurrently");
  for (const done of resolvers) done();
  await settle();
  assert.deepEqual(world.got, ["t1 needs you", "2 singers need you"]);
});

test("Separate bursts use distinct topics so an earlier group alert is not replaced", async () => {
  const s = stage();
  await s.status("t1", "blocked");
  await s.status("t2", "blocked");
  await s.status("t3", "blocked");
  await s.pass(11);
  await s.pass(130);
  await s.status("t1", "blocked");
  await s.status("t2", "blocked");
  await s.status("t3", "blocked");
  await s.pass(11);
  const groups = s.world.got.filter(([, body]) => body === "2 singers need you").map(([, , , topic]) => topic);
  assert.equal(groups.length, 2);
  assert.notEqual(groups[0], groups[1]);
});

test("A singer that asks again while flush waits on Herdr alerts only once", async () => {
  const world = { now: at("2026-12-23T15:00"), got: [], records: {} };
  const resolvers = [];
  const timers = [];
  const store = {
    phones: () => [{ endpoint: "a", choices: asBefore, since: 0, held: {} }],
    hold: async () => {},
    release: async () => {},
    send: async (payload, { to }) => { if (to("a")) world.got.push(payload.body); },
  };
  const alerts = alerting({
    store,
    contact: "mailto:a@example.invalid",
    now: () => world.now,
    later: (go, ms) => timers.push({ at: world.now + ms, go }),
    words: async ({ terminal, rest }) => ({ text: terminal + rest, url: "./" }),
    get: (address) => new Promise((resolve) => resolvers.push(() => resolve(world.records[address]))),
    began: async () => ({ asked: false, cut: false }),
  });
  for (const address of ["t1", "t2"]) {
    world.records[address] = { address, state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: world.now };
    await alerts.needs({ terminal: address, app: "claude-code", rest: " needs you", at: world.now });
  }
  timers.shift().go();
  await settle();
  // t2 asks again while flush is awaiting get("t2").
  world.now += 1000;
  world.records.t2 = { address: "t2", state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: world.now };
  await alerts.needs({ terminal: "t2", app: "claude-code", rest: " needs you", at: world.now });
  for (const done of resolvers) done();
  await settle();
  while (timers.length) {
    timers.shift().go();
    await settle();
    while (resolvers.length) resolvers.shift()();
    await settle();
  }
  assert.deepEqual(world.got, ["t1 needs you", "t2 needs you"]);
});

test("A group alert retry is skipped if all waiting singers were answered meanwhile", async () => {
  const dir = join(temporary("chorale-calm-retry"), "push");
  const device = phone("https://web.push.apple.com/a");
  const store = await pushStore(dir);
  await store.add(device.sub);
  const world = { now: at("2026-12-23T15:00"), records: {}, tries: 0 };
  let groupDone;
  const flushed = new Promise((resolve) => (groupDone = resolve));
  const origSend = store.send.bind(store);
  store.send = (payload, opts) =>
    origSend(payload, {
      ...opts,
      wait: async () => {
        // Both singers are answered before retry fires.
        world.records.t2.status.state = "working";
        world.records.t3.status.state = "working";
      },
      fetch: async () => {
        world.tries++;
        return { status: world.tries === 1 ? 201 : 503 };
      },
    }).then((result) => {
      if (payload.body === "2 singers need you") groupDone();
      return result;
    });
  const timers = [];
  const alerts = alerting({
    store,
    contact: "mailto:a@example.invalid",
    now: () => world.now,
    later: (go, ms) => timers.push({ at: world.now + ms, go }),
    words: async ({ terminal, rest }) => ({ text: terminal + rest, url: "./" }),
    get: async (address) => world.records[address] ?? null,
    began: async () => ({ asked: false, cut: false }),
  });
  for (const address of ["t1", "t2", "t3"]) {
    world.records[address] = { address, state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: world.now };
    await alerts.needs({ terminal: address, app: "claude-code", rest: " needs you", at: world.now });
  }
  timers.shift().go();
  await flushed;
  // Try 1 = t1 (201). Try 2 = group (503). Retry must NOT fire (tries stays 2).
  assert.equal(world.tries, 2);
});

/** Three singers ask one phone, with requests written down as the real server does. */
function crowd() {
  const world = { now: at("2026-12-23T15:00"), got: [], held: {}, stuck: () => false, slow: null, timers: [], records: {} };
  const store = {
    phones: () => [{ endpoint: "a", choices: asBefore, since: 0, held: { ...world.held } }],
    hold: async (_, terminal, when) => { world.held[terminal] = when; },
    release: async (_, entries) => { for (const terminal of Object.keys(entries)) delete world.held[terminal]; },
    send: async ({ body }, { to }) => {
      if (to("a")) world.got.push(body);
      if (world.stuck(body)) await new Promise(() => {});
    },
  };
  const alerts = alerting({
    store, contact: "mailto:a@example.invalid", now: () => world.now,
    later: (go, ms) => world.timers.push({ at: world.now + ms, go }),
    words: async ({ terminal, rest }) => ({ text: terminal + rest, url: "./" }),
    get: async (address) => { await world.slow; return world.records[address]; },
    began: async () => ({ asked: false, cut: false }),
  });
  const ask = async (address) => {
    world.records[address] = { address, state: "live", status: { app: "claude-code", state: "blocked" }, status_ms: world.now };
    void alerts.needs({ terminal: address, app: "claude-code", rest: " needs you", at: world.now });
    await settle();
  };
  const tick = async () => {
    void alerts.tick({ waiting: () => Object.values(world.records).map((r) => ({ terminal: r.address, at: r.status_ms, latest: r.status_ms })) });
    await settle();
  };
  const pass = async (seconds) => {
    world.now += seconds * 1000;
    const due = world.timers.filter((t) => t.at <= world.now);
    world.timers = world.timers.filter((t) => t.at > world.now);
    due.forEach((t) => t.go());
    await settle();
  };
  return { world, ask, tick, pass };
}

test("The regular look for held requests leaves a burst alone, even while Herdr is slow", async () => {
  const { world, ask, tick, pass } = crowd();
  for (const address of ["t1", "t2", "t3"]) await ask(address);
  await pass(5);
  await tick();
  assert.deepEqual(world.got, ["t1 needs you"]);
  let answer;
  world.slow = new Promise((resolve) => (answer = resolve));
  await pass(5);
  await tick();
  answer();
  await settle();
  await tick();
  assert.deepEqual(world.got, ["t1 needs you", "2 singers need you"]);
  assert.deepEqual(world.held, {});
});

test("A push that never gets through doesn't hold up another singer's request", async () => {
  const { world, ask, pass } = crowd();
  world.stuck = (body) => body.startsWith("t2");
  await ask("t1");
  await ask("t2");
  await pass(10);
  await pass(10);
  await ask("t3");
  assert.deepEqual(world.got, ["t1 needs you", "t2 needs you", "t3 needs you"]);
});
