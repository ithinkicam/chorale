import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { agentsApi } from "../../../scripts/phone-api.js";
import { agentDirectory } from "../../../scripts/phone/agents.js";
import { followJune } from "../../../scripts/phone/june.js";
import { answerable, readRequest } from "../../../scripts/phone/requests.js";

const screen = (name) =>
  readFileSync(new URL(`../../fixtures/prompts/${name}.txt`, import.meta.url), "utf8");
const asking = (extra = {}, status = {}) => ({
  state: "live",
  created_ms: 1000,
  foreground: { pid: 42, argv: ["claude"] },
  status_ms: 5000,
  turn: 3,
  status: { app: "claude-code", state: "blocked", kind: "permission", msg: "approve Bash", ...status },
  ...extra,
});

/** A Herdr whose terminal changes when a test says so. */
function herdr({ record = asking(), text = screen("claude-bash"), onRead, onKeys = () => {} } = {}) {
  const world = { record, text, keys: [], waits: 0, spent: new Set() };
  world.run = async (_core, [verb, ...args]) => {
    if (world.gone) return { code: 3, stdout: "" };
    let out = {};
    if (verb === "ls")
      out = { terminals: [{ address: "t2", agent: "claude-code", status: world.record.status.state, state: "live" }] };
    if (verb === "get") out = world.record;
    if (verb === "read") {
      out = { text: world.text, how: "screen", complete: true };
      onRead?.(world);
    }
    if (verb === "keys") {
      world.keys.push(args.filter((a) => a !== "--json"));
      onKeys(world);
    }
    return { code: 0, stdout: JSON.stringify(out) };
  };
  world.source = (options = {}) =>
    answerable(
      { read: async () => ({ status: world.record.status.state, turns: [] }), send: async () => {} },
      {
        address: "t2",
        record: asking(),
        run: world.run,
        enabled: true,
        wait: async () => void world.waits++,
        spent: world.spent,
        ...options,
      },
    );
  return world;
}
const moves = (world) => (world.record = asking({ status_ms: 6000 }, { state: "working", kind: null }));

test("The phone shows what a blocked agent asks, with its choices in its own words", async () => {
  const { request } = await herdr().source().read();
  assert.match(request.id, /^[a-f0-9]{32}$/);
  assert.equal(request.heading, "Approve Bash");
  assert.equal(request.text, 'Bash command\nPrint 43 with Python\n\npython3 -c "print(43)"\n\nDo you want to proceed?');
  assert.equal(request.cut, false);
  assert.deepEqual(request.choices, [
    "Yes",
    "Yes, and don’t ask again for: python3 *",
    "Yes, and switch to auto mode · auto mode handles these prompts for you",
    "No",
  ]);
});

test("Requests from Antigravity and Codex are read the same way", () => {
  const agy = readRequest(asking(), screen("agy-bash"));
  assert.match(agy.text, /^Requesting permission for:\n {3}python3 -c "print\(45\)"\n\nRun this command\?$/);
  assert.equal(agy.choices.length, 4);
  const codex = readRequest(asking(), screen("codex-command"));
  assert.match(codex.text, /^Would you like to run the following command\?/);
  assert.match(codex.text, /\$ node --test tests\/pantry\.test\.js$/);
  assert.deepEqual(codex.choices.map((c) => c.keys), [["1"], ["2"], ["3"]]);
  assert.equal(codex.cut, false);
  const trust = readRequest(asking(), screen("claude-trust"));
  assert.deepEqual(trust.choices.map((c) => [c.label, c.keys]), [
    ["No, exit", ["enter"]],
    ["Yes, I trust this folder", ["down", "enter"]],
  ]);
});

test("A choice is pressed once, and the phone hears whether the agent moved on", async () => {
  const world = herdr({ onKeys: moves });
  const source = world.source();
  const { request } = await source.read();
  assert.equal(await source.answer(request.id, 3), "moved");
  assert.deepEqual(world.keys, [["t2", "4"]]);
  assert.equal(await source.answer(request.id, 3), "spent");
  assert.equal(world.keys.length, 1);
});

test("An agent that is still waiting, or asks again, is reported and never pressed twice", async () => {
  for (const [onKeys, outcome] of [
    [() => {}, "waiting"],
    [(world) => (world.record = asking({ status_ms: 7000 })), "next"],
    [(world) => (world.record = asking({ created_ms: 9 })), "unknown"],
  ]) {
    const world = herdr({ onKeys });
    const source = world.source();
    const { request } = await source.read();
    assert.equal(await source.answer(request.id, 0), outcome);
    assert.equal(world.keys.length, 1);
  }
});

