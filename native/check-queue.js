// Follow-ups in the real Mac composer, two ways. Herdr's hidden check window
// draws each state. Then the composer's own code sends to pretend singers in a
// separate core. Neither touches the open app or any live terminal.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { folderWith, kit } from "./fake.js";

// A pretend singer: reports status as an agent does and logs what is typed.
function pretend(log) {
  const say = (state) => process.stdout.write(`\x1b]7501;state=${state}:app=claude-code\x1b\\`);
  let typed = "", ends = 0, back = 0;
  process.stdin.setRawMode(true);
  process.stdin.on("data", (data) => {
    typed += data;
    const text = /\x1b\[200~([\s\S]*?)\x1b\[201~\r/.exec(typed)?.[1];
    if (text === undefined) return;
    typed = "";
    appendFileSync(log, JSON.stringify({ text, busy: ends > 0 || back > 0 }) + "\n");
    ends = Date.now() + 1500;
    say("working");
  });
  process.stdout.write("\x1b[?2004h");
  say("idle");
  setInterval(() => {
    if (back && Date.now() > back) (back = 0), (ends = Date.now() + 1500), say("working");
    if (ends && Date.now() > ends) (ends = 0), say("done");
    if (!existsSync(log + ".do")) return;
    const order = readFileSync(log + ".do", "utf8");
    rmSync(log + ".do");
    if (order === "quit") process.exit();
    // A stop hook that takes this long, then sends the singer back to work.
    const hook = /^hook (\d+)$/.exec(order)?.[1];
    if (hook) {
      back = Date.now() + Number(hook);
      ends = 0;
      return say("done");
    }
    ends = order === "working" ? Infinity : 0;
    say(order);
  }, 50);
}

const run = (file, args, options) =>
  new Promise((done) =>
    execFile(file, args, { timeout: 40000, ...options }, (error, stdout, stderr) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })));

