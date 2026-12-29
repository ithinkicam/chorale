import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findSession,
  readLinks,
  resumeCommand,
  seat,
  seatOf,
  sessionWatch,
} from "../../../shared/choir/people.js";
import { noteName } from "../../../shared/choir/notes.js";
import { roster } from "../../../shared/choir/roster.js";
import { cast } from "../../../shared/choir/cast.js";
import { names } from "../../../shared/choir/names.js";

const hour = 3600000;
const day = 24 * hour;
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

function source(start = 1) {
  let state = start;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const agent = (address, app = "claude-code") => ({ address, app });
const unused = () => assert.fail("picked again");

// Each entry is what a lookup found; an address with none is still unknown.
function room(saved, finds, { now = 0, random = source(), agents, ...rest } = {}) {
  const list = agents ?? Object.keys(finds).map((a) => agent(a));
  return seat(list, saved, { found: (a) => finds[a], now, random, ...rest });
}
const at = (state, address) => seatOf(state, address);
const count = (state) => Object.keys(state.people).length;

test("A resumed agent keeps its portrait after receiving a new address", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  const june = at(first, "t1");
  const later = room(
    first,
    { t9: { session: id(1), pid: 99 } },
    { now: 30 * day, random: unused },
  );
  assert.equal(at(later, "t9").name, june.name);
  assert.deepEqual(at(later, "t9").face, june.face);
  assert.equal(count(later), 1);
  assert.equal(
    roster([agent("t9")], later).rows[0].name,
    june.name,
  );
});

test("Clearing twice in a row keeps the name and every earlier conversation", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  const next = room(
    first,
    { t1: { session: id(3), pid: 10, follows: [id(2), id(1)] } },
    { random: unused },
  );
  assert.equal(at(next, "t1").name, at(first, "t1").name);
  assert.deepEqual(at(next, "t1").sessions, [id(1), id(2), id(3)]);
  assert.equal(at(next, "t1").session, id(3));
  const resumed = room(
    next,
    { t2: { session: id(2), pid: 20 } },
    { random: unused },
  );
  assert.equal(at(resumed, "t2").name, at(first, "t1").name);
  assert.equal(at(resumed, "t2").session, id(2));
});

test("A fork is someone new and the original keeps the name", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  const forked = room(first, {
    t1: { session: id(1), pid: 10 },
    t2: { session: id(2), pid: 20 },
  });
  assert.equal(at(forked, "t1").name, at(first, "t1").name);
  assert.notEqual(at(forked, "t2").name, at(first, "t1").name);
});

test("A new conversation in the same terminal a second later is someone new", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  for (const pid of [10, 11]) {
    const next = room(first, { t1: { session: id(2), pid } }, { now: 1000 });
    assert.notEqual(at(next, "t1").name, at(first, "t1").name);
    assert.equal(count(next), 2);
  }
  const bare = room(first, { t1: { session: null, pid: 11 } }, { now: 1000 });
  assert.notEqual(at(bare, "t1").name, at(first, "t1").name);
});

test("An agent seated before its first message takes that conversation", () => {
  const first = room(undefined, { t1: { session: null, pid: 10 } });
  const next = room(
    first,
    { t1: { session: id(1), pid: 10 } },
    { random: unused },
  );
  assert.equal(at(next, "t1").name, at(first, "t1").name);
  assert.deepEqual(at(next, "t1").sessions, [id(1)]);
  const other = room(first, { t1: { session: id(1), pid: 11 } });
  assert.notEqual(at(other, "t1").name, at(first, "t1").name);
});

test("Nobody is named until the session has been looked up", () => {
  assert.equal(room(undefined, { t1: undefined }, { random: unused }), undefined);
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  assert.equal(room(first, { t2: undefined }, { random: unused }), first);
  const waiting = room(
    first,
    { t1: { session: id(9), pid: 10, clearing: true } },
    { random: unused },
  );
  assert.equal(waiting, first);
});

