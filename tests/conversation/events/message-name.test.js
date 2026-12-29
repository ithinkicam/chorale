import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationEvents } from "../../../shared/conversation/events.js";
import { messageName } from "../../../shared/conversation/message-name.js";
import { supper, toLines } from "../fixtures/supper.js";

const session = "3f0c1c52-6a0e-4d0b-9a51-0d6b2f6f8a01";
const uuid = (n) => "7b1d2c3e-0000-4000-8000-" + String(n).padStart(12, "0");
const reply = (n) => "msg_" + String(n).padStart(50, "0");
const time = (n) => new Date(Date.UTC(2026, 0, 5, 18, 0, n)).toISOString();
const [asks, answers] = ["What shall we cook?", "Soup, then bread."];

// One turn of talk, as each program writes it. `n` numbers the records.
const talk = {
  "claude-code": (n, words = [asks, answers]) => [
    { type: "user", uuid: uuid(n), timestamp: time(n), origin: { kind: "human" }, message: { content: words[0] } },
    { type: "assistant", uuid: uuid(n + 1), timestamp: time(n + 1), message: { id: "msg-" + n, content: [{ type: "text", text: words[1] }] } },
  ],
  codex: (n, words = [asks, answers]) =>
    [["UserMessage", uuid(n), "text"], ["AgentMessage", reply(n), "Text"]].map(([type, id, kind], i) => ({
      timestamp: time(n + i), type: "event_msg",
      payload: { type: "item_completed", thread_id: session, turn_id: "turn-" + n, item: { type, id, content: [{ type: kind, text: words[i] }] } },
    })),
  antigravity: (n, words = [asks, answers], at = n) => [
    { step_index: n, created_at: time(at), type: "USER_INPUT", status: "DONE", content: `<USER_REQUEST>\n${words[0]}\n</USER_REQUEST>` },
    { step_index: n + 1, created_at: time(at + 1), type: "PLANNER_RESPONSE", status: "DONE", content: words[1] },
  ],
};
const harnesses = Object.keys(talk);

function named(harness, records, { id = session, truncated = false } = {}) {
  const stream = conversationEvents({ harness, session: id, truncated });
  return [...stream.push(toLines(records)), ...stream.end()]
    .filter(({ kind }) => kind === "message" || kind === "note")
    .map((event) => [event.text, messageName(event)]);
}
const names = (...args) => named(...args).map(([, name]) => name);

for (const harness of harnesses) {
  const turn = talk[harness];
  test(`${harness}: every message has a name of its own, even when the words are the same`, () => {
    const all = names(harness, [...turn(1), ...turn(11)]);
    assert.equal(all.filter(Boolean).length, 4);
    assert.equal(new Set(all).size, 4);
  });

  test(`${harness}: a name survives a reload, a restart and more messages after it`, () => {
    const before = names(harness, turn(1));
    assert.ok(before.every(Boolean));
    assert.deepEqual(names(harness, turn(1)), before);
    // A resumed session keeps its ID, and adds to the same transcript.
    assert.deepEqual(names(harness, [...turn(1), ...turn(11)]).slice(0, 2), before);
  });

  test(`${harness}: a name survives older messages leaving the page`, () => {
    const all = names(harness, [...turn(1), ...turn(11), ...turn(21)]);
    assert.ok(all.every(Boolean));
    assert.deepEqual(names(harness, [...turn(11), ...turn(21)], { truncated: true }), all.slice(2));
    assert.deepEqual(names(harness, [...turn(11), ...turn(21)].slice(1), { truncated: true }), all.slice(3));
  });

  test(`${harness}: after a clear or in a copy, the same words are another message`, () => {
    const other = names(harness, turn(1), { id: "0b7e4a11-5f5f-4c0e-8a55-7d1f4a1b2c3d" });
    const first = names(harness, turn(1));
    assert.ok([...first, ...other].every(Boolean));
    assert.ok(!other.some((name) => first.includes(name)));
  });

  test(`${harness}: a record with no time or no ID has no name`, () => {
    const [mine, theirs] = turn(1);
    const without = (record, field) => JSON.parse(JSON.stringify(record, (key, value) => (key === field ? undefined : value)));
    const clock = harness === "antigravity" ? "created_at" : "timestamp";
    assert.deepEqual(names(harness, [without(mine, clock), theirs]).map(Boolean), [false, true]);
    if (harness === "antigravity") return;
    const id = harness === "codex" ? "id" : "uuid";
    assert.deepEqual(names(harness, [without(mine, id), theirs]).map(Boolean), [false, true]);
  });
}

