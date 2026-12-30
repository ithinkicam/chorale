// Guarded phone interrupt: unit and route checks with fake herdr-core only.
// Never touches a live singer or sends raw keys.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { liveApis } from "../../../../scripts/phone-api.js";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { interruptible } from "../../../../scripts/phone/interrupt.js";
import { phoneQueue } from "../../../../scripts/phone/queue.js";
import { reactRoute } from "../../../../scripts/phone/answers/react.js";

const host = "test.example";
const own = {
  host,
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }),
};
const write = { ...own, origin: `https://${host}`, "x-chorale": "1", "content-type": "application/json" };
const talkPath = "/chorale/react/api/talk/agents/t9";
const stopPath = talkPath + "/interrupt";
const readOnlyPath = "/chorale/react/api/agents/t9";

function fakeSource(state, overrides = {}) {
  return {
    identity: () => ({
      address: state.address ?? "t9",
      name: "Invented Wren",
      app: state.app ?? "claude-code",
      created: state.created ?? 1000,
      pid: state.pid ?? 42,
      path: state.path ?? "/made-up/s1.jsonl",
      draftKey: state.draftKey ?? "draft-1",
      allowed: state.allowed ?? true,
    }),
    read: async () => ({
      name: "Invented Wren",
      app: state.app ?? "claude-code",
      address: state.address ?? "t9",
      status: state.status ?? "working",
      draftKey: state.draftKey ?? "draft-1",
      transcript: state.transcript ?? true,
      readOnly: state.readOnly === true,
      terminalOnly: state.terminalOnly === true,
      canSend: false,
      turns: [{ id: "1", by: "Cami", text: "Run check" }],
      ...(state.stop ? { stop: state.stop } : {}),
    }),
    lastStop: async () => null,
    send: async () => {
      state.calls.push(["send"]);
      return { turn: 99, landed: "started" };
    },
    ...overrides,
  };
}

function fakeRun(state) {
  return async (_file, args) => {
    state.calls.push(args);
    const [verb] = args;
    if (verb === "get") {
      return {
        code: 0,
        stdout: JSON.stringify({
          state: state.terminalState ?? "live",
          created_ms: state.coreCreated ?? 1000,
          foreground: { pid: state.corePid ?? 42 },
          status: { app: state.coreApp ?? "claude-code", state: state.coreStatus ?? "working" },
          turn: state.coreTurn ?? 7,
        }),
      };
    }
    if (verb === "interrupt") {
      await state.beforeInterrupt?.();
      if (state.interruptThrows) throw state.interruptThrows;
      if (state.interruptResult) return state.interruptResult;
      return { code: 0, stdout: JSON.stringify({ key: "esc", outcome: state.outcome ?? "stopped" }) };
    }
    throw Error("unexpected verb: " + verb);
  };
}