test("Everyone keeps their name when Herdr reports nobody for a long time", () => {
  const finds = { a: { session: id(1), pid: 1 }, b: { session: null, pid: 2 } };
  const first = room(undefined, finds);
  const empty = room(first, {}, { now: 10, random: unused });
  assert.equal(empty, first);
  const one = room(first, { b: finds.b }, { now: 20, random: unused });
  assert.equal(one, first);
  const back = room(one, finds, { now: 100 * day, random: unused });
  assert.equal(at(back, "a").name, at(first, "a").name);
  assert.equal(at(back, "b").name, at(first, "b").name);
});

test("An empty agent list never removes anyone", () => {
  const first = room(undefined, { a: { session: id(1), pid: 1 } });
  assert.equal(room(first, {}, { now: 100 * day, random: unused }), first);
});

test("A name that just left is not picked again when the draw repeats", () => {
  const stuck = () => 0;
  const first = room(undefined, { a: { session: id(1), pid: 1 } }, { random: stuck });
  const next = room(first, { a: { session: id(2), pid: 2 } }, { random: stuck, now: 1000 * day });
  assert.notEqual(at(next, "a").name, at(first, "a").name);
});

test("A renamed or reordered live terminal keeps its singer", () => {
  const a = { address: "one", app: "codex", tab_name: "Private title", status: "blocked" };
  const b = { address: "two", app: "agy" };
  const finds = { one: { session: id(1), pid: 1 }, two: { session: id(2), pid: 2 } };
  const first = room(undefined, finds, { agents: [a, b] });
  const changed = [{ address: "new" }, b, { ...a, tab_name: "Updated" }];
  const next = room(first, finds, { agents: changed, random: unused });
  const { rows } = roster(changed, next);
  assert.equal(rows[1].name, at(first, "two").name);
  assert.equal(rows[2].name, at(first, "one").name);
  assert.deepEqual(rows[2].face, at(first, "one").face);
  assert.deepEqual(rows.map((r) => r.hood), [null, "antigravity", "codex"]);
  assert.equal(rows[2].pose, "waiting");
  assert.equal(rows[2].title, "Updated");
});

test("Two terminals on one conversation show the same person", () => {
  const state = room(undefined, {
    t1: { session: id(1), pid: 10 },
    t2: { session: id(1), pid: 20 },
  });
  assert.equal(at(state, "t1").name, at(state, "t2").name);
  assert.equal(count(state), 1);
});

test("A remote agent is named by its address and process", () => {
  const first = room(undefined, { "mini/t1": { session: null, pid: 5, final: true } });
  const same = room(first, { "mini/t1": { session: null, pid: null } }, { random: unused });
  assert.equal(same, first);
  const other = room(first, { "mini/t1": { session: null, pid: 6 } });
  assert.notEqual(at(other, "mini/t1").name, at(first, "mini/t1").name);
});

test("A thousand agents arriving one after another never repeat a name until the pool runs low", () => {
  const random = source(7);
  const taken = [];
  let state;
  for (let i = 0; i < 1000; i++) {
    const address = "t" + i;
    state = room(state, { [address]: { session: id(i), pid: i + 1 } }, { random, now: i * day });
    taken.push(at(state, address).name);
  }
  const unrepeated = names.length - 99;
  assert.equal(new Set(taken.slice(0, unrepeated)).size, unrepeated);
  // After that the names of the people seen longest ago come round, in order.
  assert.deepEqual(taken.slice(unrepeated, unrepeated + 50), taken.slice(0, 50));
  assert.equal(count(state), 1000);
});

function full(last) {
  const face = cast()[0];
  const people = Object.fromEntries(
    names.map((name, i) => [
      "p" + i,
      { name, face, app: "claude-code", sessions: [id(i)], first: 0, last: last(i) },
    ]),
  );
  return { people, seats: {}, past: [] };
}

test("A low pool reuses a name seen in the last 90 days only when no other is left", () => {
  const now = 1000 * day;
  const state = full((i) => (i < 3 ? i : now - 89 * day));
  state.seats.a = { person: "p0", session: id(0), pid: 1 };
  const next = room(state, {
    a: { session: id(0), pid: 1 },
    b: { session: id(5000), pid: 2 },
  }, { now });
  assert.equal(at(next, "b").name, names[1]);
  // With every name recent, being nameless is worse than sharing with someone away.
  const busy = full((i) => now - i);
  busy.seats.a = { person: "p0", session: id(0), pid: 1 };
  const none = room(busy, {
    a: { session: id(0), pid: 1 },
    b: { session: id(5000), pid: 2 },
  }, { now });
  assert.equal(at(none, "b").name, names.at(-1));
});

