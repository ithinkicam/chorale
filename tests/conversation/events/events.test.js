import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationEvents, harnesses } from "../../../shared/conversation/events.js";
import { supper, toLines } from "../fixtures/supper.js";

const start = (harness, extra) => conversationEvents({ harness, session: "s1", zone: "America/New_York", ...extra });
const readAll = (harness, records, extra) => {
  const stream = start(harness, extra);
  return [...stream.push(toLines(records)), ...stream.end()];
};
const facts = ({ id, source, unsure, at, ...rest }) => rest;

test("Each harness's record of the same conversation gives the same events", () => {
  const picture = { kind: "attachment", by: "tool", media: "image" };
  for (const harness of harnesses) {
    const calls = new Map();
    const events = readAll(harness, supper[harness]).map(({ id, source, unsure, name, label, mime, ...event }) => {
      if (event.kind === "tool-call") calls.set(event.call, calls.size + 1);
      if ("call" in event) event.call = calls.get(event.call);
      // Antigravity writes a batch of calls in one record, so it has one time for them.
      if (event.kind === "tool-call") delete event.at;
      if (event.kind === "tool-result") delete event.ms;
      if (event.at) event.at = new Date(event.at).getUTCSeconds();
      else if (event.at === null) event.at = 0;
      return event;
    });
    const expected = [
      { kind: "message", at: 0, by: "you", text: "Plan the choir supper" },
      { kind: "thinking", at: 1, readable: true },
      { kind: "message", at: 2, by: "agent", text: "I'll check the pantry." },
      { kind: "tool-call", call: 1 },
      { kind: "tool-call", call: 2 },
      { kind: "tool-result", at: 5, call: 1, outcome: "failed" },
      { kind: "tool-result", at: 6, call: 2, outcome: "returned" },
      { ...picture, at: 6, call: 2 },
      { kind: "note", at: 7, from: "t7 review", text: "The pantry list is ready." },
      { kind: "message", at: 8, by: "agent", text: "Soup and bread, then." },
    ];
    // OpenCode's lines leave out what tools gave back, pictures included.
    assert.deepEqual(events, expected.filter(({ kind }) => harness !== "opencode" || kind !== "attachment"), harness);
  }
});

test("Thinking, tool input, tool output and image data never reach an event", () => {
  for (const harness of harnesses) {
    assert.match(toLines(supper[harness]), /PRIVATE/);
    assert.doesNotMatch(JSON.stringify(readAll(harness, supper[harness])), /PRIVATE/, harness);
  }
});

test("A transcript cut anywhere gives the same events as one read whole", () => {
  for (const harness of harnesses) {
    const text = toLines(supper[harness]);
    const whole = readAll(harness, supper[harness]);
    for (const size of [1, 7, 64, 501]) {
      const stream = start(harness);
      const events = [];
      for (let i = 0; i < text.length; i += size) events.push(...stream.push(text.slice(i, i + size)));
      assert.deepEqual([...events, ...stream.end()], whole, harness + " in pieces of " + size);
    }
  }
});

test("Reading the same records again adds nothing", () => {
  for (const harness of harnesses) {
    const stream = start(harness);
    const text = toLines(supper[harness]);
    assert.ok(stream.push(text).length);
    assert.deepEqual(stream.push(text), [], harness);
  }
});

test("Every event has its own ID and says which harness, session and record it came from", () => {
  for (const harness of harnesses) {
    const events = readAll(harness, supper[harness]);
    assert.equal(new Set(events.map((e) => e.id)).size, events.length);
    for (const event of events) {
      assert.equal(event.source.harness, harness);
      assert.equal(event.source.session, "s1");
      assert.equal(typeof event.source.record, "string");
    }
  }
  assert.throws(() => start("toaster"), /Unknown harness/);
  assert.throws(() => conversationEvents({ harness: "codex" }), /session/);
});

test("An unfinished last line waits for the rest, and is a gap only when the read ends", () => {
  for (const harness of harnesses) {
    const text = toLines(supper[harness]);
    const cut = text.length - 20;
    const waiting = start(harness);
    const before = waiting.push(text.slice(0, cut));
    assert.ok(!before.some((e) => e.kind === "gap" || e.text === "Soup and bread, then."));
    assert.equal(waiting.push(text.slice(cut)).at(-1).text, "Soup and bread, then.");
    const ended = start(harness);
    ended.push(text.slice(0, cut));
    assert.deepEqual(ended.end().map(facts), [{ kind: "gap", reason: "unfinished" }]);
  }
});