test("interruptible exposes turn only when verified working on a known reporting harness", async () => {
  const state = { calls: [] };
  const record = { created_ms: 1000, foreground: { pid: 42 }, status: { app: "claude-code" } };
  const identify = async (now) => ({
    app: now.status.app,
    created: now.created_ms,
    pid: now.foreground.pid,
    path: state.identifiedPath ?? "/made-up/s1.jsonl",
    ...(state.identifyFailed ? { failed: true } : {}),
  });
  const wrap = (overrides = {}, enabled = true) =>
    interruptible(fakeSource(state, overrides), {
      address: state.address ?? "t9",
      record,
      run: fakeRun(state),
      enabled,
      identify,
      timeoutSeconds: 2,
    });

  // Valid codex / claude-code working turn.
  let seen = await wrap().read();
  assert.deepEqual(seen.interrupt, { turn: 7 });

  state.app = "codex";
  state.coreApp = "codex";
  seen = await wrap().read();
  assert.deepEqual(seen.interrupt, { turn: 7 });

  // Unsupported or read-only harnesses fail closed.
  for (const app of ["antigravity", "opencode", "lyra", "sh"]) {
    state.app = app;
    state.coreApp = app;
    assert.equal((await wrap().read()).interrupt, undefined, app);
  }
  state.app = "claude-code";
  state.coreApp = "claude-code";

  // Remote address fails closed.
  state.address = "mini/t9";
  assert.equal((await wrap().read()).interrupt, undefined);
  state.address = "t9";

  // Non-working states and uncertain identity fail closed.
  for (const coreStatus of ["idle", "done", "blocked", "error", "unknown"]) {
    state.coreStatus = coreStatus;
    assert.equal((await wrap().read()).interrupt, undefined, coreStatus);
  }
  state.coreStatus = "working";
  state.status = "idle";
  assert.equal((await wrap().read()).interrupt, undefined);
  state.status = "working";
  state.coreTurn = "7";
  assert.equal((await wrap().read()).interrupt, undefined);
  state.coreTurn = -1;
  assert.equal((await wrap().read()).interrupt, undefined);
  state.coreTurn = 7;
  state.identifiedPath = "/made-up/other.jsonl";
  assert.equal((await wrap().read()).interrupt, undefined);
  state.identifiedPath = "/made-up/s1.jsonl";
  state.identifyFailed = true;
  assert.equal((await wrap().read()).interrupt, undefined);
  state.identifyFailed = false;
  state.allowed = false;
  assert.equal((await wrap().read()).interrupt, undefined);
  state.allowed = true;
  assert.equal((await wrap({}, false).read()).interrupt, undefined);

  // Zero interrupt or keys calls occurred during reads.
  assert.equal(state.calls.some(([verb]) => verb === "interrupt" || verb === "keys"), false);
});