test("Someone who returns after their name was reused keeps it too", () => {
  const now = 1000 * day;
  const reused = room(full((i) => i), { b: { session: id(5000), pid: 2 } }, { now });
  const both = room(reused, {
    b: { session: id(5000), pid: 2 },
    c: { session: id(0), pid: 3 },
  }, { now, random: unused });
  assert.equal(at(both, "b").name, names[0]);
  assert.equal(at(both, "c").name, names[0]);
  assert.equal(count(both), names.length + 1);
});

test("Two live agents never share a name or a face, even from a stuck source", () => {
  const finds = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => ["t" + i, { session: id(i), pid: i + 1 }]),
  );
  const state = room(undefined, finds, { random: () => 0.999999 });
  const people = Object.values(state.people);
  assert.equal(new Set(people.map((p) => p.name)).size, 60);
  assert.equal(new Set(people.map((p) => JSON.stringify(p.face))).size, 60);
});

test("Nothing changed returns the saved state so nothing is written", () => {
  const finds = { a: { session: id(1), pid: 1 }, b: { session: null, pid: 2 } };
  let state = room(undefined, finds, { now: 0 });
  let writes = 1;
  for (let now = 1; now < 2 * hour; now += 60000) {
    const next = room(state, finds, { now, random: unused });
    if (next !== state) writes++;
    state = next;
  }
  assert.equal(writes, 2);
  assert.ok(state.people.p1.last >= hour);
  assert.equal(state.people.p1.first, 0);
});

const founder = (name, i, app = "codex") => {
  const { skin, hair, style, glasses, beard, moustache } = cast()[i];
  return { name, face: { skin, hair, style, glasses, beard, moustache }, app };
};

test("Everyone seated before the move keeps their name and face", () => {
  const singers = {
    seats: {
      t1: founder("June", 1),
      t2: founder("Kit", 2),
      t3: founder("Agnes", 0, "claude-code"),
      t4: founder("Roxie", 3),
    },
    past: ["June", "Kit", "Agnes", "Roxie", "Wren"],
  };
  const before = structuredClone(singers);
  const agents = Object.entries(singers.seats).map(([a, s]) => agent(a, s.app));
  const moved = room(undefined, {}, { agents, singers, random: unused });
  for (const [address, s] of Object.entries(singers.seats)) {
    assert.equal(at(moved, address).name, s.name);
    assert.deepEqual(at(moved, address).face, s.face);
  }
  assert.deepEqual(moved.past, singers.past);
  assert.deepEqual(singers, before);
  const found = room(moved, { t1: { session: id(1), pid: 10 } }, { agents: [agent("t1", "codex")], random: unused });
  assert.equal(at(found, "t1").name, "June");
  assert.deepEqual(at(found, "t1").sessions, [id(1)]);
  const again = room(found, {}, { singers: { seats: { t1: founder("Theo", 5) } } });
  assert.equal(again, found);
});

test("Legacy seats keep June and Kit", () => {
  const legacy = { t8: 0, t1k: 1, t39: 2, t40: 13 };
  const state = room(undefined, {}, {
    agents: [agent("t8", "codex"), agent("t1k"), agent("t39", "codex")],
    legacy,
    random: unused,
  });
  assert.deepEqual(
    ["t8", "t1k", "t39", "t40"].map((a) => at(state, a).name),
    ["Agnes", "June", "Kit", "June 2"],
  );
  assert.deepEqual(legacy, { t8: 0, t1k: 1, t39: 2, t40: 13 });
});

