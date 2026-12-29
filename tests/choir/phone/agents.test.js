import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { homedir } from "node:os";
import { agentDirectory } from "../../../scripts/phone/agents.js";
import { agentsApi, liveApis } from "../../../scripts/phone-api.js";

const home = homedir();
const core = `${home}/.local/bin/herdr-core`;
const claudeId = "11111111-2222-4333-8444-555555555555";
const codexId = "00000000-0000-4000-8000-000000000009";
const claudePath = `${home}/.claude/projects/-Users-test-work/${claudeId}.jsonl`;
const rollout = `${home}/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${codexId}.jsonl`;

const listing = {
  terminals: [
    { address: "t1", agent: "zsh", state: "live" },
    { address: "t2", agent: "claude-code", status: "idle", state: "live", where: "~ / 2" },
    { address: "t3", agent: "codex", status: "done", state: "live", name: "Builder" },
    { address: "t4", agent: "codex", status: "idle", state: "live" },
    { address: "mini/t5", agent: "claude-code", status: "idle", state: "live" },
    { address: "t6", agent: "claude-code", status: "working", state: "live", name: "Cami" },
  ],
};

function records() {
  return {
    t2: {
      state: "live",
      created_ms: 2000,
      foreground: { pid: 20, argv: ["claude"] },
      status: { app: "claude-code", state: "idle" },
    },
    t3: {
      state: "live",
      created_ms: 3000,
      foreground: { pid: 30, argv: ["codex"] },
      status: { app: "codex", state: "done" },
    },
    t4: {
      state: "live",
      created_ms: 4000,
      foreground: { pid: 40, argv: ["codex", "resume", codexId] },
      status: { app: "codex", state: "idle" },
    },
    t6: {
      state: "live",
      created_ms: 6000,
      foreground: { pid: 60, argv: ["claude"] },
      status: { app: "claude-code", state: "working" },
    },
  };
}

const claudeRows = [
  { type: "user", message: { content: "Hello from the phone" } },
  {
    type: "assistant",
    message: {
      content: [
        { type: "text", text: "Hi Cami" },
        { type: "tool_use", id: "x", name: "Bash", input: { command: "secret" } },
      ],
    },
  },
];

const started = "Mon Dec 21 21:51:25 2026";

function fake({ sessions, config = {}, sendCode = 0, change, list = listing } = {}) {
  const calls = [];
  const state = {
    records: records(),
    starts: { 20: started, 60: started },
    sessions: sessions ?? {
      [`${home}/.claude/sessions/20.json`]: { pid: 20, sessionId: claudeId, cwd: "/Users/test/work", procStart: started },
      [`${home}/.claude/sessions/60.json`]: { pid: 60, sessionId: claudeId.replace(/5$/, "6"), cwd: "/Users/test/work", procStart: started },
    },
  };
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (command === core && args[0] === "ls")
      return { code: 0, stdout: JSON.stringify(list) };
    if (command === "/usr/bin/env" && args.join(" ").startsWith("TZ=UTC /bin/ps -o lstart= -p ")) {
      const start = state.starts[args.at(-1)];
      return start ? { code: 0, stdout: start + "    \n" } : { code: 1, stdout: "" };
    }
    if (command === core && args[0] === "get") {
      const info = state.records[args[1]];
      change?.(state, calls);
      return info
        ? { code: 0, stdout: JSON.stringify(info) }
        : { code: 1, stdout: "" };
    }
    if (command === core && args[0] === "send")
      return { code: sendCode, stdout: "" };
    if (command === "/usr/bin/find")
      return { code: 0, stdout: rollout + "\n" };
    if (command === "/usr/sbin/lsof")
      return { code: 0, stdout: `p30\nn${rollout}\nn/dev/null\n` };
    if (command === "/usr/bin/head") return { code: 0, stdout: "{}\n" };
    if (command === "/usr/bin/stat" || command === "stat")
      return { code: 0, stdout: "100" };
    if (command === "/usr/bin/perl" && args[1].includes("tool_result"))
      return { code: 0, stdout: "full\n" + claudeRows.map(JSON.stringify).join("\n") };
    if (command === "/usr/bin/perl")
      return {
        code: 0,
        stdout:
          "full\n" +
          JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Codex here" } }),
      };
    return { code: 1, stdout: "" };
  };
  const readText = async (path) => {
    if (!state.sessions[path]) throw Error("missing");
    return JSON.stringify(state.sessions[path]);
  };
  const directory = agentDirectory({
    run,
    readText,
    pinned: null,
    sendEnabled: true,
    ...config,
  });
  const sends = () => calls.filter((c) => c[0] === core && c[1] === "send");
  return { directory, calls, sends, state };
}

