import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { open } from "./window.js";
import { folderWith, kit } from "../../../native/fake.js";
import { temporary } from "../../tidy/temporary.js";
import { peopleKey } from "../../../shared/choir/people.js";

const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const session = (n) => "00000000-0000-4000-8000-00000000000" + n;
const items = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "agent" : "you", text: "Made-up line " + i }));

let at;
afterEach(() => at?.close());
/** Wren is on screen and resting, with Rook a tab away. */
async function start({ long = 4, change = () => {} } = {}) {
  at = await open({ t1: { path: "/wren", items: items(long) }, t2: { path: "/rook", items: items(2) } });
  const { world } = at;
  world.sent = [];
  world.reply = { started: true, turn: 5 };
  world.turn = 4;
  for (const one of world.list) one.status = "idle";
  world.window = { visible: true };
  world.shared[peopleKey] = {
    people: { p1: { name: "Wren", face, app: "claude-code", sessions: [session(1)] }, p2: { name: "Rook", face: { ...face, hair: 4 }, app: "claude-code", sessions: [session(2)] } },
    seats: { t1: { person: "p1", session: session(1), pid: 7 }, t2: { person: "p2", session: session(2), pid: 7 } },
  };
  world.hc = async (args) => {
    if (args[0] === "send") {
      world.sent.push(args.at(-1));
      return world.refuse ? { code: 1, stdout: "", stderr: world.refuse } : { code: 0, stdout: JSON.stringify(world.reply) };
    }
    return { code: 0, stdout: JSON.stringify({ address: args[1], created_ms: 1, foreground: { pid: 7, start_ms: 1 }, turn: world.turn, status: { state: "idle" } }) };
  };
  change(world);
  await at.look("t1");
  return at;
}
const figure = () => at.find((el) => el.name?.startsWith("noticing-"));
const showing = () => figure()?.kids.find((el) => el.set.opacity === 1);
async function say(words = "Bring the made-up pudding") {
  at.state().box.set_value(words);
  at.send();
}
/** Until the figure is on its way. Saving its pictures takes real time, which the pretend clock can outrun. */
async function arrives() {
  for (let i = 0; i < 400 && !at.state().figure; i++) {
    await at.pass(50);
    await fs.stat(at.world.home);
  }
  assert.ok(at.state().figure);
}
/** Every picture shown over some time, in order, without repeats. */
async function watch(ms, each = () => {}) {
  const seen = [];
  for (let gone = 0; gone < ms; gone += 50) {
    await at.pass(50);
    const file = at.state()?.figure?.up && figure() ? at.state().figure.file : null;
    if (file && seen.at(-1) !== file) seen.push(file);
    each();
  }
  return seen.map((file) => /-([a-z]+)-[0-9a-f]{6}\.svg$/.exec(file)[1]);
}
const whole = ["read", "glance", "turn", "look", "brow", "look", "return", "read"];

test("On the Mac, a singer looks up from a book once when a message starts their turn", async () => {
  await start();
  const before = at.tall("draft-area");
  await say();
  await arrives();
  const heights = new Set();
  assert.deepEqual(await watch(6000, () => heights.add(at.tall("draft-area"))), whole);
  assert.deepEqual([...heights], [before], "nothing below or above moves");
  assert.equal(figure(), undefined);
  assert.deepEqual(at.world.sent, ["Bring the made-up pudding"]);
  const draws = at.draws();
  await at.pass(5000);
  assert.equal(at.draws(), draws, "a finished scene asks for no more drawing");
});

test("On the Mac, a queued message brings the singer when it goes, not when it is queued", async () => {
  await start({ change: ({ list }) => (list[0].status = "working") });
  await say();
  assert.deepEqual(await watch(4000), []);
  assert.equal(at.state().queue.waiting.length, 1);
  at.world.list[0].status = "idle";
  at.world.turn = 5;
  at.world.reply = { started: true, turn: 6 };
  assert.equal(at.state().notice, "Queued");
  await arrives();
  assert.deepEqual(await watch(6000), whole);
  assert.equal(at.state().notice, "");
  assert.equal(at.world.sent.length, 1);
});

test("On the Mac, a queued message that starts no turn brings nobody", async () => {
  await start({ change: ({ list }) => (list[0].status = "working") });
  await say();
  await at.pass(1000);
  at.world.list[0].status = "idle";
  at.world.turn = 5;
  at.world.reply = { started: false };
  assert.deepEqual(await watch(12000), []);
  assert.equal(at.world.sent.length, 1);
});