test("Broken saved state is rebuilt from what can still be trusted", () => {
  const singers = { seats: { t1: founder("June", 1) }, past: ["June"] };
  for (const saved of [null, "x", [], {}, { people: null, seats: {} }, { people: {}, seats: [] }])
    assert.equal(at(room(saved, {}, { singers, agents: [agent("t1", "codex")] }), "t1").name, "June");
  const good = room(undefined, { t1: { session: id(1), pid: 1 } });
  const bad = structuredClone(good);
  bad.people.p9 = { name: "Cami", face: cast()[0] };
  bad.people.p8 = { name: "Wren", face: { skin: 9 } };
  bad.people.p1.sessions.push("../../etc", 4);
  bad.seats.t2 = { person: "p9" };
  bad.seats.t3 = null;
  bad.seats.__proto__ = { person: "nobody" };
  bad.past = [1, "Wren"];
  const clean = room(bad, {}, { random: unused });
  assert.deepEqual(clean.people, good.people);
  assert.deepEqual(Object.keys(clean.seats), ["t1"]);
  assert.deepEqual(clean.past, ["Wren"]);
});

const log = (...entries) => entries.map((e) => JSON.stringify(e)).join("\n");
const cleared = log(
  { at: 100, pid: 7, session: id(1), source: "startup" },
  { at: 200, pid: 7, session: id(1), source: "clear" },
  { at: 200, pid: 7, session: id(2), source: "clear", follows: id(1) },
);

function deps({ text = cleared, session = id(2), pid = 7, fail, now = 200000 } = {}) {
  return {
    hc: async () => ({ code: 0, stdout: JSON.stringify({ foreground: { pid } }) }),
    exec: async () => {
      if (fail) throw Error("no log");
      return text === null ? { code: 1, stdout: "" } : { code: 0, stdout: text };
    },
    home: "/Users/test",
    readTextFile: async () => JSON.stringify({ cwd: "/Users/test/work" }),
    resolve: async () => ({ sessionId: session }),
    now: () => now,
  };
}

test("A lookup follows a cleared conversation back through the hook log", async () => {
  assert.deepEqual(await findSession(agent("t1"), deps()), {
    pid: 7,
    session: id(2),
    follows: [id(1)],
    folder: "/Users/test/work",
  });
});

test("A broken or missing hook log still finds the session", async () => {
  for (const broken of [{ text: null }, { fail: true }, { text: "{\nnull\n[]\n7\n" }]) {
    const found = await findSession(agent("t1"), deps(broken));
    assert.equal(found.session, id(2));
    assert.deepEqual(found.follows, []);
    assert.ok(!found.clearing);
  }
  const loop = log(
    { at: 1, pid: 7, session: id(1), source: "clear", follows: id(2) },
    { at: 2, pid: 7, session: id(2), source: "clear", follows: id(1) },
  );
  assert.deepEqual(readLinks(loop).chain(id(2)), [id(1)]);
});

test("A lookup made halfway through a clear asks to wait", async () => {
  const half = log({ at: 200, pid: 7, session: id(1), source: "clear" });
  assert.equal((await findSession(agent("t1"), deps({ text: half }))).clearing, true);
  const stale = await findSession(agent("t1"), deps({ text: half, now: 300000 }));
  assert.ok(!stale.clearing);
});

test("Each harness is looked up by its own conversation ID", async () => {
  const codex = await findSession(agent("t1", "codex"), {
    ...deps(),
    resolve: async () => ({ path: `/x/rollout-2026-01-02T03-04-05-${id(3)}.jsonl` }),
  });
  assert.equal(codex.session, id(3));
  const agy = await findSession(agent("t1", "antigravity"), {
    ...deps(),
    resolve: async () => ({ path: `/x/brain/${id(4)}/.system_generated/logs/transcript_full.jsonl` }),
  });
  assert.equal(agy.session, id(4));
  const remote = await findSession(agent("mini/t1"), { ...deps(), resolve: unused });
  assert.deepEqual(remote, { pid: 7, session: null, follows: [], final: true });
  const other = await findSession(agent("t1", "opencode"), { ...deps(), resolve: unused });
  assert.equal(other.final, true);
});