test("A finished last line without a line break is still read", () => {
  const stream = start("codex");
  stream.push(toLines(supper.codex).trimEnd());
  assert.equal(stream.end()[0].text, "Soup and bread, then.");
});

test("A cut start and an unreadable line are shown as gaps, and reading goes on", () => {
  for (const harness of harnesses) {
    const stream = start(harness, { truncated: true });
    const text = toLines(supper[harness]);
    const events = stream.push('ent":"half a record"}\nnull\n\n' + text);
    assert.deepEqual(events.slice(0, 3).map(facts), [
      { kind: "gap", reason: "truncated" },
      { kind: "gap", reason: "unreadable" },
      { kind: "gap", reason: "unreadable" },
    ]);
    assert.equal(events.at(-1).text, "Soup and bread, then.");
  }
});

test("A result whose call was cut away is kept and marked", () => {
  const from = { "claude-code": 5, codex: 7, antigravity: 5 };
  // OpenCode keeps a call and its result together.
  for (const harness of Object.keys(from)) {
    const events = readAll(harness, supper[harness].slice(from[harness]), { truncated: true });
    const result = events.find((e) => e.kind === "tool-result");
    assert.ok(result.unsure.includes("call"), harness);
    assert.equal(result.ms, null);
  }
});

test("A call with no result yet has no result event", () => {
  const upTo = { "claude-code": 5, codex: 6, antigravity: 5, opencode: 4 };
  for (const harness of harnesses) {
    const records = structuredClone(supper[harness].slice(0, upTo[harness]));
    if (harness === "opencode") for (const part of records.at(-1).parts) part.state.status = "running";
    const events = readAll(harness, records);
    assert.equal(events.filter((e) => e.kind === "tool-call").length, 2);
    assert.equal(events.filter((e) => e.kind === "tool-result").length, 0, harness);
  }
});

test("No outcome claims success, even for a clean return", () => {
  const known = new Set(["unknown", "running", "returned", "failed", "denied", "cancelled"]);
  for (const harness of harnesses)
    for (const event of readAll(harness, supper[harness]))
      if (event.kind === "tool-result") assert.ok(known.has(event.outcome));
});

test("Records with fields of the wrong type never stop the stream", () => {
  const odd = [null, 7, "text", true, [], [null], {}, { type: "text", text: 4 }];
  const twist = (value, swap) =>
    Object.keys(value ?? {}).flatMap((key) => [
      { ...value, [key]: swap },
      ...(value[key] && typeof value[key] === "object" && !Array.isArray(value[key])
        ? twist(value[key], swap).map((inner) => ({ ...value, [key]: inner }))
        : []),
    ]);
  for (const harness of harnesses)
    for (const swap of odd) {
      const stream = start(harness);
      stream.push(toLines(supper[harness].flatMap((record) => twist(record, swap))));
      const last = { "claude-code": "fresh", codex: "fresh", opencode: "fresh" }[harness];
      const fine = structuredClone(supper[harness].at(-1));
      if (last === undefined) fine.step_index = 99;
      else if (harness === "codex") fine.payload.item.id = last;
      else if (harness === "opencode") fine.id = last;
      else fine.uuid = last;
      assert.equal(stream.push(toLines([fine])).at(-1).text, "Soup and bread, then.", harness);
    }
});

test("An approval still open comes from Herdr's status, for every harness", () => {
  for (const harness of harnesses) {
    const stream = start(harness);
    const blocked = { state: "blocked", kind: "permission", msg: "PRIVATE-command" };
    const [open, ...none] = stream.status(blocked, 5);
    assert.deepEqual(none, []);
    assert.deepEqual(facts(open), { kind: "approval", call: null, state: "waiting", by: null });
    assert.deepEqual([open.source.from, open.unsure, open.at], ["herdr", ["call"], 5]);
    assert.doesNotMatch(JSON.stringify(open), /PRIVATE/);
    assert.deepEqual(stream.status(blocked, 6), []);
    const [closed] = stream.status({ state: "working" }, 7);
    assert.deepEqual(facts(closed), { kind: "approval", call: null, state: "closed", by: null });
    assert.notEqual(stream.status(blocked, 8)[0].id, open.id);
  }
});

test("A blocked agent that asks a question or for a login isn't asking for approval", () => {
  const stream = start("codex");
  assert.deepEqual(stream.status({ state: "blocked", kind: "question" }), []);
  assert.deepEqual(stream.status({ state: "blocked", kind: "auth" }), []);
  assert.deepEqual(stream.status({ state: "blocked" })[0].unsure, ["call", "kind"]);
});
