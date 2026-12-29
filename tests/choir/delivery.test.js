import { test } from "node:test";
import assert from "node:assert/strict";
import { deliver as attempt, look, plan, recipient, restriction } from "../../native/composer/delivery.js";
const deliver = async (...args) => (await attempt(...args)).sent;
const status = (state) => ({
  code: 0,
  stdout: JSON.stringify({ status: { state } }),
});
const a = { address: "t4", app: "codex", tab: "a", status: "idle" };
const b = { ...a, address: "remote/t4", tab: "b" };

test("Draft delivery never falls back to a different terminal", async () => {
  assert.equal(recipient({ terminal: "shell" }, [a, b]), null);
  assert.equal(recipient({ terminal: a.address, shown: b.address }, [a, b]), b);
  const calls = [];
  for (const other of [
    null,
    b,
    { ...a, tab: "new" },
    { ...a, app: "claude-code" },
    { ...a, status: "blocked" },
    { ...a, status: "working" },
  ]) {
    assert.equal(
      await deliver(a, other, "hello", (args) => calls.push(args)),
      false,
    );
  }
  assert.deepEqual(calls, []);
});
test("Send preserves multiline text and requires explicit success", async () => {
  const calls = [];
  const text = "--draft\nSecond line";
  assert.equal(
    await deliver(b, b, text, (args) => {
      if (args[0] === "get") return status("idle");
      calls.push(args);
      return { code: 0 };
    }),
    true,
  );
  assert.deepEqual(calls, [["send", "--if", "idle", "--", "remote/t4", text]]);
  assert.equal(await deliver(b, b, text, () => ({ code: 1 })), false);
  assert.equal(
    await deliver(b, b, text, () => {
      throw Error();
    }),
    false,
  );
  assert.equal(await deliver(b, b, "  ", () => ({ code: 0 })), false);
});

test("Only Command Enter requests delivery in the Mac draft editor", async () => {
  const { draftAction } = await import("../../native/composer/delivery.js");
  assert.equal(draftAction({ secondary: true }), "send");
  for (const event of [
    {},
    { secondary: false },
    { shift: true },
    { secondary: true, shift: true },
  ]) {
    assert.equal(draftAction(event), "newline");
  }
});

test("Native change before submit keeps one newline or sends the original draft once", async () => {
  const { wireDraft } = await import("../../native/composer/delivery.js");
  const events = {},
    sent = [];
  let value = "",
    range;
  const box = {
    value: () => value,
    on: (name, fn) => (events[name] = fn),
    selected_range: () => range,
    set_selected_range: (next) => (range = next),
    set_value(text) {
      value = text;
      events.change();
    },
  };
  wireDraft(
    box,
    () => sent.push(value),
    () => {},
  );
  box.set_value("first");
  box.set_value("first\n");
  events.submit({ secondary: false });
  assert.equal(value, "first\n");
  assert.deepEqual(sent, []);
  box.set_value("first\nsecond");
  box.set_value("first\nsecond\n");
  range = { start: 13, end: 13 };
  events.submit({ secondary: true });
  assert.deepEqual(sent, ["first\nsecond"]);
  assert.equal(value, "first\nsecond");
  box.set_value("first\ns\nd");
  range = { start: 8, end: 8 };
  events.submit({ secondary: true });
  assert.equal(value, "first\nsecond");
  assert.deepEqual(range, { start: 7, end: 11 });
});

test("A completed turn shown as idle sends once without force", async () => {
  for (const visible of ["idle", "done"]) {
    const calls = [];
    const ok = await deliver(
      a,
      { ...a, status: visible },
      "one\ntwo",
      async (args) => {
        calls.push(args);
        return args[0] === "get" ? status("done") : { code: 0 };
      },
    );
    assert.equal(ok, true);
    assert.deepEqual(calls, [
      ["get", "t4", "--json"],
      ["send", "--", "t4", "one\ntwo"],
    ]);
  }
});

test("A changed recipient or busy core cancels before paste", async () => {
  for (const state of ["working", "blocked", "error", null, "done"]) {
    const calls = [];
    assert.equal(
      await deliver(
        a,
        a,
        "draft",
        (args) => {
          calls.push(args);
          return status(state);
        },
        () => (state === "done" ? b : a),
      ),
      false,
    );
    assert.deepEqual(calls, [["get", "t4", "--json"]]);
  }
});

