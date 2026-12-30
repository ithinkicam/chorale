// Isolated UI and restart check for durable Mac Herdr Conversation text drafts.
// Uses Herdr's hidden check window and a temporary home folder with made-up data.
// Never touches the live app, live Herdr state, staged mod, or real terminals.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { folderWith, kit } from "./fake.js";

const ID_1 = "aaaaaaa1-1111-4111-8111-111111111111";
const ID_2 = "bbbbbbb2-2222-4222-8222-222222222222";
const ID_3 = "ccccccc3-3333-4333-8333-333333333333";

const run = (file, args, options) =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 20000, ...options }, (error, stdout, stderr) =>
      resolve({
        code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
        stdout: stdout ?? "",
        stderr: stderr ?? "",
      }),
    ),
  );

const agent = {
  address: "t1",
  tab: "a",
  app: "claude-code",
  status: "idle",
  program: { key: "claude-code", name: "Claude Code" },
};

async function drawSpec(setup) {
  const appHome = await mkdtemp(join(tmpdir(), "cd-app-"));
  const folder = await folderWith(
    `
export const agents = () => [${JSON.stringify(agent)}];
export const terminals = () => [];
export const focused = () => ({ terminal: "t1", tab: "a" });
export const setShared = () => {};
export const shared = (key) => key === "chorale-dev.conversations"
  ? { [JSON.stringify(["t1", "a", "claude-code", "claude-code"])]: true }
  : null;
export const checking = () => true;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
const none = () => null;
export const window = () => ({ visible: true });
export const layoutOptions = () => ({});
export { none as writeTextFile, none as hc, none as exec, none as appHome, none as home, none as pickFiles, none as nextCommand, none as readTextFile, none as settings };`,
    {
      "mod.json": '{"place":"none"}',
      "main.js": `
import Composer from "./composer.js";
import { TextareaState, ScrollHandle } from "gpui-base";
import { newQueue } from "./queue.js";
export default class Check extends Composer {
  init(props, cx) {
    super.init(props, cx);
    this.key = JSON.stringify(["t1", "a", "claude-code", "claude-code"]);
    const box = TextareaState.new({ rows: 3 });
    const state = {
      id: 1, images: [], queue: newQueue(), box, scroll: ScrollHandle.new(),
      expanded: new Set(), pictures: new Map(), diagrams: new Map(),
      notice: "", note: "", conversation: "/one",
      history: { path: "/one", sessionId: ${JSON.stringify(ID_1)}, items: [] },
      target: ${JSON.stringify(agent)},
    };
    ${setup}
    this.sessions.set(this.key, state);
  }
}`,
    },
  );
  try {
    const { code, stdout, stderr } = await run(
      "herdr-app",
      ["check", folder, "--print-spec"],
      { env: { ...process.env, HERDR_APP_HOME: appHome } },
    );
    assert.equal(code, 0, stdout + stderr);
    return stdout;
  } finally {
    await rm(folder, { recursive: true, force: true });
    await rm(appHome, { recursive: true, force: true });
  }
}

async function checkDrawnStates() {
  const [normal, restore, failure] = await Promise.all([
    drawSpec('box.set_value("Unsent draft");'),
    drawSpec(`
      box.set_value("");
      this.drafts = {
        ...this.drafts,
        canRestore: () => true,
        trouble: () => "",
        restorePrevious: async () => ({ ok: true }),
      };
    `),
    drawSpec(`
      box.set_value("Still here");
      this.drafts = {
        ...this.drafts,
        canRestore: () => false,
        trouble: () => "Draft storage couldn’t save · draft kept",
      };
    `),
  ]);
  assert.ok(!normal.includes("Restore previous"), normal);
  assert.ok(restore.includes("Restore previous"), restore);
  assert.ok(restore.includes("Restore previous draft for this conversation"), restore);
  assert.ok(failure.includes("Draft storage couldn’t save · draft kept"), failure);
  assert.ok(failure.includes("Textarea #0"), failure);
}