const agent = { address: "t1", tab: "a", app: "claude-code", program: { key: "claude-code", name: "Claude Code" } };
async function draw(status, change = "", plain = false) {
  const folder = await folderWith(`
export const agents = () => [${JSON.stringify({ ...agent, status })}];
export const terminals = () => [];
export const focused = () => ({ terminal: "t1", tab: "a" });
export const setShared = () => {};
export const shared = (key) => key === "chorale-dev.conversations" ? { [JSON.stringify(["t1", "a", "claude-code", "claude-code"])]: true } : key === "chorale-dev.words-only" && ${plain} ? [JSON.stringify(["claude-code","/one"])] : null;
export const checking = () => true;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
const none = () => null;
export const window = () => ({ visible: true });
export const layoutOptions = () => ({});
export { none as writeTextFile, none as hc, none as exec, none as appHome, none as home, none as pickFiles, none as nextCommand, none as readTextFile, none as settings };`,
  { "mod.json": '{"place":"none"}', "main.js": `
import Composer from "./composer.js";
import { TextareaState, ScrollHandle } from "gpui-base";
import { newQueue, enqueue, setAside } from "./queue.js";
export default class Check extends Composer {
  init(props, cx) {
    super.init(props, cx);
    this.key = JSON.stringify(["t1", "a", "claude-code", "claude-code"]);
    const box = TextareaState.new({ rows: 3 });
    box.set_value("Draft");
    const state = { id: 1, images: [], queue: newQueue(), box, scroll: ScrollHandle.new(), expanded: new Set(), pictures: new Map(),
      diagrams: new Map(), notice: "", note: "", conversation: "/one", history: { path: "/one", items: [] }, target: ${JSON.stringify(agent)} };
    const add = (text, images = [], path = "/one") => enqueue(state.queue, { text, images }, path);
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

const has = (spec, ...texts) => {
  for (const text of texts) assert.ok(spec.includes(text), text + "\n" + spec);
};
async function drawn() {
  const [idle, working, queued, aside, blocked, reset, figure, note] = await Promise.all([
    draw("idle"),
    draw("working"),
    draw("working", 'add("Then the\\nsecond thing", ["/x"]); add("And a third");'),
    draw("idle", 'add("Left over"); setAside(state.queue, "New conversation");'),
    draw("blocked"),
    draw("idle", 'add("Later"); state.history.items = [{ role: "stop", when: null, until: Date.now() - 1000 }];'),
    draw("working", `box.set_value(""); const file = "mods/chorale-composer/.noticing/made-up.svg";
      state.figure = { mine: 1, files: [file, "mods/chorale-composer/.noticing/other.svg"], file, up: true };`),
    draw("idle", `state.left = { path: "/one", line: "The made-up program is laid out.", next: "Set the last page.", needs: "Which names?",
      suggests: "Everyone who helped.", at: Date.now(), progress: "ended" }; state.opened = "/one";`),
  ]);
  const plain = await draw("working", 'add("Still queued"); state.history.items = [{ role:"you", text:"One more?" }, { role:"agent", text:"Yes." }];', true);
  has(plain, "Faces", "Cami", "One more?", "Yes.", "Still queued");
  assert.ok(!plain.includes("director.svg") && !idle.includes("show-portraits"));
  has(idle, 'text "Send ⌘↵"', "Send now");
  has(working, 'text "Queue ⌘↵"', "Queue for the next turn");
  has(blocked, 'text "Send ⌘↵"', "Send now. Unavailable: Check terminal");
  for (const spec of [idle, working, blocked]) assert.ok(!spec.includes("follow-up"), spec);
  has(queued, "2 follow-ups queued · next goes when", 'text "Then the second thing · 1 image"', 'text "And a third"',
    "Edit follow-up: And a third", "Remove follow-up: And a third");
  has(reset, 'text "Send ⌘↵"', "1 follow-up queued");
  // Herdr itself has to accept every style the figure uses.
  has(figure, "noticing-1", "made-up.svg", "other.svg");
  assert.ok(!idle.includes("noticing"), idle);
  has(note, "Where we left off", "The made-up program is laid out.", "Question when written", "Read on", "bookmark.svg");
  assert.ok(!idle.includes("Where we left off"), idle);
  has(aside, "1 follow-up set aside", 'text "New conversation"', 'text "Send ⌘↵"');
}

async function sends() {
  // Core keeps its socket here, and a socket path has to be short.
  const home = await mkdtemp("/tmp/cq-");
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE, ...rest } = process.env;
  const env = { ...rest, HC_SESSION: "check" };
  for (const kind of ["STATE", "CONFIG", "DATA", "CACHE"]) env[`XDG_${kind}_HOME`] = join(home, kind);
  const calls = [];
  const world = globalThis.choraleQueue = {
    list: [], focus: null, views: {}, home,
    exec: (file, args) => run(file, args, { env }),
    hc: (args) => (calls.push(args), run("hc", args, { env })),
  };
  const folder = await folderWith(`
const world = globalThis.choraleQueue;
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
export const readTextFile = async (path) => (await import("node:fs/promises")).readFile(path, "utf8");
export const pickFiles = async () => [];
export const nextCommand = () => new Promise(() => {});
export const settings = () => ({});
export const layoutOptions = () => ({});
export const writeTextFile = async () => null;`, { "package.json": '{"type":"module"}' }, kit);
  const snapshot = join(home, "mods/chorale-composer/snapshot");
  await mkdir(join(home, "mods/chorale-composer"), { recursive: true });
  await mkdir(join(home, ".claude/sessions"), { recursive: true });
  await writeFile(snapshot, "#!/bin/sh\nexit 0\n");
  await chmod(snapshot, 0o700);

  const until = async (what, test, most = 9000) => {
    for (const end = Date.now() + most; Date.now() < end; await sleep(40)) if (await test()) return;
    assert.fail("Waited too long: " + what);
  };
  const get = async (address) => JSON.parse((await run("hc", ["get", address, "--json"], { env })).stdout);
  async function singer(name, session = name) {
    const log = join(home, name + ".log");
    writeFileSync(log, "");
    const made = await run("hc", ["run", "--bg", "--json", "--", process.execPath, new URL(import.meta.url).pathname, "pretend", log], { env });
    assert.equal(made.code, 0, made.stderr);
    const one = {
      ...agent, address: JSON.parse(made.stdout).address, tab: name,
      got: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse),
      order: (word) => writeFileSync(log + ".do", word),
      async talk(id) {
        const { foreground } = await get(one.address);
        const cwd = "/" + name, path = join(home, ".claude/projects/-" + name, id + ".jsonl");
        await mkdir(join(home, ".claude/projects/-" + name), { recursive: true });
        await writeFile(path, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }] } }) + "\n");
        await writeFile(join(home, `.claude/sessions/${foreground.pid}.json`), JSON.stringify({ sessionId: id, cwd }));
      },
    };
    await until(name + " reports", async () => {
      const { status, foreground } = await get(one.address);
      return status?.state === "idle" && foreground?.pid;
    });
    if (session) await one.talk(session);
    world.views[JSON.stringify([one.address, one.tab, one.app, one.program.key])] = true;
    world.list.push(one);
    return one;
  }
  let on = true;
  const cx = { notify() {}, sleep: async (ms) => (on ? sleep(ms) : new Promise(() => {})), spawn: (task) => void task(cx) };
  try {
    const singers = await Promise.all([singer("wren"), singer("rook"), singer("dove", null), singer("lark"), singer("finch"), singer("robin")]);
    const [wren, rook, dove, lark, finch, robin] = singers;
    (async () => {
      while (on) {
        await Promise.all(singers.map(async (one) => {
          const { status, state } = await get(one.address);
          if (state === "finished") world.list = world.list.filter((a) => a !== one);
          else one.status = status.state === "error" ? "blocked" : status.state;
        }));
        await sleep(60);
      }
    })();
    const { default: Composer } = await import(pathToFileURL(join(folder, "composer.js")));
    const view = new Composer();
    view.init({}, cx);
    const state = () => view.sessions.get(view.key);
    const find = (el, name) => el?.name === name ? el : (el?.kids ?? []).map((kid) => find(kid, name)).find(Boolean);
    const label = () => find(view.render(), "send")?.kids[0];
    const look = async (one, known = true) => {
      world.focus = { terminal: one.address, tab: one.tab };
      await until("the composer opens", () => state()?.target?.address === one.address && (!known || state().conversation));
    };
    const click = (text, name = "send") => {
      if (text !== null) state().box.set_value(text);
      find(view.render(), name).clicks({}, cx);
    };
    const enter = (text, secondary = true) => (state().box.set_value(text), state().box.enter(cx, secondary));
    const settled = () => until("the draft is dealt with", () => !state().sending);
    const texts = (one) => one.got().map((m) => m.text);

    // Done, then sent back to work by a stop hook. The message waits for the real end.
    await look(finch);
    finch.order("working");
    await until("finch works", () => label() === "Queue ⌘↵");
    enter("after the hook");
    await settled();
    finch.order("hook 3500");

    // While the queue waits, its messages can still be taken back, and Send doesn't wait.
    await look(robin);
    robin.order("working");
    await until("robin works", () => label() === "Queue ⌘↵");
    for (const text of ["edited", "removed"]) {
      enter(text);
      await settled();
    }
    robin.order("done");
    await until("robin rests", () => robin.status === "done");
    const [edited, removed] = state().queue.waiting;
    click(null, "follow-up-Remove-" + removed.id);
    click(null, "follow-up-Edit-" + edited.id);
    assert.deepEqual([state().box.value(), state().queue.waiting.length, label()], ["edited", 0, "Send ⌘↵"]);
    click("edited by hand");
    await until("Send goes at once to a resting singer", () => texts(robin).length === 1, 2000);
    await settled();

    await look(wren);
    assert.equal(label(), "Send ⌘↵");
    click("one");
    await until("Send goes at once", () => texts(wren).length === 1);
    await settled();
    wren.order("working");
    await until("the button changes", () => label() === "Queue ⌘↵");
    enter("only a line", false);
    assert.equal(state().box.value(), "only a line\n");
    enter("two\nlines");
    state().box.enter(cx, true);
    await settled();
    assert.deepEqual(state().queue.waiting.map((i) => i.text), ["two\nlines"]);
    assert.equal(state().box.value(), "");
    const image = "/tmp/chorale-images/00000000-0000-4000-8000-000000000001.png";
    state().images = [image];
    click("three");
    await settled();
    click("four");
    await settled();
    assert.deepEqual([state().images, state().queue.waiting.length], [[], 3]);

    // A prompt holds the queue, and Send still refuses.
    wren.order("blocked");
    await until("the prompt shows", () => wren.status === "blocked");
    enter("answer");
    assert.match(state().notice, /Check terminal · draft kept/);
    await sleep(4800);
    assert.equal(texts(wren).length, 1);
    state().box.set_value("");

    // The rest goes in order while Cami looks at someone else.
    const wrens = state();
    await look(rook);
    assert.deepEqual([label(), state().queue.waiting.length], ["Send ⌘↵", 0]);
    rook.order("working");
    await until("rook works", () => label() === "Queue ⌘↵");
    enter("for the old conversation");
    await settled();
    await rook.talk("rook-two");
    wren.order("done");
    rook.order("done");
    await until("a cleared conversation sets it aside", () => state().queue.aside[0]?.why === "New conversation");
    assert.equal(label(), "Send ⌘↵");
    click(null, "follow-up-Edit-" + state().queue.aside[0].id);
    assert.deepEqual([state().box.value(), state().queue.aside.length], ["for the old conversation", 0]);

    await look(lark);
    lark.order("working");
    await until("lark works", () => label() === "Queue ⌘↵");
    enter("too late");
    await settled();
    const larks = state();
    lark.order("quit");
    await until("a closed terminal sets it aside", () => larks.queue.aside[0]?.why === "Terminal closed");

    // With no known conversation there is nothing safe to queue for.
    await look(dove, false);
    dove.order("working");
    await until("dove works", () => dove.status === "working");
    enter("kept");
    assert.deepEqual([label(), state().box.value(), state().notice], ["Send ⌘↵", "kept", "Wait for idle · draft kept"]);

    await until("every follow-up arrives", () => texts(wren).length === 4, 40000);
    await sleep(2500);
    assert.deepEqual(wren.got(), ["one", "two\nlines", "three\n\nPlease view the attached local image:\n" + image, "four"]
      .map((text) => ({ text, busy: false })));
    assert.deepEqual([wrens.queue.waiting, wrens.queue.aside], [[], []]);
    assert.deepEqual(finch.got(), [{ text: "after the hook", busy: false }]);
    assert.deepEqual(robin.got(), [{ text: "edited by hand", busy: false }]);
    assert.deepEqual([rook, lark, dove].flatMap(texts), []);
    assert.ok(!calls.flat().includes("--force"));
  } finally {
    on = false;
    await run("hc", ["server", "stop"], { env });
    await rm(folder, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
}

if (process.argv[2] === "pretend") pretend(process.argv[3]);
else {
  await Promise.all([drawn(), sends()]);
  console.log("Follow-ups wait for the turn, go once in order, and are set aside when in doubt");
  process.exit();
}