test("On the Mac, a second message during the scene starts it again, and it still ends", async () => {
  await start();
  await say();
  await arrives();
  await watch(1200);
  const first = figure().name;
  await say("And the made-up custard");
  await at.pass(1500);
  assert.notEqual(figure()?.name, first);
  await at.pass(6000);
  assert.equal(figure(), undefined);
  assert.equal(at.world.sent.length, 2);
});

const quiet = {
  "reduced motion is on": (world) => (world.still = true),
  "the switch is off": (world) => (world.options = { singer_looks_up: false }),
  "the window is out of sight": (world) => (world.window = { visible: false }),
  "no turn began": (world) => (world.reply = { started: false }),
  "the message was refused": (world) => (world.refuse = '{"error":{"kind":"blocked"}}'),
  "delivery is in doubt": (world) => (world.refuse = "lost"),
  "the singer has no portrait": (world) => (world.shared[peopleKey] = null),
};
for (const [when, change] of Object.entries(quiet))
  test(`On the Mac, no singer looks up when ${when}`, async () => {
    await start({ change });
    await say();
    assert.deepEqual(await watch(5000), []);
    assert.equal(at.world.sent.length, 1);
    assert.equal(at.state().figure ?? null, null);
  });

test("On the Mac, no singer looks up while Cami reads earlier messages", async () => {
  await start({ long: 60 });
  await at.wheel(-900);
  const place = at.top();
  await say();
  assert.deepEqual(await watch(5000), []);
  assert.deepEqual(at.top(), place);
  assert.equal(at.world.sent.length, 1);
});

const endings = {
  "Cami types": () => at.state().box.set_value("And"),
  "Cami scrolls up": () => at.wheel(-900),
  "Cami chooses another singer": () => at.look("t2", 400),
  "the window goes out of sight": () => (at.world.window = { visible: false }),
  "the singer needs Cami": () => (at.world.list[0].status = "blocked"),
};
for (const [when, end] of Object.entries(endings))
  test(`On the Mac, the figure leaves for good when ${when}`, async () => {
    await start({ long: 60 });
    await say();
    await arrives();
    await at.pass(500);
    assert.ok(figure());
    await end();
    at.draw();
    await at.pass(100);
    assert.equal(figure(), undefined);
    at.world.window = { visible: true };
    at.world.list[0].status = "idle";
    await at.look("t1", 100);
    assert.deepEqual(await watch(5000), []);
  });

test("On the Mac, the pictures are kept in a hidden folder and old robes are cleared", async () => {
  await start();
  await say();
  await arrives();
  await at.pass(6000);
  const folder = join(at.world.home, "mods/chorale-composer/.noticing");
  const first = readdirSync(folder);
  assert.equal(first.length, 6);
  writeFileSync(join(folder, "120110-claude-read-000000.svg"), "old");
  await at.look("t2");
  await say();
  await arrives();
  await at.pass(6000);
  const second = readdirSync(folder);
  assert.equal(second.length, 12);
  assert.ok(!second.includes("120110-claude-read-000000.svg"));
});

test("On the Mac, a robe that changes and changes back still has its pictures", async () => {
  const folder = await folderWith("", { "package.json": '{"type":"module"}' }, kit);
  const { noticing } = await import(pathToFileURL(join(folder, "figure.js")));
  const home = temporary("chorale-robes");
  let robe;
  const figures = noticing({ fs, home: () => home, robe: () => robe, wanted: () => true, still: async () => false });
  for (robe of ["#603995", "#ce659a", "#603995"]) {
    const state = {};
    let files;
    await new Promise((done) =>
      figures.start(state, { face, hood: "claude" }, {
        spawn: (task) => task({ notify() {}, sleep: async () => (files ??= state.figure.files) }).then(done),
      }),
    );
    assert.equal(new Set(files).size, 6);
    for (const file of files) assert.ok(existsSync(join(home, file)), robe + " lost " + file);
    assert.equal(readdirSync(join(home, "mods/chorale-composer/.noticing")).length, 6);
  }
});

test("On the Mac, a send that Herdr says started no turn says so, while a doubtful reply stays quiet", async () => {
  await start({ change: (world) => (world.reply = { started: false }) });
  await say();
  await at.pass(500);
  assert.equal(at.state().notice, "Sent · nothing has started yet");
  await at.close();
  await start({ change: (world) => (world.reply = {}) });
  await say();
  await at.pass(500);
  assert.equal(at.state().notice, "");
  await at.close();
  await start({ change: ({ list }) => (list[0].status = "working") });
  await say();
  await at.pass(1000);
  at.world.list[0].status = "idle";
  at.world.turn = 5;
  at.world.reply = { started: false };
  await at.pass(12000);
  assert.equal(at.state().notice, "Sent · nothing has started yet");
});