test("interruptible refuses stale session, turn, app, or non-working target without pressing any key", async () => {
  const state = { calls: [] };
  const record = { created_ms: 1000, foreground: { pid: 42 }, status: { app: "claude-code" } };
  const identify = async (now) => ({
    app: now.status.app,
    created: now.created_ms,
    pid: now.foreground.pid,
    path: state.identifiedPath ?? "/made-up/s1.jsonl",
  });
  const source = interruptible(fakeSource(state), {
    address: "t9",
    record,
    run: fakeRun(state),
    enabled: true,
    identify,
    timeoutSeconds: 2,
  });

  const checks = [
    ["wrong draftKey", () => source.interrupt("other", 7)],
    ["wrong turn", () => source.interrupt("draft-1", 6)],
    ["bad turn", () => source.interrupt("draft-1", "7")],
    ["idle core", () => ((state.coreStatus = "idle"), source.interrupt("draft-1", 7))],
    ["blocked core", () => ((state.coreStatus = "blocked"), source.interrupt("draft-1", 7))],
    ["finished core", () => ((state.coreStatus = "working"), (state.terminalState = "finished"), source.interrupt("draft-1", 7))],
    ["new created_ms", () => ((state.terminalState = "live"), (state.coreCreated = 1001), source.interrupt("draft-1", 7))],
    ["new pid", () => ((state.coreCreated = 1000), (state.corePid = 99), source.interrupt("draft-1", 7))],
    ["new app", () => ((state.corePid = 42), (state.coreApp = "opencode"), source.interrupt("draft-1", 7))],
    ["new session file", () => ((state.coreApp = "claude-code"), (state.identifiedPath = "/made-up/s2.jsonl"), source.interrupt("draft-1", 7))],
  ];
  for (const [label, runCheck] of checks) {
    let held = false;
    state.calls = [];
    await assert.rejects(
      () =>
        label === "wrong turn"
          ? source.interrupt("draft-1", 6, async () => (held = true))
          : runCheck(),
      (err) => err?.status === 409,
      label,
    );
    assert.equal(held, false, `${label}: holdQueue must not run`);
    assert.equal(state.calls.some(([verb]) => verb === "interrupt" || verb === "keys"), false, `${label}: no key sent`);
  }

  // Re-check after holdQueue prevents interrupting a turn that finished while saving the hold.
  state.identifiedPath = "/made-up/s1.jsonl";
  state.calls = [];
  let heldCount = 0;
  await assert.rejects(
    () =>
      source.interrupt("draft-1", 7, async () => {
        heldCount += 1;
        state.coreTurn = 8;
      }),
    (err) => err?.status === 409,
  );
  assert.equal(heldCount, 1);
  assert.equal(state.calls.some(([verb]) => verb === "interrupt"), false);

  // Failure in holdQueue fails closed without pressing interrupt.
  state.coreTurn = 7;
  state.calls = [];
  await assert.rejects(
    () =>
      source.interrupt("draft-1", 7, async () => {
        throw Object.assign(Error("disk full"), { status: 503 });
      }),
    (err) => err?.status === 503,
  );
  assert.equal(state.calls.some(([verb]) => verb === "interrupt"), false);

  // Valid outcomes pass through sanitized; unreadable output throws.
  for (const outcome of ["stopped", "exited", "still_working", "unknown"]) {
    state.calls = [];
    state.outcome = outcome;
    const out = await source.interrupt("draft-1", 7);
    assert.deepEqual(out, { outcome, key: "esc", held: false });
    assert.deepEqual(state.calls.at(-1), ["interrupt", "--json", "--timeout", "2", "--", "t9"]);
  }

  state.interruptResult = { code: 1, stdout: JSON.stringify({ key: "esc", outcome: "still_working" }) };
  assert.deepEqual(await source.interrupt("draft-1", 7), { outcome: "still_working", key: "esc", held: false });

  state.interruptResult = { code: 0, stdout: "not-json" };
  await assert.rejects(() => source.interrupt("draft-1", 7));

  state.interruptResult = null;
  state.interruptThrows = Object.assign(Error("boom"), { stdout: "" });
  await assert.rejects(() => source.interrupt("draft-1", 7));

  // Post-hold 409 and interrupt failure preserve held: true on thrown errors.
  state.interruptThrows = null;
  state.outcome = "stopped";
  await assert.rejects(
    () =>
      source.interrupt("draft-1", 7, async () => {
        state.coreTurn = 8;
        return true;
      }),
    (err) => err?.status === 409 && err.held === true,
  );

  state.coreTurn = 7;
  state.interruptThrows = Object.assign(Error("lost"), { stdout: "" });
  await assert.rejects(
    () => source.interrupt("draft-1", 7, async () => true),
    (err) => err?.held === true,
  );

  // Late holdQueue() inside finally reports held: true when something slipped in mid-interrupt.
  state.interruptThrows = null;
  let holdCalls = 0;
  const late = await source.interrupt("draft-1", 7, async () => ++holdCalls === 2);
  assert.equal(late.held, true);
});