function clock() {
  let time = 0;
  const sleepers = [];
  const tasks = [];
  const settle = () => new Promise((done) => setImmediate(done));
  const cx = {
    notes: 0,
    notify: () => cx.notes++,
    sleep: (ms) => new Promise((wake) => sleepers.push({ due: time + ms, wake })),
  };
  return {
    now: () => time,
    spawn: (task) => tasks.push(task(cx)),
    async pass(ms) {
      const end = time + ms;
      await settle();
      for (;;) {
        sleepers.sort((a, b) => a.due - b.due);
        if (!sleepers.length || sleepers[0].due > end) break;
        const next = sleepers.shift();
        time = next.due;
        next.wake();
        await settle();
      }
      time = end;
      await settle();
    },
  };
}
function watching(answers) {
  const time = clock();
  const asked = [];
  const watch = sessionWatch({
    now: time.now,
    find: async (a) => {
      asked.push(time.now());
      return answers(a, asked.length);
    },
  });
  const see = (...agents) => watch.see(agents, time.spawn);
  return { watch, see, asked, pass: time.pass };
}
const idle = (since = 1) => ({ address: "t1", app: "claude-code", since });

test("A session is looked up when an agent appears or changes status, never on every render", async () => {
  const { watch, see, asked, pass } = watching(() => ({ session: id(1), pid: 1 }));
  for (let i = 0; i < 20; i++) see(idle());
  await pass(60000);
  assert.equal(asked.length, 1);
  assert.equal(watch.found("t1").session, id(1));
  see(idle(2));
  assert.equal(watch.found("t1"), undefined);
  await pass(0);
  assert.equal(asked.length, 2);
  see();
  see(idle(2));
  await pass(0);
  assert.equal(asked.length, 3);
});

test("An agent with no session yet is asked again and named after five seconds", async () => {
  const { watch, see, asked, pass } = watching(() => ({ session: null, pid: 3 }));
  see(idle());
  await pass(4999);
  assert.deepEqual(asked, [0, 2000]);
  assert.equal(watch.found("t1"), undefined);
  await pass(1);
  assert.deepEqual(watch.found("t1"), { session: null, pid: 3 });
  await pass(60000);
  assert.equal(asked.length, 2);
});

test("A lookup that never answers still lets the agent be named", async () => {
  const { watch, see, pass } = watching(() => new Promise(() => {}));
  see(idle());
  await pass(5000);
  assert.deepEqual(watch.found("t1"), { session: null, pid: null });
});

test("A clear that never finishes leaves the seat alone", async () => {
  const { watch, see, pass } = watching(() => ({ session: id(2), pid: 1, clearing: true }));
  see(idle());
  await pass(10000);
  assert.equal(watch.found("t1"), undefined);
});

test("An agent that appears shows its program name until it has been looked up", async () => {
  const { watch, see, pass } = watching(() => ({ session: id(1), pid: 1 }));
  see(idle());
  assert.equal(watch.hidden("t1"), false);
  await pass(0);
  see();
  see(idle());
  assert.equal(watch.hidden("t1"), true);
  await pass(0);
  assert.equal(watch.hidden("t1"), false);
  assert.equal(watch.found("t1").session, id(1));
  see(idle(2));
  assert.equal(watch.hidden("t1"), false);
});

test("A resume command is exact and safe to paste into zsh", () => {
  assert.equal(
    resumeCommand("claude-code", id(1), "/Users/test/Amy's $HOME `x`; rm"),
    `cd '/Users/test/Amy'\\''s $HOME \`x\`; rm' && claude --resume ${id(1)}`,
  );
  assert.equal(resumeCommand("codex", id(1), "/x"), "codex resume " + id(1));
  assert.equal(resumeCommand("antigravity", id(1)), "agy --conversation " + id(1));
  for (const folder of [undefined, "relative", "/a\nrm -rf"])
    assert.equal(resumeCommand("claude-code", id(1), folder), "claude --resume " + id(1));
  for (const session of [null, undefined, "x; rm", ""])
    assert.equal(resumeCommand("codex", session), null);
  assert.equal(resumeCommand("opencode", id(1)), null);
});