test("The list holds local and remote agents and nothing else", async () => {
  const { directory } = fake();
  const agents = await directory.list();
  assert.deepEqual(
    agents.map(({ address, name, remote }) => [address, name, remote]),
    [
      ["t2", "Claude Code", false],
      ["t3", "Builder", false],
      ["t4", "Codex", false],
      ["mini/t5", "Claude Code", true],
      ["t6", "Claude Code", false],
    ],
  );
  assert.equal(agents[0].where, "~ / 2");
});

test("The pinned terminal is listed as June and opens the pinned source", async () => {
  const pinnedSource = { read: async () => ({ pinned: true }) };
  const { directory } = fake({
    config: { pinned: { address: "t4", source: pinnedSource } },
  });
  const agents = await directory.list();
  assert.equal(agents.find((a) => a.address === "t4").name, "June");
  assert.equal(agents.find((a) => a.address === "t4").pinned, true);
  assert.equal(agents.filter((a) => a.pinned).length, 1);
  assert.equal(await directory.open("t4"), pinnedSource);
});

test("Only listed addresses open", async () => {
  const { directory, calls } = fake();
  for (const address of ["t1", "t9", "../t2", ""])
    assert.equal(await directory.open(address), null);
  assert.equal(calls.filter((c) => c[1] === "get").length, 0);
});

test("A Claude Code agent reads its own transcript and public turns", async () => {
  const { directory } = fake();
  const snapshot = await (await directory.open("t2")).read();
  assert.equal(snapshot.transcript, true);
  assert.deepEqual(snapshot.turns, [
    { by: "Cami", text: "Hello from the phone" },
    { by: "Claude Code", text: "Hi Cami" },
  ]);
  assert.equal(snapshot.canSend, true);
  assert.match(snapshot.draftKey, /^[a-f0-9]{32}$/);
});

test("Codex agents match by resume ID or by their one open rollout", async () => {
  const { directory } = fake();
  for (const address of ["t3", "t4"]) {
    const snapshot = await (await directory.open(address)).read();
    assert.equal(snapshot.transcript, true, address);
    assert.equal(snapshot.turns.at(-1).text, "Codex here");
  }
});

test("Each identity has its own draft key", async () => {
  const { directory } = fake();
  const keys = new Set();
  for (const address of ["t2", "t3", "t4", "t6"])
    keys.add((await (await directory.open(address)).read()).draftKey);
  assert.equal(keys.size, 4);
});

test("A remote agent is Terminal-only and never sent to", async () => {
  const { directory, sends, calls } = fake();
  const source = await directory.open("mini/t5");
  const snapshot = await source.read();
  assert.equal(snapshot.terminalOnly, true);
  assert.equal(snapshot.canSend, false);
  assert.deepEqual(snapshot.turns, []);
  await assert.rejects(source.send("hi", [], snapshot.draftKey));
  assert.equal(sends().length, 0);
  assert.equal(calls.filter((c) => c[1] === "get").length, 0);
});

test("An unmatched transcript shows no turns and refuses sends", async () => {
  const { directory, sends } = fake({ sessions: {} });
  const source = await directory.open("t2");
  const snapshot = await source.read();
  assert.equal(snapshot.transcript, false);
  assert.equal(snapshot.canSend, false);
  assert.equal(snapshot.draftKey, null);
  await assert.rejects(source.send("hi", [], null));
  assert.equal(sends().length, 0);
});

test("Sending checks the identity the phone saw", async () => {
  const { directory, sends } = fake();
  const { draftKey } = await (await directory.open("t2")).read();
  await assert.rejects(
    (await directory.open("t2")).send("hi", [], "0".repeat(32)),
    (error) => error.status === 409,
  );
  assert.equal(sends().length, 0);
  await (await directory.open("t2")).send("hi", [], draftKey);
  assert.deepEqual(sends(), [[core, "send", "--if", "idle", "--", "t2", "hi"]]);
});

