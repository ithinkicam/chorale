// Answers from the phone, through the phone server's own code, to pretend
// singers in a separate core. It never touches a live terminal.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { liveApis } from "../../phone-api.js";
import { agentDirectory } from "../agents.js";

const core = homedir() + "/.local/bin/herdr-core";
const prompt = (name) => readFileSync(new URL(`../../../tests/fixtures/prompts/${name}.txt`, import.meta.url), "utf8");

// Draws a saved prompt, logs each key, and then does what the check asked for.
function pretend(log, app, name, then) {
  const say = (state) => process.stdout.write(`\x1b]7501;state=${state}\x1b\\`);
  const ask = (text) => {
    process.stdout.write("\x1b[2J\x1b[H" + text.trim().replaceAll("\n", "\r\n"));
    say(`blocked:app=${app}:kind=permission:msg=${Buffer.from("approve Bash").toString("base64")}`);
  };
  const first = prompt(name).split("\n").map((row) => row.slice(0, 76)).join("\n");
  let asked = 1;
  process.stdin.setRawMode(true);
  process.stdin.on("data", (key) => {
    appendFileSync(log, JSON.stringify({ asked, key: key.toString() }) + "\n");
    if (then === "nothing") return;
    asked++;
    if (then === "repeats") return ask(first);
    say("working:app=" + app);
    if (then === "asks") setTimeout(ask, 150, first);
  });
  ask(first);
  setInterval(() => {
    if (!existsSync(log + ".do")) return;
    const order = readFileSync(log + ".do", "utf8");
    rmSync(log + ".do");
    if (order === "quit") process.exit();
    asked++;
    ask(first.replaceAll("print(", "exit(").replaceAll("pantry", "attic"));
  }, 20);
}

const run = (env) => (file, args) =>
  new Promise((done) =>
    execFile(file, args, { env, timeout: 6000 }, (error, stdout) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout })));

