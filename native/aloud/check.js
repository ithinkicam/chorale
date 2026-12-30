// Reading aloud in the real Mac composer. Herdr's hidden check window draws
// each state. Then the composer's own code runs with the real helper and a
// stand-in voice that makes no sound. It touches no live terminal or setting.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { folderWith, kit } from "../fake.js";

const run = (file, args, options) =>
  new Promise((done) =>
    execFile(file, args, { timeout: 60000, ...options }, (error, stdout, stderr) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })));
const singer = (address, app = "claude-code") =>
  ({ address, tab: address, app, status: "idle", program: { key: app, name: "Claude Code" } });
const keyOf = (one) => JSON.stringify([one.address, one.tab, one.app, one.program.key]);

async function draw(on, change = "", status = "idle") {
  const one = { ...singer("t1"), status };
  const folder = await folderWith(`
export const agents = () => [${JSON.stringify(one)}];
export const terminals = () => [];
export const focused = () => ({ terminal: "t1", tab: "t1" });
export const setShared = () => {};
export const shared = (key) => key === "chorale-dev.conversations" ? { [${JSON.stringify(keyOf(one))}]: true } : null;
export const checking = () => true;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
export const layoutOptions = () => (${JSON.stringify(on === null ? {} : { read_aloud: on })});
const none = () => null;
export { none as writeTextFile, none as hc, none as exec, none as appHome, none as home, none as pickFiles, none as nextCommand, none as readTextFile, none as settings };`,
  { "mod.json": '{"place":"none"}', "main.js": `
import Composer from "./composer.js";
import { TextareaState, ScrollHandle } from "gpui-base";
import { newQueue } from "./queue.js";
export default class Check extends Composer {
  init(props, cx) {
    super.init(props, cx);
    this.key = ${JSON.stringify(keyOf(one))};
    const items = [{ role: "you", text: "Hello" }, { role: "agent", text: "First **reply**." }, { role: "note", from: "t9", text: "A note" }, { role: "agent", text: "Second reply." }];
    const state = { id: 1, images: [], queue: newQueue(), box: TextareaState.new({ rows: 3 }), scroll: ScrollHandle.new(), expanded: new Set(), pictures: new Map(),
      diagrams: new Map(), notice: "", note: "", history: { path: "/one", items }, target: ${JSON.stringify(one)} };
    const quietly = { notify() {}, spawn() {} };
    ${change}
    this.sessions.set(this.key, state);
  }
}` });
  try {
    const { code, stdout, stderr } = await run("herdr-app", ["check", folder, "--print-spec"]);
    assert.equal(code, 0, stdout + stderr);
    return stdout;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
const count = (spec, text) => spec.split(text).length - 1;

async function drawn() {
  const [unset, off, on, first, latest] = await Promise.all([
    draw(null),
    draw(false),
    draw(true),
    draw(true, "if (globalThis.marked.lexer('**a**')[0].type !== 'paragraph') throw Error('No Markdown'); this.aloud.toggle(state, items, 1, null, quietly);"),
    draw(true, "this.aloud.latest(state, null, quietly);"),
  ]);
  for (const spec of [unset, off]) assert.equal(count(spec, "aloud"), 0, spec);
  for (const spec of [unset, off, on, first, latest]) {
    assert.equal(count(spec, 'text "Open file"'), 1, spec);
    assert.equal(count(spec, 'text "Read"'), 0, spec);
  }
  assert.deepEqual([count(on, 'text "Read aloud"'), count(on, "Read this reply aloud"), count(on, "Stop reading")], [3, 2, 0], on);
  for (const spec of [first, latest])
    assert.deepEqual([count(spec, 'text "Read aloud"'), count(spec, 'text "Stop"'), count(spec, 'text "Stop reading"')], [1, 1, 1], spec);
  assert.ok(first.indexOf('text "Stop"') < first.indexOf('text "Read aloud"'), first);
  assert.ok(latest.indexOf('text "Stop"') > latest.indexOf('text "Read aloud"'), latest);
}

async function reads() {
  const home = await mkdtemp(join(tmpdir(), "chorale-aloud-"));
  const mod = join(home, "mods/chorale-composer"), words = join(mod, ".aloud"), helper = join(mod, "aloud");
  await mkdir(words, { recursive: true, mode: 0o700 });
  await mkdir(join(home, ".claude/sessions"), { recursive: true });
  const built = await run("/usr/bin/swiftc", ["-suppress-warnings", fileURLToPath(new URL("Aloud.swift", import.meta.url)), "-o", helper]);
  assert.equal(built.code, 0, built.stderr);

  const wren = singer("t1"), rook = singer("t2");
  const said = [], live = new Set(), pids = { t1: 111, t2: 222 };
  const world = globalThis.choraleAloud = {
    list: [wren, rook], focus: null, views: { [keyOf(wren)]: true, [keyOf(rook)]: true }, home, options: {}, commands: [], sent: [],
    async exec(file, args, options) {
      if (file !== helper) return run(file, args);
      const id = {};
      live.add(id);
      const result = await run(file, [...args, "--stand-in", ...(world.hex ? ["--listening", "300"] : [])], options);
      live.delete(id);
      said.push(result.stdout.trim().split("\n"));
      return result;
    },
    async hc(args) {
      if (args[0] === "send") return world.sent.push(args.at(-1)), { code: 0, stdout: '{"started":true,"turn":1}', stderr: "" };
      const one = world.list.find((a) => a.address === args[1]);
      return { code: 0, stderr: "", stdout: JSON.stringify({ address: one.address, created_ms: 5, status: { state: one.status }, foreground: { pid: pids[one.address] } }) };
    },
    async write(path, text, expected) {
      if ((await readFile(path, "utf8").catch(() => null)) !== expected) throw Error("stale");
      await writeFile(path + "~", text);
      await rename(path + "~", path);
      return null;
    },
    command: () => new Promise((done) => (world.press = (name) => done("chorale-composer." + name))),
  };
  const talk = async (one, id, replies) => {
    const at = join(home, ".claude/projects/-" + one.address);
    await mkdir(at, { recursive: true });
    await writeFile(join(at, id + ".jsonl"), replies.flatMap((text) => [
      { type: "assistant", message: { content: [{ type: "text", text }] } },
      { type: "user", message: { content: "Go on" } },
    ]).map((line) => JSON.stringify(line) + "\n").join(""));
    await writeFile(join(home, `.claude/sessions/${pids[one.address]}.json`), JSON.stringify({ sessionId: id, cwd: "/" + one.address }));
  };
  const folder = await folderWith(`
const world = globalThis.choraleAloud;
export const agents = () => world.list;
export const terminals = () => [];
export const focused = () => world.focus;
export const setShared = () => {};
export const shared = (key) => key === "chorale-dev.conversations" ? world.views : null;
export const checking = () => false;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
export const home = () => world.home;
export const appHome = () => world.home;
export const { exec, hc } = world;
export const readTextFile = async (path) => (await import("node:fs/promises")).readFile(path, "utf8").catch(() => null);
export const writeTextFile = world.write;
export const pickFiles = async () => [];
export const nextCommand = () => world.command();
export const settings = () => ({});
export const layoutOptions = () => world.options;`, { "package.json": '{"type":"module"}' }, kit);
  const until = async (what, test, most = 6000) => {
    for (const end = Date.now() + most; Date.now() < end; await sleep(20)) if (await test()) return;
    assert.fail("Waited too long: " + what);
  };
  let running = {};
  const cxFor = (mine) => ({
    notify() {},
    sleep: async (ms) => (await sleep(ms), running === mine ? undefined : new Promise(() => {})),
    spawn(task) { void task(this); },
  });
  try {
    const long = "A **made-up** reply. " + "It goes on and on. ".repeat(40);
    await talk(wren, "wren-one", ["First [reply](https://a.test).", "```js\nsecret();\n```\n\n" + long]);
    await talk(rook, "rook-one", ["Rook speaks."]);
    const { default: Composer } = await import(pathToFileURL(join(folder, "composer.js")));
    let view, cx;
    const open = () => {
      running = {};
      cx = cxFor(running);
      view = new Composer();
      view.init({}, cx);
    };
    open();
    const state = () => view.sessions.get(view.key);
    const find = (el, name) => el?.name === name ? el : (el?.kids ?? []).map((kid) => find(kid, name)).find(Boolean);
    const label = (name) => find(view.render(), name)?.kids[0];
    const press = (name) => find(view.render(), name).clicks({}, cx);
    const look = async (one) => {
      world.focus = { terminal: one.address, tab: one.tab };
      await until("the conversation opens", () => state()?.target?.address === one.address && state().history);
    };
    const now = () => readFile(join(words, "now"), "utf8").catch(() => null);
    const quiet = async (why, act, most = 900) => {
      if (!view.aloud.reading) press("aloud-latest");
      await until("it speaks for: " + why, () => live.size === 1);
      const count = said.length;
      await sleep(150);
      const asked = Date.now();
      await act();
      await until("quiet after: " + why, () => live.size === 0 && said.length > count, most + 500);
      assert.ok(Date.now() - asked < most, why + " took " + (Date.now() - asked));
      await until("the button rests after: " + why, () => !view.aloud.reading);
      assert.equal(said.at(-1).at(-1), "stopped", why);
      assert.deepEqual((await readdir(words)).filter((name) => name.endsWith(".words")), []);
    };

    // Off until she turns it on, and never by itself.
    await look(wren);
    assert.equal(label("aloud-latest"), undefined);
    world.press("aloud");
    await until("the palette says where the switch is", () => /Settings › Look/.test(state().notice));
    assert.equal(view.aloud.reading, null);
    world.options = { read_aloud: true };
    await sleep(500);
    assert.deepEqual([label("aloud-latest"), label("aloud-0"), label("aloud-2"), said.length], ["Read aloud", "Read aloud", "Read aloud", 0]);

    // One reply, then rest.
    press("aloud-0");
    assert.deepEqual([label("aloud-latest"), label("aloud-0"), label("aloud-2")], ["Stop reading", "Stop", "Read aloud"]);
    await until("the first reply is read", () => said.length === 1);
    assert.deepEqual(said[0], ["saying First reply.", "done"]);
    await until("it rests", () => label("aloud-latest") === "Read aloud");
    await until("its file is cleared", async () => (await now()) === "");
    assert.equal(view.aloud.trouble(state()), "");

    // Every way out.
    await quiet("Stop reading", () => press("aloud-latest"));
    assert.ok(!said.at(-1).join().includes("secret"));
    assert.match(said.at(-1).join(), /Code/);
    press("aloud-2");
    await quiet("Stop under the reply", () => press("aloud-2"));
    world.press("aloud");
    await until("the palette starts it", () => view.aloud.reading);
    await quiet("the palette", () => world.press("aloud"));
    await quiet("Escape", () => view.render().keys({ key: "escape" }, cx));
    await quiet("typing or dictating", () => state().box.set_value("a"));
    await quiet("another key and then typing", () => (view.render().keys({ key: "a" }, cx), assert.ok(view.aloud.reading), state().box.set_value("ab")));
    await quiet("sending", () => {
      press("send");
      assert.equal(view.aloud.reading, null, "Send waited to stop the reading");
    });
    await until("the message goes", () => world.sent.length === 1 && !state().sending);
    await quiet("another singer", () => (world.focus = { terminal: "t2", tab: "t2" }));
    await look(wren);
    await quiet("Terminal", () => (world.views = { [keyOf(rook)]: true }));
    world.views[keyOf(wren)] = true;
    await until("Conversation comes back", () => label("aloud-latest") === "Read aloud");
    await quiet("closing the tab", () => (world.list = [rook]));
    world.list = [wren, rook];
    await look(wren);
    await quiet("turning it off", () => (world.options = { read_aloud: false }));
    world.options = { read_aloud: true };
    await quiet("closing the mod", () => view.close(cx));
    await quiet("a reload", async () => {
      open();
      await look(wren);
    });
    // Conversations are looked for every second and a half.
    await quiet("a new conversation with the same words", () => talk(wren, "wren-two", ["First reply.", long]), 2600);
    await until("the new one shows", () => state().history.path.includes("wren-two"));

    // A newer reply leaves the reading be, and Stop stays under the right one.
    const before = said.length;
    press("aloud-2");
    await talk(wren, "wren-two", ["Zero.", "First reply.", long, "Newer."]);
    await until("the newer reply shows", () => state().history.items.length === 8);
    assert.deepEqual([said.length, live.size, label("aloud-4"), label("aloud-2"), label("aloud-6")], [before, 1, "Stop", "Read aloud", "Read aloud"]);
    await quiet("Stop after a newer reply", () => press("aloud-4"));

    // A long one outlasts the helper's patience, because it is kept fresh.
    press("aloud-4");
    await sleep(7000);
    assert.deepEqual([live.size, label("aloud-latest")], [1, "Stop reading"]);
    await quiet("Stop after a long while", () => press("aloud-latest"));

    // Why it stopped belongs to that conversation, and its own news comes first.
    const inside = (el, words) => el === words || (el?.kids ?? []).some((kid) => inside(kid, words));
    const shows = (words) => inside(view.render(), words);
    const why = "Not reading aloud while Hex listens";
    world.hex = true;
    press("aloud-4");
    await until("Hex interrupts", () => shows(why));
    world.hex = false;
    await look(rook);
    assert.ok(!shows(why));
    state().hold = "Held message";
    assert.ok(shows("Held message"));
    state().hold = "";
    await look(wren);
    assert.ok(shows(why));
    wren.status = "blocked";
    assert.ok(!shows(why));
    wren.status = "idle";
    state().box.set_value("b");
    assert.ok(!shows(why));

    // A request is mentioned, and nothing it says is.
    wren.status = "blocked";
    press("aloud-latest");
    const heard = said.length;
    await until("the waiting request is mentioned", () => said.length > heard);
    assert.deepEqual(said.at(-1), ["saying Claude Code is waiting.", "saying Newer.", "done"]);
    await until("it rests again", async () => live.size === 0 && (await now()) === "");
    assert.equal(world.sent.length, 1);
  } finally {
    running = null;
    await rm(folder, { recursive: true, force: true });
    // A helper may still be putting its files away.
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

await Promise.all([drawn(), reads()]);
console.log("The Mac reads one reply when asked, and every way out silences it");
process.exit();