async function stage(t, settings = { CHORALE_REACT_SEND: "1" }) {
  const temp = await mkdtemp(join(tmpdir(), "react-interrupt-"));
  const release = join(temp, "release");
  await mkdir(join(release, "assets"), { recursive: true });
  await writeFile(join(release, "index.html"), '<script type="module" src="/chorale/react/assets/index-AbCd1234.js"></script>');
  await writeFile(join(release, "assets", "index-AbCd1234.js"), "export {}");

  const world = { status: "working", coreStatus: "working", coreTurn: 7, draftKey: "aaaa1111aaaa1111", allowed: true, calls: [], sent: [] };
  const record = { created_ms: 1000, foreground: { pid: 42 }, status: { app: "claude-code" } };
  const base = fakeSource(world, {
    identity: () => ({
      address: "t9",
      name: "Invented Wren",
      app: world.app ?? "claude-code",
      created: 1000,
      pid: 42,
      path: "/made-up/s1.jsonl",
      draftKey: world.draftKey,
      allowed: world.allowed,
    }),
    read: async () => ({
      name: "Invented Wren",
      app: world.app ?? "claude-code",
      address: "t9",
      status: world.status,
      draftKey: world.draftKey,
      transcript: true,
      readOnly: world.readOnly === true,
      terminalOnly: false,
      canSend: world.status === "idle",
      turns: [{ id: "1", by: "Cami", text: "Run check" }],
    }),
  });
  const source = interruptible(base, {
    address: "t9",
    record,
    run: fakeRun(world),
    enabled: true,
    identify: async (now) => ({ app: now.status.app, created: now.created_ms, pid: now.foreground.pid, path: "/made-up/s1.jsonl" }),
    timeoutSeconds: 2,
  });
  const directory = {
    list: async () => [{ address: "t9", name: "Invented Wren", app: "claude-code", status: world.status }],
    open: async (address) => (address === "t9" ? source : null),
  };
  let nowMs = 1000;
  const queue = phoneQueue({
    folder: join(temp, "queue"),
    now: () => nowMs,
    hc: async (args) => {
      world.calls.push(["queue-hc", ...args]);
      if (args[0] === "get") {
        return {
          code: 0,
          stdout: JSON.stringify({ state: "live", created_ms: 1000, foreground: { pid: 42 }, status: { app: "claude-code", state: "done" }, turn: 8 }),
        };
      }
      assert.fail("queue must never auto-send after interrupt: " + JSON.stringify(args));
    },
    resolve: async () => source,
    photos: async (text) => text,
  });
  const phone = liveApis({ host, login: "owner", granted: () => true, source, directory, queue });
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: release, ...settings },
    host,
    granted: grantGate("1", { host, login: "owner" }),
    singers: directory,
    talk: phone.talk,
    warn: () => {},
  });
  const server = createServer((req, res) => route(req, res) || res.writeHead(404).end());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    server.close();
    queue.close();
    await rm(temp, { recursive: true });
  });
  const ask = (path, { method = "GET", headers = method === "GET" ? own : write, body } = {}) =>
    new Promise((resolve, reject) =>
      request({ port: server.address().port, host: "127.0.0.1", path, method, agent: false, headers: JSON.parse(JSON.stringify(headers)) }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
      }).on("error", reject).end(body !== undefined ? JSON.stringify(body) : undefined),
    );
  return { world, source, queue, ask, advance: (ms) => (nowMs += ms) };
}