async function checkRestartRoundTrip() {
  const home = await mkdtemp(join(tmpdir(), "cd-home-"));
  const draftsDir = join(home, ".local/share/chorale/drafts");
  const sharedWrites = [];
  const sent = [];
  let sendCode = 0;

  const t1 = { ...agent, address: "t1", tab: "a" };
  const t2 = { ...agent, address: "t2", tab: "b", app: "codex", program: { key: "codex", name: "Codex" } };

  const world = (globalThis.choraleDraftCheck = {
    home,
    list: [t1, t2],
    focus: { terminal: "t1", tab: "a" },
    views: {
      [JSON.stringify([t1.address, t1.tab, t1.app, t1.program.key])]: true,
      [JSON.stringify([t2.address, t2.tab, t2.app, t2.program.key])]: true,
    },
    pages: {
      t1: { sessionId: ID_1, path: `/madeup/${ID_1}.jsonl`, items: [] },
      t2: { id: ID_2, path: `/madeup/rollout-${ID_2}.jsonl`, items: [] },
    },
    setShared(key, value) {
      sharedWrites.push([key, value]);
    },
    async read(path) {
      try {
        return await readFile(path, "utf8");
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
    },
    async write(path, text, expected) {
      let existing = null;
      try {
        existing = await readFile(path, "utf8");
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      if (expected !== existing) {
        const err = new Error("stale snapshot");
        err.code = "ECONFLICT";
        throw err;
      }
      await writeFile(path, text, { encoding: "utf8", mode: 0o644 });
    },
    exec: (file, args = []) => run(file, args),
    async hc(args) {
      if (args[0] === "get") {
        return {
          code: 0,
          stdout: JSON.stringify({
            address: args[1],
            created_ms: 100,
            foreground: { pid: args[1] === "t1" ? 101 : 102 },
            status: { state: "idle" },
            turn: 1,
          }),
          stderr: "",
        };
      }
      if (args[0] === "send") {
        sent.push(args.at(-1));
        if (sendCode !== 0) {
          return {
            code: sendCode,
            stdout: "",
            stderr: JSON.stringify({ error: { kind: "blocked" } }),
          };
        }
        return {
          code: 0,
          stdout: JSON.stringify({ started: true, turn: 2 }),
          stderr: "",
        };
      }
      return { code: 1, stdout: "", stderr: "" };
    },
  });

  const folder = await folderWith(
    `
const world = globalThis.choraleDraftCheck;
export const agents = () => world.list;
export const terminals = () => [];
export const focused = () => world.focus;
export const shared = (key) => key === "chorale-dev.conversations" ? world.views : null;
export const setShared = (key, value) => world.setShared(key, value);
export const checking = () => false;
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
export const home = () => world.home;
export const appHome = () => world.home;
export const window = () => ({ visible: true });
export const layoutOptions = () => ({});
export const settings = () => ({});
export const pickFiles = async () => [];
export const nextCommand = () => new Promise(() => {});
export const readTextFile = (path) => world.read(path);
export const writeTextFile = (path, text, expected) => world.write(path, text, expected);
export const hc = (args) => world.hc(args);
export const exec = (file, args) => world.exec(file, args);`,
    {
      "package.json": '{"type":"module"}',
      "reader.js": `export const readConversation = async (agent) => globalThis.choraleDraftCheck.pages[agent.address] ?? null;
export const findSession = async () => null;`,
    },
    kit,
  );

  const settle = async (check, label, timeoutMs = 4000) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await check()) return;
      await sleep(30);
    }
    assert.fail("Timed out waiting for: " + label);
  };
  const find = (el, name) =>
    el?.name === name ? el : (el?.kids ?? []).map((kid) => find(kid, name)).find(Boolean);

  const startComposer = async () => {
    let on = true;
    const cx = {
      notify() {},
      sleep: (ms) => (on ? sleep(ms) : new Promise(() => {})),
      spawn: (task) => void task(cx),
    };
    const { default: Composer } = await import(
      pathToFileURL(join(folder, "composer.js")).href + "?t=" + Math.random()
    );
    const view = new Composer();
    view.init({}, cx);
    return {
      view,
      cx,
      state: () => view.sessions.get(view.key),
      stop: async () => {
        on = false;
        await view.close();
      },
    };
  };

  try {
    // 1. Open t1, type a draft, switch to t2, type a separate draft, close (restart).
    const first = await startComposer();
    await settle(() => first.state()?.history?.sessionId === ID_1, "t1 history loaded");
    first.state().box.set_value("Made-up long draft for singer one\nSecond line.");

    world.focus = { terminal: "t2", tab: "b" };
    await settle(() => first.state()?.target?.address === "t2" && first.state()?.history?.id === ID_2, "t2 loaded");
    first.state().box.set_value("Separate draft for singer two");
    await first.stop();

    // Verify private directory and file modes outside staged mod.
    assert.equal((await lstat(draftsDir)).mode & 0o777, 0o700);
    const savedFiles = await readdir(draftsDir);
    assert.equal(savedFiles.length, 2);
    for (const file of savedFiles) {
      assert.equal((await lstat(join(draftsDir, file))).mode & 0o777, 0o600);
    }

    // 2. Restart composer: both drafts come back to their exact conversations.
    world.focus = { terminal: "t1", tab: "a" };
    const second = await startComposer();
    await settle(
      () => second.state()?.box.value() === "Made-up long draft for singer one\nSecond line.",
      "t1 draft restored after restart",
    );
    world.focus = { terminal: "t2", tab: "b" };
    await settle(
      () => second.state()?.box.value() === "Separate draft for singer two",
      "t2 draft restored after restart",
    );

    // 3. /clear on t2 changes conversation UUID: draft does NOT transfer.
    const t2State = second.state();
    world.pages.t2 = { id: ID_3, path: `/madeup/rollout-${ID_3}.jsonl`, items: [] };
    await settle(() => second.state()?.history?.id === ID_3, "t2 cleared");
    assert.match(second.view.drafts.trouble(t2State), /prior conversation/i);
    t2State.box.set_value("");
    await settle(() => second.view.drafts.trouble(t2State) === "", "detached cleared");

    // 4. Accidental clear on t1 -> restart -> explicit restore button brings it back.
    world.focus = { terminal: "t1", tab: "a" };
    await settle(() => second.state()?.target?.address === "t1", "back on t1");
    second.state().box.set_value("");
    await second.stop();

    const third = await startComposer();
    await settle(
      () => third.state()?.history?.sessionId === ID_1 && !!find(third.view.render(), "restore-draft"),
      "restore button shown after restart",
    );
    assert.equal(third.state().box.value(), "");
    find(third.view.render(), "restore-draft").clicks({}, third.cx);
    await settle(
      () => third.state().box.value() === "Made-up long draft for singer one\nSecond line.",
      "explicit restore applied",
    );

    // 5. Failed send keeps the draft saved; confirmed send clears it.
    sendCode = 1;
    find(third.view.render(), "send").clicks({}, third.cx);
    await settle(() => !third.state().sending && third.state().notice.includes("Not sent"), "failed send");
    assert.equal(third.state().box.value(), "Made-up long draft for singer one\nSecond line.");

    sendCode = 0;
    find(third.view.render(), "send").clicks({}, third.cx);
    await settle(() => !third.state().sending && third.state().box.value() === "", "confirmed send cleared");
    assert.equal(sent.length, 2);
    assert.deepEqual(sent, [
      "Made-up long draft for singer one\nSecond line.",
      "Made-up long draft for singer one\nSecond line.",
    ]);
    await third.stop();

    // 6. Confirm sent draft stays cleared after another restart.
    const fourth = await startComposer();
    await settle(() => fourth.state()?.history?.sessionId === ID_1, "fourth start");
    assert.equal(fourth.state().box.value(), "");
    assert.equal(find(fourth.view.render(), "restore-draft"), undefined);
    await fourth.stop();

    // 7. Confirm nothing was ever written to shared preferences.
    assert.deepEqual(sharedWrites, []);
  } finally {
    await rm(folder, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
}

await Promise.all([checkDrawnStates(), checkRestartRoundTrip()]);
console.log("Isolated durable drafts UI and restart checks passed");