async function answers() {
  // Core keeps its socket here, and a socket path has to be short.
  const home = await mkdtemp("/tmp/ca-");
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE, ...rest } = process.env;
  const env = { ...rest, HC_SESSION: "check" };
  for (const kind of ["STATE", "CONFIG", "DATA", "CACHE"]) env[`XDG_${kind}_HOME`] = join(home, kind);
  const exec = run(env);
  const until = async (what, look) => {
    for (const end = Date.now() + 8000; Date.now() < end; await sleep(40)) {
      const found = await look();
      if (found) return found;
    }
    assert.fail("Waited too long: " + what);
  };

  /** A phone: its own requests to one shared server. */
  const server = (beforeKeys = async () => {}) => {
    const directory = agentDirectory({
      run: async (file, args) => (args[0] === "keys" && (await beforeKeys()), exec(file, args)),
      readText: async () => "{}", pinned: null, sendEnabled: true, approvals: true,
    });
    const { agents } = liveApis({ host: "mac.test", login: "cami@test", source: null, directory });
    return async (address, answer, key) => {
      const body = answer && JSON.stringify({ key, id: crypto.randomUUID(), answer });
      const req = Object.assign(Readable.from(body ? [body] : []), {
        method: body ? "POST" : "GET", url: "/api/agents/" + address,
        headers: { host: "mac.test", "tailscale-user-login": "cami@test", origin: "https://mac.test", "x-chorale": "1", "content-type": "application/json" },
      });
      return new Promise((done) => {
        const res = { code: 200, setHeader() {}, writeHead: (code) => ((res.code = code), res), end: (text) => done({ code: res.code, ...(text ? JSON.parse(text) : {}) }) };
        agents(req, res);
      });
    };
  };
  let count = 0;
  async function singer(app, name, then) {
    const log = join(home, ++count + ".log");
    writeFileSync(log, "");
    const made = await exec(core, ["run", "--bg", "--json", "--", process.execPath, fileURLToPath(import.meta.url), "pretend", log, app, name, then]);
    const { address } = JSON.parse(made.stdout);
    const phone = server();
    const seen = await until(name + " asks", async () => {
      const snapshot = await phone(address);
      return snapshot.request?.choices.length && snapshot;
    });
    return {
      address, phone, seen,
      keys: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse),
      order: (word) => writeFileSync(log + ".do", word),
      tap: (choice, on = phone, by = seen) => on(address, { request: by.request.id, choice }, by.key),
    };
  }

  const cases = {
    async "each program's prompt takes the choice that was tapped"() {
      await Promise.all([["claude-code", "claude-bash", 3, "4"], ["codex", "codex-command", 1, "2"], ["antigravity", "agy-bash", 0, "1"], ["claude-code", "claude-trust", 1, "\x1b[B\r"]].map(async ([app, name, choice, key]) => {
        const wren = await singer(app, name, "works");
        assert.deepEqual(await wren.tap(choice), { code: 200, ok: true, outcome: "moved" }, name);
        assert.equal(wren.keys().map((k) => k.key).join(""), key, name);
      }));
    },
    async "a double tap and two phones make one press"() {
      const wren = await singer("claude-code", "claude-bash", "nothing");
      const other = server();
      const theirs = await other(wren.address);
      const all = await Promise.all([wren.tap(0), wren.tap(0), wren.tap(3, other, theirs)]);
      assert.equal(all.filter((r) => r.outcome === "waiting").length, 1);
      assert.equal(wren.keys().length, 1);
    },
    async "a retry after a lost reply doesn't answer the same question asked again"() {
      const wren = await singer("claude-code", "claude-bash", "repeats");
      await wren.tap(0);
      assert.equal((await wren.tap(0)).outcome, "spent");
      const { request } = await wren.phone(wren.address);
      assert.deepEqual([request.answered, request.choices], [true, []]);
      assert.deepEqual(wren.keys().map((k) => k.asked), [1]);
    },
    async "the same words after more work are a new request, with its own answer"() {
      const wren = await singer("claude-code", "claude-bash", "asks");
      await wren.tap(0);
      const next = await until("the second request", async () => {
        const snapshot = await wren.phone(wren.address);
        return snapshot.request?.id !== wren.seen.request.id && snapshot.request?.choices.length && snapshot;
      });
      assert.equal((await wren.tap(0)).outcome, "spent");
      assert.equal(wren.keys().length, 1);
      await wren.tap(3, wren.phone, next);
      assert.deepEqual(wren.keys().map((k) => [k.asked, k.key]), [[1, "1"], [2, "4"]]);
    },
    async "a request answered on the Mac, or changed while Cami reads, takes nothing from the phone"() {
      const [wren, rook] = await Promise.all([singer("claude-code", "claude-bash", "works"), singer("codex", "codex-command", "works")]);
      await exec(core, ["keys", wren.address, "4"]);
      await until("the Mac's key arrives", () => wren.keys().length);
      assert.equal((await wren.tap(0)).code, 409);
      assert.equal(wren.keys().length, 1);
      rook.order("change");
      await until("the request changes", async () => /attic/.test((await rook.phone(rook.address)).request?.text));
      assert.equal((await rook.tap(0)).code, 409);
      assert.equal(rook.keys().length, 0);
    },
    async "a closed session takes nothing, and neither does whoever comes next"() {
      const wren = await singer("claude-code", "claude-bash", "works");
      wren.order("quit");
      await until("it closes", async () => (await wren.phone(wren.address)).code === 404);
      const rook = await singer("claude-code", "claude-bash", "works");
      assert.equal((await wren.tap(0)).code, 404);
      assert.equal((await rook.tap(0, rook.phone, { ...rook.seen, request: wren.seen.request })).code, 409);
      assert.deepEqual([wren.keys(), rook.keys()], [[], []]);
    },
  };
  try {
    await Promise.all(Object.entries(cases).map(([name, work]) => test(name, work)));
    // Known gap: keys has no guard, so a change after the last look still gets the press.
    await test("the gap between the last look and the press is still there", async () => {
      const wren = await singer("claude-code", "claude-bash", "works");
      const slow = server(async () => (wren.order("change"), sleep(300)));
      const seen = await slow(wren.address);
      await wren.tap(0, slow, seen);
      assert.deepEqual(wren.keys().map((k) => k.asked), [2]);
    });
  } finally {
    await exec(core, ["server", "stop"]);
    await rm(home, { recursive: true, force: true });
  }
}

if (process.argv[2] === "pretend") pretend(...process.argv.slice(3));
else await answers();