test("interrupt route enforces switch, grant, method, body limits, replay guard, and holds queued messages", async (t) => {
  const off = await stage(t, { CHORALE_REACT_SEND: "0" });
  assert.equal((await off.ask(stopPath, { method: "POST", body: {} })).status, 405);
  assert.equal((await off.ask(talkPath)).status, 404);

  const { world, source, queue, ask, advance } = await stage(t);
  // Read-only look never exposes interrupt or turn.
  const ro = (await ask(readOnlyPath)).json();
  assert.equal(ro.interrupt, undefined);
  assert.doesNotMatch(JSON.stringify(ro), /"turn"/);

  // Talk look exposes interrupt.turn while verified working.
  const seen = (await ask(talkPath)).json();
  assert.deepEqual(seen.interrupt, { turn: 7 });

  // GET/PUT/DELETE refused on interrupt route.
  assert.equal((await ask(stopPath)).status, 405);
  assert.equal((await ask(stopPath, { method: "PUT", body: {} })).status, 405);

  // Grant, origin, and X-Chorale required.
  for (const change of [
    { "tailscale-app-capabilities": "{}" },
    { "tailscale-user-login": "someone" },
    { host: "elsewhere.example" },
    { origin: "https://elsewhere.example" },
    { "x-chorale": undefined },
    { "content-type": "text/plain" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal(
      (await ask(stopPath, { method: "POST", headers: { ...write, ...change }, body: { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7 } })).status,
      403,
      JSON.stringify(change),
    );
  }

  // Bad fields / extra keys / bad turn refused with 400.
  for (const body of [
    { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7, extra: true },
    { key: seen.key, draftKey: world.draftKey, id: "bad", turn: 7 },
    { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: -1 },
    { key: seen.key, draftKey: "", id: randomUUID(), turn: 7 },
    { key: seen.key, id: randomUUID(), turn: 7 },
  ]) {
    assert.equal((await ask(stopPath, { method: "POST", body })).status, 400, JSON.stringify(body));
  }

  // Queue a follow-up message with a photo before stopping.
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString("base64");
  await queue.add(source, { id: randomUUID(), text: "Keep this message", images: [jpeg], draftKey: world.draftKey });
  assert.equal((await ask(talkPath)).json().queue.waiting.length, 1);

  // Stop succeeds, holds queued message (preserving text and photo), sets no-store, and blocks replay.
  const body = { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7 };
  const stopped = await ask(stopPath, { method: "POST", body });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.headers["cache-control"], "no-store");
  assert.deepEqual(stopped.json(), { ok: true, key: "esc", outcome: "stopped", held: true });
  assert.equal((await ask(stopPath, { method: "POST", body })).status, 409, "replay refused");

  // Waiting message moved to aside, text and photo intact.
  const after = (await ask(talkPath)).json();
  assert.equal(after.queue.waiting.length, 0);
  assert.equal(after.queue.aside.length, 1);
  assert.equal(after.queue.aside[0].text, "Keep this message");
  assert.equal(after.queue.aside[0].photos, 1);
  assert.equal(after.queue.aside[0].why, "Held after stop");

  // Even after the singer rests and settle time elapses, queue.tick() sends nothing.
  advance(60000);
  await queue.tick();
  advance(60000);
  await queue.tick();
  assert.equal(world.calls.some(([verb]) => verb === "keys" || verb === "send" || verb === "queue-hc"), false);
});

test("queue adds during an in-flight stop are refused with 409, and post-hold failures report held: true", async (t) => {
  const { world, source, queue, ask, advance } = await stage(t);
  const seen = (await ask(talkPath)).json();
  let release;
  let entered;
  const inInterrupt = new Promise((done) => (entered = done));
  world.beforeInterrupt = async () => {
    entered();
    await new Promise((done) => (release = done));
  };

  const stopPromise = ask(stopPath, {
    method: "POST",
    body: { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7 },
  });
  await inInterrupt;

  const during = await ask(talkPath, {
    method: "POST",
    body: { key: seen.key, draftKey: world.draftKey, id: randomUUID(), text: "Second phone message", queue: true },
  });
  assert.equal(during.status, 409, "queue add during stop refused");

  release();
  const stopRes = await stopPromise;
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.json().held, false);
  assert.equal((await ask(talkPath)).json().queue.waiting.length, 0);

  // Queue an item, then fail interrupt; HTTP 503 includes { held: true }.
  await queue.add(source, { id: randomUUID(), text: "Kept on 503", images: [], draftKey: world.draftKey });
  world.beforeInterrupt = null;
  world.interruptThrows = Object.assign(Error("boom"), { stdout: "" });
  const failed = await ask(stopPath, {
    method: "POST",
    body: { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7 },
  });
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.json(), { held: true });

  // Turn finishing mid-hold returns 409 with { held: true } and zero extra interrupts.
  world.interruptThrows = null;
  await queue.add(source, { id: randomUUID(), text: "Kept on 409", images: [], draftKey: world.draftKey });
  const origAdd = world.calls.length;
  world.coreTurn = 7;
  const origHold = queue.hold;
  queue.hold = async (...args) => {
    const out = await origHold(...args);
    world.coreTurn = 8;
    return out;
  };
  const changedRes = await ask(stopPath, {
    method: "POST",
    body: { key: seen.key, draftKey: world.draftKey, id: randomUUID(), turn: 7 },
  });
  assert.equal(changedRes.status, 409);
  assert.deepEqual(changedRes.json(), { held: true });
  assert.equal(world.calls.slice(origAdd).some(([verb]) => verb === "interrupt"), false);

  advance(60000);
  await queue.tick();
  advance(60000);
  await queue.tick();
  assert.equal(world.calls.some(([verb]) => verb === "queue-hc" || verb === "send" || verb === "keys"), false);
});