test("Antigravity: a step used again after a rewind isn't the message it replaced", () => {
  const [, before] = names("antigravity", talk.antigravity(1));
  const again = talk.antigravity(1, [asks, "Pie instead."], 31);
  // Written over the old turn, or added after it.
  const [, over] = names("antigravity", again);
  const [, kept, , added] = names("antigravity", [...talk.antigravity(1), ...again]);
  assert.ok(before);
  assert.equal(kept, before);
  for (const name of [over, added]) assert.notEqual(name, before);
});

test("Codex: a counter such as item-3 names nothing, as another thread or a resume can count again", () => {
  const turn = talk.codex(1);
  for (const id of ["item-3", "3", "item_12", "msg_3"]) {
    turn[1].payload.item.id = id;
    assert.deepEqual(names("codex", turn).map(Boolean), [true, false], id);
  }
  // Codex has also used a call's ID, which ends in 32 random characters.
  turn[1].payload.item.id = "call_" + "0a1b2c3d".repeat(4);
  assert.equal(names("codex", turn).filter(Boolean).length, 2);
  const older = [{ timestamp: time(1), type: "event_msg", payload: { type: "user_message", message: asks } }];
  assert.deepEqual(names("codex", older), [null]);
});

test("Claude Code: an ID that isn't one of its own kind names nothing", () => {
  const [mine] = talk["claude-code"](1);
  assert.ok(names("claude-code", [mine])[0]);
  for (const id of ["c1", "1", "line-4"]) assert.deepEqual(names("claude-code", [{ ...mine, uuid: id }]), [null], id);
});

test("An ID that comes back with other words isn't given the first message's name", () => {
  for (const harness of ["claude-code", "codex"]) {
    const [first] = talk[harness](1), [second] = talk[harness](1, ["Something else?", answers]);
    const [kept, clash] = names(harness, [first, second]);
    assert.ok(kept);
    assert.equal(clash, null);
    // Read alone after the first has left the page, its own time tells it apart.
    const [later] = names(harness, [{ ...second, timestamp: time(40) }], { truncated: true });
    assert.notEqual(later, kept);
  }
});

test("Known limit: one ID and one time for two messages can't be told apart once the first has left the page", () => {
  for (const harness of harnesses) {
    const [first] = talk[harness](1), [second] = talk[harness](1, ["Something else?", answers]);
    const [kept, clash] = names(harness, [first, second]);
    assert.ok(kept);
    assert.equal(clash, null);
    assert.deepEqual(names(harness, [second], { truncated: true }), [kept]);
  }
});

test("Two pieces of text in one reply have a name each, and thinking or tools before them don't change it", () => {
  const [, theirs] = talk["claude-code"](1);
  theirs.message.content = [{ type: "text", text: "First." }, { type: "tool_use", id: "one", name: "Read", input: {} }, { type: "text", text: "Second." }];
  const both = names("claude-code", [theirs]);
  assert.equal(new Set(both.filter(Boolean)).size, 2);
});

test("A message from another singer can be named, and nothing but a message can", () => {
  const note = '<hc from="t7 review">The pantry list is ready.</hc>';
  for (const harness of harnesses) assert.ok(names(harness, talk[harness](1, [note, answers]))[0], harness);
  for (const harness of harnesses) {
    const stream = conversationEvents({ harness, session, truncated: true });
    const rest = [...stream.push(toLines(supper[harness])), ...stream.end()].filter(({ kind }) => kind !== "message" && kind !== "note");
    assert.ok(rest.length > 3);
    assert.deepEqual(rest.map(messageName).filter(Boolean), [], harness);
  }
});