test("Nobody reads the last person's name for an arrival who hasn't been looked up", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  const hidden = (address) => address === "t1";
  const arrived = room(first, {}, { agents: [agent("t1")], hidden, random: unused });
  assert.equal(seatOf(arrived, "t1"), null);
  assert.equal(noteName("t1 helper", arrived), "helper");
  assert.equal(roster([agent("t1")], arrived).rows[0].face, null);
  assert.equal(room(arrived, {}, { agents: [agent("t1")], hidden }), arrived);
  const back = room(arrived, { t1: { session: id(1), pid: 10 } }, { random: unused });
  assert.equal(at(back, "t1").name, at(first, "t1").name);
  const other = room(arrived, { t1: { session: id(2), pid: 20 } });
  assert.notEqual(at(other, "t1").name, at(first, "t1").name);
});

test("A different program in the same terminal is someone new", () => {
  const first = room(undefined, { t1: { session: null, pid: 10 } });
  const next = room(first, { t1: { session: null, pid: null } }, { agents: [agent("t1", "codex")] });
  assert.notEqual(at(next, "t1").name, at(first, "t1").name);
});

test("The founders keep their faces when they move", () => {
  const state = room(undefined, {}, { agents: [agent("t39")], legacy: { t1k: 1, t39: 2 } });
  const kit = cast()[2];
  assert.equal(at(state, "t39").name, "Kit");
  for (const part of ["skin", "hair", "style", "glasses"])
    assert.equal(at(state, "t39").face[part], kit[part]);
});

test("Damaged seats never cost anyone their record", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  for (const seats of [undefined, null, [], "x"]) {
    const next = room({ ...first, seats }, { t1: { session: id(1), pid: 10 } }, {
      random: unused,
      singers: { seats: { t1: { name: "Old", face: cast()[0] } } },
    });
    assert.equal(at(next, "t1").name, at(first, "t1").name);
  }
});

test("An unreadable hook log leaves a cleared agent in place until it can be read", () => {
  const first = room(undefined, { t1: { session: id(1), pid: 10 } });
  const unread = room(first, { t1: { session: id(2), pid: 10, follows: [], unread: true } }, { random: unused });
  assert.equal(at(unread, "t1").name, at(first, "t1").name);
  assert.deepEqual(at(unread, "t1").sessions, [id(1)]);
  const read = room(unread, { t1: { session: id(2), pid: 10, follows: [id(1)] } }, { random: unused });
  assert.deepEqual(at(read, "t1").sessions, [id(1), id(2)]);
});

test("A failed lookup never confirms who sat there before", async () => {
  const { watch, see, pass } = watching(() => null);
  const other = { address: "t2", app: "codex", since: 1 };
  see(other);
  await pass(0);
  see(other, idle());
  await pass(60000);
  assert.equal(watch.hidden("t1"), true);
  assert.equal(watch.found("t1"), undefined);
  // Someone already seated keeps their name through the same failure.
  assert.equal(watch.hidden("t2"), false);
});

test("The process is kept when only the transcript can't be found", async () => {
  const found = await findSession(agent("t1"), {
    hc: async () => ({ stdout: JSON.stringify({ foreground: { pid: 42 } }) }),
    exec: async () => ({ code: 1, stdout: "" }),
    home: "/h",
    readTextFile: async () => null,
    resolve: async () => {
      throw Error("lsof failed");
    },
  });
  assert.equal(found.pid, 42);
  assert.equal(found.session, null);
});

test("Opening a profile looks the conversation up again", async () => {
  const { watch, see, asked, pass } = watching(() => ({ session: id(asked.length), pid: 1 }));
  see(idle());
  await pass(0);
  watch.recheck("t1");
  assert.equal(watch.hidden("t1"), false);
  see(idle());
  await pass(0);
  assert.equal(asked.length, 2);
  assert.equal(watch.found("t1").session, id(2));
});

test("A cleared Codex conversation is followed back through the hook log", async () => {
  const codex = await findSession(agent("t1", "codex"), {
    ...deps(),
    resolve: async () => ({ id: id(2) }),
  });
  assert.deepEqual(codex, { pid: 7, session: id(2), follows: [id(1)] });
});