test("One request takes one answer, from however many phones and however often it is retried", async () => {
  // Herdr reports nothing new when a program asks the same thing twice in a row.
  const world = herdr();
  const first = world.source(), second = world.source();
  const { request } = await first.read();
  const both = await Promise.all([first.answer(request.id, 0), second.answer(request.id, 3)]);
  assert.deepEqual(both.toSorted(), ["spent", "waiting"]);
  assert.equal(await world.source().answer(request.id, 0), "spent");
  assert.equal(world.keys.length, 1);
  const after = (await world.source().read()).request;
  assert.deepEqual([after.id, after.answered, after.choices], [request.id, true, []]);
  world.record = asking({ status_ms: 9000 });
  const next = (await world.source().read()).request;
  assert.deepEqual([next.answered, next.choices.length], [undefined, 4]);
});

test("An answer that may have been pressed is never pressed again", async () => {
  const world = herdr({ onKeys: () => { throw Error("timed out"); } });
  const { request } = await world.source().read();
  await assert.rejects(world.source().answer(request.id, 0), (e) => e.status !== 409);
  assert.equal(await world.source().answer(request.id, 0), "spent");
  assert.equal(world.keys.length, 1);
});

test("When the terminal can't be reached before the press, the phone hears that nothing was pressed", async () => {
  const world = herdr();
  const source = world.source();
  const { request } = await source.read();
  world.gone = true;
  await assert.rejects(source.answer(request.id, 0), { status: 409 });
  world.gone = false;
  assert.equal(await source.answer(request.id, 0), "waiting");
  assert.equal(world.keys.length, 1);
});

test("Longer, narrower and unfamiliar lists either match their keys or show no buttons", () => {
  const list = (n, mark = " ❯ ") => Array.from({ length: n }, (_, i) => (i ? "   " : mark) + (i + 1) + ". Choice " + (i + 1)).join("\n");
  const ask = (rows) => readRequest(asking(), "─".repeat(30) + "\n Bash command\n\n" + rows).choices;
  assert.deepEqual(ask(list(7)).map((c) => c.keys), ["1", "2", "3", "4", "5", "6", "7"].map((k) => [k]));
  assert.deepEqual(ask(list(10)), [], "ten can't be told from one and zero");
  assert.deepEqual(ask(" ❯ 1. Yes\n   2. Yes, and don’t ask\n      again for: ls *\n   3. No\n").map((c) => c.label),
    ["Yes", "Yes, and don’t ask again for: ls *", "No"]);
  assert.deepEqual(ask("> 1. Yes\n  2. Yes, and always allow\nfor this folder\n  3. No\n"), [], "a choice below the part that was read");
  assert.deepEqual(ask("❯ 1. Yes\n  2. Yes, and always allow\nfor this folder\n"), [], "a choice whose words run on");
  assert.deepEqual(ask(" ❯ Yes\n   No, exit\n   Later").map((c) => c.keys), [["enter"], ["down", "enter"], ["down", "down", "enter"]]);
});

test("An answer meant for an earlier request presses nothing, even when the choices match", async () => {
  const other = screen("claude-bash").replaceAll("print(43)", "print(44)");
  for (const change of [
    (w) => (w.text = other),
    (w) => (w.record = asking({ status_ms: 5001 })),
    (w) => (w.record = asking({ turn: 4 })),
    (w) => (w.record = asking({}, { msg: "approve Edit" })),
    (w) => (w.record = asking({ created_ms: 1001 })),
    (w) => (w.record = asking({ foreground: { pid: 43 } })),
    (w) => (w.record = asking({ state: "finished" })),
    (w) => (w.record = asking({}, { state: "idle" })),
    (w) => (w.text = "Nothing to answer"),
  ]) {
    const world = herdr();
    const source = world.source();
    const { request } = await source.read();
    change(world);
    await assert.rejects(source.answer(request.id, 0), { status: 409 });
    assert.deepEqual(world.keys, []);
  }
});

test("A choice that isn't in the list presses nothing", async () => {
  const world = herdr();
  const source = world.source();
  const { request } = await source.read();
  for (const choice of [4, -1, "keys", undefined])
    await assert.rejects(source.answer(request.id, choice), { status: 409 });
  assert.deepEqual(world.keys, []);
});

test("A screen read while the request changed is not shown as either request", async () => {
  const world = herdr({ onRead: (w) => (w.record = asking({ status_ms: 8000 + Math.random() })) });
  assert.equal((await world.source().read()).request, undefined);
});