test("A changed Claude session before delivery refuses the send", async () => {
  const { directory, sends } = fake({
    change: (state, calls) => {
      if (calls.filter((c) => c[1] === "get").length === 4)
        state.sessions[`${home}/.claude/sessions/20.json`].sessionId =
          claudeId.replace(/5$/, "7");
    },
  });
  const { draftKey } = await (await directory.open("t2")).read();
  await assert.rejects(
    (await directory.open("t2")).send("hi", [], draftKey),
    (error) => error.status === 409,
  );
  assert.equal(sends().length, 0);
});

test("A changed process before delivery refuses the send", async () => {
  const { directory, sends } = fake({
    change: (state, calls) => {
      if (calls.filter((c) => c[1] === "get").length === 4)
        state.records.t4.foreground.pid = 41;
    },
  });
  const source = await directory.open("t4");
  const { draftKey } = await source.read();
  await assert.rejects(
    (await directory.open("t4")).send("hi", [], draftKey),
    (error) => error.status === 409,
  );
  assert.equal(sends().length, 0);
});

test("Sending is off unless enabled and limited by the allowlist", async () => {
  for (const [config, address, allowed] of [
    [{ sendEnabled: false }, "t2", false],
    [{ sendEnabled: "yes" }, "t2", false],
    [{ allow: ["codex"] }, "t2", false],
    [{ allow: ["codex"] }, "t4", true],
    [{ allow: ["t2"] }, "t2", true],
    [{ allow: [] }, "t4", false],
  ]) {
    const { directory, sends } = fake({ config });
    const snapshot = await (await directory.open(address)).read();
    assert.equal(snapshot.canSend, allowed, JSON.stringify(config));
    const sending = (await directory.open(address)).send("hi", [], snapshot.draftKey);
    if (allowed) await sending;
    else await assert.rejects(sending);
    assert.equal(sends().length, allowed ? 1 : 0);
  }
});

test("A working agent takes messages only behind the server flag", async () => {
  const off = fake();
  const busy = await (await off.directory.open("t6")).read();
  assert.equal(busy.canSend, false);
  await assert.rejects((await off.directory.open("t6")).send("hi", [], busy.draftKey));
  assert.equal(off.sends().length, 0);
  const on = fake({ config: { sendWhileWorking: true } });
  const ready = await (await on.directory.open("t6")).read();
  assert.equal(ready.canSend, true);
  await (await on.directory.open("t6")).send("hi", [], ready.draftKey);
  assert.deepEqual(on.sends(), [[core, "send", "--if", "working", "--", "t6", "hi"]]);
});

test("A Claude session file from an earlier process with the same PID is refused", async () => {
  for (const edit of [
    (state) => (state.starts[20] = "Mon Dec 21 22:00:00 2026"),
    (state) => delete state.sessions[`${home}/.claude/sessions/20.json`].procStart,
    (state) => delete state.starts[20],
  ]) {
    const { directory, state, sends } = fake();
    edit(state);
    const source = await directory.open("t2");
    const snapshot = await source.read();
    assert.equal(snapshot.transcript, false);
    await assert.rejects(source.send("hi", [], snapshot.draftKey));
    assert.equal(sends().length, 0);
  }
});

test("A reused PID before delivery refuses the send", async () => {
  const { directory, sends } = fake({
    change: (state, calls) => {
      if (calls.filter((c) => c[1] === "get").length === 4)
        state.starts[20] = "Mon Dec 21 23:00:00 2026";
    },
  });
  const { draftKey } = await (await directory.open("t2")).read();
  await assert.rejects(
    (await directory.open("t2")).send("hi", [], draftKey),
    (error) => error.status === 409,
  );
  assert.equal(sends().length, 0);
});

test("The allowlist checks the app Herdr verified, not the listed one", async () => {
  const list = {
    terminals: listing.terminals.map((t) =>
      t.address === "t2" ? { ...t, agent: "codex" } : t,
    ),
  };
  for (const [allow, allowed] of [
    [["codex"], false],
    [["claude-code"], true],
  ]) {
    const { directory } = fake({ list, config: { allow } });
    const snapshot = await (await directory.open("t2")).read();
    assert.equal(snapshot.canSend, allowed, allow[0]);
  }
});

test("An agent named Cami keeps an app name so turns stay distinct", async () => {
  const { directory } = fake();
  const agents = await directory.list();
  assert.equal(agents.find((a) => a.address === "t6").name, "Claude Code");
});