test("Codex writes nothing when a conversation ends, so nothing waits on it", async () => {
  const half = log({ at: 200, pid: 7, session: id(1), source: "clear" });
  const codex = await findSession(agent("t1", "codex"), {
    ...deps({ text: half }),
    resolve: async () => ({ id: id(2) }),
  });
  assert.ok(!codex.clearing);
});

const hooked = (...extra) =>
  log({ at: 1, pid: 7, session: id(1), source: "startup" }, ...extra);
const codexLook = (text, session) =>
  findSession(agent("t1", "codex"), {
    ...deps({ text }),
    resolve: async () => ({ id: session }),
  });

test("A Codex conversation the hook has not logged yet is flagged by whether its process is hooked", async () => {
  assert.equal((await codexLook(hooked(), id(2))).unlogged, true);
  const other = log({ at: 1, pid: 8, session: id(1), source: "startup" });
  const unhooked = await codexLook(other, id(2));
  assert.ok(unhooked.unhooked && !unhooked.unlogged);
  const logged = await codexLook(hooked(), id(1));
  assert.ok(!logged.unlogged && !logged.unhooked);
  const lost = await findSession(agent("t1", "codex"), {
    ...deps({ fail: true }),
    resolve: async () => ({ id: id(2) }),
  });
  assert.ok(lost.unread && !lost.unlogged && !lost.unhooked);
});

function codexRoom() {
  let text = hooked();
  let session = id(1);
  const time = clock();
  const watch = sessionWatch({
    now: time.now,
    find: () => codexLook(text, session),
  });
  let state;
  const render = (since = 1) => {
    const live = [{ address: "t1", app: "codex", since }];
    watch.see(live, time.spawn);
    state = seat(live, state, { found: watch.found, hidden: watch.hidden, now: time.now() });
  };
  // Renders without a status change, as the sidebar does.
  const pass = async (ms, since) => {
    for (let t = 0; t < ms; t += 500) {
      await time.pass(500);
      render(since);
    }
  };
  return {
    render,
    pass,
    who: () => at(state, "t1"),
    clear: (entry) => {
      session = id(2);
      text = entry ? hooked(entry) : hooked();
    },
    write: (entry) => (text = hooked(entry)),
  };
}
const linked = { at: 2, pid: 7, session: id(2), source: "clear", follows: id(1) };

test("A Codex clear seen before the hook writes keeps the name", async () => {
  const room = codexRoom();
  room.render();
  await room.pass(1000);
  const name = room.who().name;
  room.clear();
  room.render(2);
  await room.pass(10000, 2);
  assert.equal(room.who().name, name);
  assert.deepEqual(room.who().sessions, [id(1)]);
  room.write(linked);
  await room.pass(2500, 2);
  assert.equal(room.who().name, name);
  assert.deepEqual(room.who().sessions, [id(1), id(2)]);
});

test("A new Codex conversation still unlogged after 30 seconds is someone new", async () => {
  const room = codexRoom();
  room.render();
  await room.pass(1000);
  const name = room.who().name;
  room.clear();
  room.render(2);
  await room.pass(20000, 2);
  // A status change does not start the 30 seconds again.
  room.render(3);
  await room.pass(8000, 3);
  assert.equal(room.who().name, name);
  await room.pass(5000, 3);
  assert.notEqual(room.who().name, name);
});

test("A logged Codex conversation that follows nothing is someone new at once", async () => {
  const room = codexRoom();
  room.render();
  await room.pass(1000);
  const name = room.who().name;
  room.clear({ at: 2, pid: 7, session: id(2), source: "startup" });
  room.render(2);
  await room.pass(1000, 2);
  assert.notEqual(room.who().name, name);
});

test("A Codex process the hook never saw settles after the normal retry", async () => {
  const { watch, see, asked, pass } = watching(() => ({ session: id(2), pid: 7, unhooked: true }));
  see(idle());
  await pass(1999);
  assert.equal(watch.found("t1"), undefined);
  await pass(1);
  assert.equal(watch.found("t1").session, id(2));
  await pass(60000);
  assert.equal(asked.length, 2);
});