test("A request that can't be answered safely is shown without buttons and carries an explicit reason", () => {
  const rows = screen("claude-bash");
  const unsafe = {
    "a question": [asking({}, { kind: "question" }), rows, "question"],
    "a login": [asking({}, { kind: "auth" }), rows, "auth"],
    "an unknown prompt kind": [asking({}, { kind: "survey" }), rows, "unsupported-kind"],
    "a list whose start is off the screen": [asking(), rows.replace(" ❯ 1. Yes\n", "").replace("   2.", " ❯ 2."), "partial-list"],
    "an old list above other output": [asking(), rows + "\none\ntwo\nthree\nfour\n", "text-below"],
    "a choice wrapped to column 0": [asking(), "─".repeat(30) + "\n Bash command\n\n❯ 1. Yes\n  2. Yes, always\nfor this folder\n", "wrapped-choice"],
    "ten or more choices": [
      asking(),
      "─".repeat(30) + "\n Bash command\n\n" + Array.from({ length: 10 }, (_, i) => (i ? "   " : " ❯ ") + (i + 1) + ". Choice " + (i + 1)).join("\n"),
      "too-many-choices",
    ],
    "no list at all": [asking(), "Approve this?\n", "unreadable"],
  };
  for (const [name, [record, text, expectedReason]] of Object.entries(unsafe)) {
    const request = readRequest(record, text);
    assert.deepEqual(request.choices, [], name);
    assert.equal(request.reason, expectedReason, name);
    assert.ok(request.text, name);
  }
  assert.match(readRequest(...unsafe["a question"].slice(0, 2)).text, /4\. No$/);
  // Actionable prompts carry no reason field.
  assert.equal(readRequest(asking(), rows).reason, undefined);
});

test("A narrow-pane prompt with wrapped terminal footer lines stays actionable", () => {
  const wrappedFooter = [
    "─".repeat(30),
    " Command",
    " python3 -c \"print(45)\"",
    " Run this command?",
    " > 1. Yes, run command",
    "   2. No, cancel",
    "",
    "   ↑/↓ Navigate",
    "   tab Amend · ctrl+g expand",
    "   esc to cancel",
    "   accept-edits · Gemini 4",
  ].join("\n");
  const request = readRequest(asking(), wrappedFooter);
  assert.deepEqual(request.choices.map((c) => c.keys), [["1"], ["2"]]);
  assert.equal(request.reason, undefined);

  // Even one non-footer line among >3 trailing lines still blocks buttons.
  const mixed = wrappedFooter + "\nordinary output line";
  const blocked = readRequest(asking(), mixed);
  assert.deepEqual(blocked.choices, []);
  assert.equal(blocked.reason, "text-below");

  // A dialog or ordinary output that merely mentions footer keywords must not expose an older prompt's buttons.
  const newerDialog = [
    "❯ 1. Yes",
    "  2. No",
    "",
    "Turn on auto mode for deploys?",
    "  y  yes, bypass permissions (ctrl+y)",
    "  n  keep manual mode (ctrl+n)",
    "  Esc to cancel",
  ].join("\n");
  const dialogBlocked = readRequest(asking(), newerDialog);
  assert.deepEqual(dialogBlocked.choices, []);
  assert.equal(dialogBlocked.reason, "text-below");

  const outputMentions = [
    "❯ 1. Yes",
    "  2. No",
    "",
    "Server running, press ctrl+c to stop",
    "Docs: how auto mode works",
    "Press esc to cancel later",
    "Status: manual mode ready",
  ].join("\n");
  const outputBlocked = readRequest(asking(), outputMentions);
  assert.deepEqual(outputBlocked.choices, []);
  assert.equal(outputBlocked.reason, "text-below");
});

test("answerable.read forwards explicit reason for unanswerable prompts and omits it once answered", async () => {
  const world = herdr({ text: "Approve this?\n" });
  const source = world.source();
  const { request } = await source.read();
  assert.deepEqual(request.choices, []);
  assert.equal(request.reason, "unreadable");
  assert.equal(request.answered, undefined);
});

test("A request with no line above it says it may be cut short", () => {
  assert.equal(readRequest(asking(), "  rest of a long command\n\n❯ 1. Yes\n  2. No\n").cut, true);
});

const pin = {
  session: "00000000-0000-4000-8000-000000000001",
  address: "t2",
  created: 1000,
  pid: 42,
  sendEnabled: true,
};
const directory = (world, options) =>
  agentDirectory({ run: world.run, readText: async () => "{}", sendEnabled: true, ...options });