async function call(api, url, data, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(data || {}))]);
  req.url = url;
  req.method = data ? "POST" : "GET";
  req.headers = {
    host: "test.example",
    "tailscale-user-login": "owner",
    origin: "https://test.example",
    "content-type": "application/json",
    "x-chorale": "1",
    ...headers,
  };
  const res = {
    status: 200,
    setHeader() {},
    writeHead(status) {
      this.status = status;
      return this;
    },
    end(body) {
      this.body = body;
    },
  };
  await api(req, res);
  return res;
}

test("The agents API lists, reads and sends only to listed agents", async () => {
  const { directory, sends } = fake();
  const api = agentsApi({ host: "test.example", login: "owner", directory });
  assert.equal(
    (await call(api, "/api/agents", null, { "tailscale-user-login": "x" })).status,
    403,
  );
  const list = JSON.parse((await call(api, "/chorale/api/agents")).body);
  assert.equal(list.agents.length, 5);
  assert.equal((await call(api, "/api/agents/t9")).status, 404);
  assert.equal((await call(api, "/api/agents/t1")).status, 404);
  const remote = JSON.parse((await call(api, "/api/agents/mini%2Ft5")).body);
  assert.equal(remote.terminalOnly, true);
  assert.equal(
    (await call(api, "/api/agents/mini%2Ft5", { key: remote.key, id: "e".repeat(36), text: "Hi", draftKey: "x" })).status,
    403,
  );
  const snapshot = JSON.parse((await call(api, "/api/agents/t2")).body);
  assert.equal(snapshot.name, "Claude Code");
  const data = { key: snapshot.key, id: "b".repeat(36), text: "Hello", draftKey: snapshot.draftKey };
  assert.equal((await call(api, "/api/agents/t2", { ...data, draftKey: undefined })).status, 400);
  assert.equal(
    (await call(api, "/api/agents/t2", { ...data, id: "c".repeat(36), draftKey: "f".repeat(32) })).status,
    409,
  );
  assert.equal((await call(api, "/api/agents/t9", { ...data, id: "d".repeat(36) })).status, 404);
  assert.equal((await call(api, "/api/agents/t2", { ...data, text: "/clear" })).status, 400);
  assert.equal((await call(api, "/api/agents/t2", data)).status, 200);
  assert.equal((await call(api, "/api/agents/t2", data)).status, 409);
  assert.deepEqual(sends().map((c) => c.at(-1)), ["Hello"]);
});

test("June's own route and her agent route share one key, lock and message IDs", async () => {
  const sent = [];
  const pinnedSource = {
    read: async () => ({ turns: [], status: "idle", draftKey: "junekey" }),
    send: async (text) => sent.push(text),
  };
  const { directory } = fake({
    config: { pinned: { address: "t4", source: pinnedSource } },
  });
  const apis = liveApis({ host: "test.example", login: "owner", source: pinnedSource, directory });
  const juneKey = JSON.parse((await call(apis.june, "/api/june")).body).key;
  const agentKey = JSON.parse((await call(apis.agents, "/api/agents/t4")).body).key;
  assert.equal(juneKey, agentKey);
  const data = { key: juneKey, id: "f".repeat(36), text: "Once" };
  assert.equal((await call(apis.june, "/api/june", data)).status, 200);
  assert.equal(
    (await call(apis.agents, "/api/agents/t4", { ...data, draftKey: "junekey" })).status,
    409,
  );
  assert.deepEqual(sent, ["Once"]);
});

const noon = new Date(2026, 11, 22, 12, 0).getTime();
const stopRecord = JSON.stringify({
  timestamp: new Date(noon).toISOString(),
  type: "event_msg",
  payload: {
    type: "task_complete",
    error: { message: "Try again at 4:23 PM.", codex_error_info: "usage_limit_exceeded" },
  },
});