test("An uncertain send is never retried", async () => {
  let attempts = 0;
  assert.equal(
    await deliver(a, a, "draft", (args) => {
      if (args[0] === "get") return status("done");
      attempts++;
      return { code: 1 };
    }),
    false,
  );
  assert.equal(attempts, 1);
});

test("A replacement process in the same terminal cannot receive a previous draft", async () => {
  const { processKey } = await import("../../native/composer/delivery.js");
  const original = { created_ms: 55, foreground: { pid: 101 } };
  const target = { ...a, processKey: processKey(original) };
  for (const record of [
    { ...original, created_ms: 56 },
    { ...original, foreground: { pid: 102 } },
    {},
  ]) {
    const calls = [];
    assert.equal(
      await deliver(target, a, "private", (args) => {
        calls.push(args[0]);
        return {
          code: 0,
          stdout: JSON.stringify({ ...record, status: { state: "idle" } }),
        };
      }),
      false,
    );
    assert.deepEqual(calls, ["get"]);
  }
});

test("A usage stop holds the draft until its reset, then lets an error session take it", async () => {
  const stop = (until) => ({ role: "stop", when: null, until });
  const now = 1000000;
  const later = stop(now + 3600000);
  for (const state of ["blocked", "done", "idle"])
    assert.equal(
      restriction(a, { ...a, status: state }, later, now),
      "Out of usage",
    );
  const blocked = { ...a, status: "blocked" };
  assert.equal(restriction(a, blocked, stop(now - 1), now), "");
  assert.equal(restriction(a, blocked, stop(null)), "");
  assert.equal(restriction(a, blocked, null), "Check terminal");
  assert.equal(restriction(a, { ...a, status: "working" }, stop(null)), "Wait for idle");
  assert.equal(restriction(a, b, stop(null)), "Return to this agent");

  const attemptWith = async (core, held, anyway) => {
    const sends = [];
    const ok = await deliver(
      a,
      blocked,
      "hello",
      (args) => {
        if (args[0] === "get") return status(core);
        sends.push(args);
        return { code: 0 };
      },
      () => blocked,
      () => held,
      () => now,
      anyway,
    );
    return { ok, sends };
  };
  assert.deepEqual(await attemptWith("error", stop(null)), {
    ok: true,
    sends: [["send", "--", "t4", "hello"]],
  });
  for (const [core, held] of [
    ["error", later],
    ["error", null],
    ["blocked", stop(null)],
    ["working", stop(null)],
  ])
    assert.deepEqual(await attemptWith(core, held), { ok: false, sends: [] });
  for (const core of ["error", "done", "idle"]) {
    const { ok, sends } = await attemptWith(core, later, true);
    assert.deepEqual([ok, sends.length], [true, 1]);
  }
  for (const [core, held] of [
    ["blocked", later],
    ["working", later],
    ["error", null],
  ])
    assert.deepEqual(await attemptWith(core, held, true), { ok: false, sends: [] });
});

test("Send anyway passes only the wait for usage on the Mac", () => {
  const target = { address: "t1", tab: "a", app: "codex" };
  const stop = { role: "stop", until: 2000 };
  const check = (status, anyway, item = stop) =>
    restriction(target, { ...target, status }, item, 1000, anyway);
  assert.equal(check("idle", false), "Out of usage");
  for (const status of ["idle", "done", "blocked"]) assert.equal(check(status, true), "");
  assert.equal(check("working", true), "Wait for idle");
  assert.equal(check("blocked", true, null), "Check terminal");
  assert.equal(restriction(target, { ...target, address: "t2", status: "idle" }, stop, 1000, true), "Return to this agent");
});

test("Send queues while a singer works or others wait, and a prompt or usage stop still refuses", () => {
  const target = { address: "t1", tab: "a", app: "codex" };
  const ask = (status, more = {}) =>
    Object.values(plan(target, { ...target, status }, { known: true, waiting: false, stop: null, now: 1000, ...more }));
  assert.deepEqual(ask("working"), [true, ""]);
  assert.deepEqual(ask("idle"), [false, ""]);
  assert.deepEqual(ask("done", { waiting: true }), [true, ""]);
  assert.deepEqual(ask("working", { known: false }), [false, "Wait for idle"]);
  assert.deepEqual(ask("blocked"), [false, "Check terminal"]);
  assert.deepEqual(ask("blocked", { waiting: true }), [false, "Check terminal"]);
  const stop = { role: "stop", until: 2000 };
  assert.deepEqual(ask("idle", { waiting: true, stop }), [false, "Out of usage"]);
  for (const until of [null, 500])
    for (const status of ["idle", "done", "blocked"])
      assert.deepEqual(ask(status, { waiting: true, stop: { role: "stop", until } }), [false, ""]);
  assert.deepEqual(ask("idle", { waiting: true, stop, anyway: true }), [false, ""]);
  assert.equal(plan(target, { ...target, tab: "b", status: "working" }, { known: true }).reason, "Return to this agent");
});