test("Answering is off unless it is switched on, and needs sending and the allow list too", async () => {
  const world = herdr({ onKeys: moves });
  const on = { approvals: true };
  const opened = async (options) => (await directory(world, options).open("t2")) ?? {};
  for (const options of [{}, { approvals: "yes" }, { approvals: [] }, { approvals: ["t9", "codex"] }, { approvals: ["t2"], allow: ["codex"] }, { ...on, sendEnabled: false }, { ...on, allow: ["codex"] }, { ...on, allow: [] }]) {
    const source = await opened(options);
    assert.equal(source.answer, undefined, JSON.stringify(options));
    assert.equal((await source.read()).request, undefined);
  }
  for (const options of [on, { approvals: ["t2"] }, { approvals: ["claude-code"] }, { ...on, allow: ["claude-code"] }, { ...on, allow: ["t2"] }])
    assert.equal(typeof (await opened(options)).answer, "function");
});

test("June's requests follow the same switches", async () => {
  const world = herdr({ onKeys: moves });
  const june = async (options, own = {}) =>
    (await followJune({ pin: { ...pin, ...own }, singers: () => undefined, run: world.run, ...options }).where()).source;
  assert.equal((await june({})).answer, undefined);
  assert.equal((await june({ approvals: ["t9"] })).answer, undefined);
  assert.equal((await june({ approvals: true }, { sendEnabled: false })).answer, undefined);
  assert.equal((await june({ approvals: true, allow: [] })).answer, undefined);
  assert.equal(typeof (await june({ approvals: true })).answer, "function");
});

test("An agent with no transcript yet can still have its first prompt answered", async () => {
  const world = herdr({ text: screen("claude-trust"), onKeys: moves });
  const source = await directory(world, { approvals: true }).open("t2");
  const snapshot = await source.read();
  assert.equal(snapshot.transcript, false);
  assert.equal(await source.answer(snapshot.request.id, 1), "moved");
  assert.deepEqual(world.keys, [["t2", "down", "enter"]]);
});

function api(source) {
  const handler = agentsApi({ host: "mac.test", login: "cami@test", directory: { open: async () => source } });
  return async (method, body, extra = {}) => {
    const req = Readable.from(body ? [JSON.stringify(body)] : []);
    Object.assign(req, {
      method,
      url: "/api/agents/t2",
      headers: {
        host: "mac.test",
        "tailscale-user-login": "cami@test",
        origin: "https://mac.test",
        "x-chorale": "1",
        "content-type": "application/json",
        ...extra,
      },
    });
    const res = { code: 200, body: "", setHeader() {}, writeHead(code) { this.code = code; return this; }, end(text = "") { this.body = text; } };
    await handler(req, res);
    return { code: res.code, json: res.body ? JSON.parse(res.body) : null };
  };
}

test("Only Cami's phone can answer, and one answer is taken once", async () => {
  const taken = [];
  const call = api({
    read: async () => ({ status: "blocked", turns: [] }),
    answer: async (...args) => (taken.push(args), "moved"),
  });
  const { key } = (await call("GET")).json;
  const request = "a".repeat(32);
  const id = "11111111-2222-4333-8444-555555555555";
  const body = { key, id, answer: { request, choice: 1 } };
  assert.equal((await call("POST", body, { "tailscale-user-login": "other@test" })).code, 403);
  assert.equal((await call("POST", body, { origin: "https://evil.test" })).code, 403);
  assert.equal((await call("POST", { ...body, key: "old" })).code, 409);
  for (const answer of [null, {}, { request: "x", choice: 1 }, { request, choice: "1" }, { request, choice: 1.5 }, { request, choice: -1 }])
    assert.equal((await call("POST", { ...body, answer })).code, 400);
  assert.deepEqual(taken, []);
  assert.deepEqual((await call("POST", body)).json, { ok: true, outcome: "moved" });
  assert.equal((await call("POST", body)).code, 409);
  assert.deepEqual(taken, [[request, 1]]);
});

test("Answers are refused where answering is off, and a changed request says so", async () => {
  const id = "11111111-2222-4333-8444-555555555555";
  const answer = { request: "a".repeat(32), choice: 0 };
  const read = async () => ({ status: "blocked", turns: [] });
  for (const source of [{ read }, { read, answer: async () => { throw Object.assign(Error("changed"), { status: 409 }); } }]) {
    const call = api(source);
    const { key } = (await call("GET")).json;
    assert.equal((await call("POST", { key, id, answer })).code, 409);
  }
});