function stoppedHerd({ status = "error", rows = () => stopRecord, fails = false, hangs = false, missing = false } = {}) {
  let time = noon;
  const list = {
    terminals: [
      { address: "t3", agent: "codex", status, turn: 1, state: "live", name: "Builder" },
      { address: "t4", agent: "codex", status: "working", turn: 1, state: "live" },
    ],
  };
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (args[0] === "ls") return { code: 0, stdout: JSON.stringify(list) };
    if (args[0] === "get") return { code: 0, stdout: JSON.stringify(records()[args[1]]) };
    if (missing && /find$|lsof$/.test(command)) return { code: 0, stdout: "" };
    if (command === "/usr/bin/find") return { code: 0, stdout: rollout + "\n" };
    if (command === "/usr/sbin/lsof") return { code: 0, stdout: `p30\nn${rollout}\n` };
    if (command === "/usr/bin/head") return { code: 0, stdout: "{}\n" };
    if (command === "/usr/bin/perl") {
      if (fails) throw Error("unreadable");
      if (hangs) return new Promise(() => {});
      return { code: 0, stdout: "full\n" + rows() };
    }
    return { code: 1, stdout: "" };
  };
  const directory = agentDirectory({ run, pinned: null, sendEnabled: true, now: () => time, patience: 20 });
  const reads = () => calls.filter((c) => c[0] === "/usr/bin/perl").length;
  return { directory, list, reads, calls, at: (next) => (time = next) };
}

test("The list marks a stopped agent until its reset and reads the transcript once per turn", async () => {
  for (const status of ["error", "done", "idle"]) {
    const { directory, list, reads, at } = stoppedHerd({ status });
    for (let i = 0; i < 2; i++) {
      const [builder, other] = await directory.list();
      assert.equal(builder.stopped, true);
      assert.equal(other.stopped, undefined);
      assert.equal(builder.turn, undefined);
    }
    assert.equal(reads(), 1);
    at(new Date(2026, 11, 22, 16, 23).getTime());
    assert.equal((await directory.list())[0].stopped, undefined);
    assert.equal(reads(), 1);
    list.terminals[0].turn = 2;
    await directory.list();
    assert.equal(reads(), 2);
  }
});

test("Listing reads no transcript for a busy agent and survives a failed read", async () => {
  const busy = stoppedHerd({ status: "working" });
  await busy.directory.list();
  assert.equal(busy.reads(), 0);
  assert.equal(busy.calls.length, 1);
  const broken = stoppedHerd({ fails: true });
  const agents = await broken.directory.list();
  assert.equal(agents.length, 2);
  assert.equal(agents[0].stopped, undefined);
});

test("A stopped agent that also sends messages keeps them under its name", async () => {
  const note = JSON.stringify({
    type: "event_msg",
    payload: { type: "user_message", message: '<hc from="t3 Builder">Done my part</hc>' },
  });
  const rows = { text: note };
  const { directory } = stoppedHerd({ rows: () => rows.text });
  const receiver = await (await directory.open("t4")).read();
  assert.deepEqual(receiver.turns, [{ by: "Builder", note: true, text: "Done my part" }]);
  assert.equal(receiver.stop, undefined);
  rows.text = stopRecord;
  const sender = await (await directory.open("t3")).read();
  assert.equal(sender.turns[0].text, "Builder is out of Codex usage. Try again at 4:23 PM.");
  assert.equal((await directory.list())[0].stopped, true);
});

test("A stop written just after the first look still reaches the list", async () => {
  const rows = { text: "" };
  const herd = stoppedHerd({ rows: () => rows.text });
  assert.equal((await herd.directory.list())[0].stopped, undefined);
  rows.text = stopRecord;
  assert.equal((await herd.directory.list())[0].stopped, true);
  const plain = stoppedHerd({ status: "done", rows: () => "" });
  for (let i = 0; i < 5; i++) await plain.directory.list();
  assert.equal(plain.reads(), 2);
});

test("A transcript that never opens does not hold up the list", async () => {
  const herd = stoppedHerd({ hangs: true });
  const [builder, other] = await herd.directory.list();
  assert.equal(builder.name, "Builder");
  assert.equal(builder.stopped, undefined);
  assert.equal(other.address, "t4");
});

test("An agent with no transcript is looked for twice, not on every refresh", async () => {
  const herd = stoppedHerd({ status: "idle", missing: true });
  for (let i = 0; i < 5; i++) await herd.directory.list();
  const looks = herd.calls.filter((c) => /find$|lsof$/.test(c[0])).length;
  assert.equal(looks, 2);
});

test("A live Claude Code source knows its conversation and folder", async () => {
  const { directory } = fake();
  const { profile } = await (await directory.open("t2")).read();
  assert.equal(profile.session, claudeId);
  assert.equal(profile.command, `cd '/Users/test/work' && claude --resume ${claudeId}`);
});