test("A refused send says nothing was typed, and any other failure is unsure", async () => {
  const send = (reply, fits) =>
    attempt(a, a, "hi", async (args) => {
      if (args[0] === "get") return status("idle");
      if (!reply) throw Error("timed out");
      return reply;
    }, undefined, undefined, undefined, undefined, fits);
  const failed = (kind) => ({ code: 1, stdout: "", stderr: JSON.stringify({ error: { kind } }) });
  for (const kind of ["blocked", "status_mismatch", "finished", "not_found", "cancelled"])
    assert.deepEqual(await send(failed(kind)), { sent: false, unsure: false });
  for (const reply of [failed("unavailable"), { code: 1, stdout: "", stderr: "?" }, null])
    assert.deepEqual(await send(reply), { sent: false, unsure: true });
  const ok = (body) => ({ code: 0, stdout: body, stderr: "" });
  assert.deepEqual(await send(ok('{"started":true,"turn":7}')), { sent: true, started: true, turn: 7, landed: "started" });
  // The queue sets the rest aside unless a turn began, and this one is under way.
  assert.deepEqual(await send(ok('{"started":true,"turn":7,"status":"working"}')), { sent: true, started: true, turn: 7, landed: "joined" });
  assert.deepEqual(await send(ok('{"started":false,"turn":7}')), { sent: true, started: false, turn: 7, landed: "none" });
  assert.deepEqual(await send(ok('{"started":false}')), { sent: true, started: false, turn: undefined, landed: "none" });
  for (const body of ['{"started":null,"turn":7}', '{"started":true}', '{"started":"yes","turn":7}', "", "null"]) {
    const res = await send(ok(body));
    assert.equal(res.started, false);
    assert.equal(res.landed, undefined);
  }
  assert.deepEqual(await send(ok("{}"), () => false), { sent: false, unsure: false });
});

test("landedOf reports only what Herdr's send reply proves", async () => {
  const { landedOf } = await import("../../native/composer/delivery.js");
  assert.equal(landedOf({ started: true, turn: 4 }, "idle"), "started");
  assert.equal(landedOf({ started: true, turn: 4 }, "working"), "joined");
  assert.equal(landedOf({ started: true, turn: 4, status: "working" }, "done"), "joined");
  assert.equal(landedOf({ started: true, turn: 4, status: "done" }, "done"), "started");
  assert.equal(landedOf({ started: false, turn: 4 }, "working"), "joined");
  assert.equal(landedOf({ started: false }, "working"), "joined");
  assert.equal(landedOf({ started: false, turn: 4 }, "idle"), "none");
  assert.equal(landedOf({ started: false, turn: 4 }, "done"), "none");
  assert.equal(landedOf({ started: false, turn: 4 }, "error"), "none");
  for (const reply of [null, undefined, {}, { started: true }, { started: true, turn: "4" }, { started: null }, { started: "yes" }])
    assert.equal(landedOf(reply, "working"), undefined);
});

test("A look tells a closed or replaced agent from one that can't be read", async () => {
  const { processKey } = await import("../../native/composer/delivery.js");
  const record = { created_ms: 5, foreground: { pid: 10 }, status: { state: "done" }, status_ms: 9, turn: 3 };
  const target = { ...a, processKey: processKey(record) };
  const see = (reply) => look(target, async () => ({ code: 0, stdout: JSON.stringify(reply), ...reply.result }));
  assert.deepEqual(await see(record), { state: "done", turn: 3, since: 9 });
  assert.deepEqual(await see({ ...record, foreground: { pid: 11 } }), { gone: "New process" });
  assert.deepEqual(await see({ ...record, state: "finished" }), { gone: "Terminal closed" });
  assert.deepEqual(await see({ result: { code: 3 } }), { gone: "Terminal closed" });
  assert.equal(await see({ result: { code: 1 } }), null);
});
