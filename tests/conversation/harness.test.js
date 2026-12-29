import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationEvents } from "../../shared/conversation/events.js";
import { toLines } from "./fixtures/supper.js";

const at = "2026-01-05T18:00:00.000Z";
const later = "2026-01-05T18:00:03.500Z";
const readAll = (harness, records) => {
  const stream = conversationEvents({ harness, session: "s1", zone: "America/New_York" });
  return [...stream.push(toLines(records)), ...stream.end()];
};
const only = (events, kind) => events.filter((e) => e.kind === kind);
const brief = (events, ...keys) => events.map((e) => keys.map((key) => e[key]));

const claude = {
  call: (id, uuid = "u-" + id) => ({ type: "assistant", uuid, timestamp: at, message: { id: "m1", content: [{ type: "tool_use", id, name: "Bash", input: {} }] } }),
  result: (id, extra = {}, block = {}) => ({ type: "user", uuid: "r-" + id, timestamp: later, message: { content: [{ type: "tool_result", tool_use_id: id, content: "x", ...block }] }, ...extra }),
  user: (uuid, content, extra = { origin: { kind: "human" } }) => ({ type: "user", uuid, timestamp: at, message: { content }, ...extra }),
  reply: (uuid, content, extra = {}) => ({ type: "assistant", uuid, timestamp: at, message: { id: "m1", content }, ...extra }),
};
const codex = {
  event: (payload) => ({ timestamp: at, type: "event_msg", payload }),
  response: (payload, timestamp = at) => ({ timestamp, type: "response_item", payload }),
  item: (item) => codex.event({ type: "item_completed", turn_id: "turn-1", item }),
  call: (call_id, id = "i-" + call_id) => codex.response({ type: "function_call", id, call_id, name: "exec_command", arguments: "{}" }),
  output: (call_id) => codex.response({ type: "function_call_output", id: "o-" + call_id, call_id, output: "x" }, later),
};
const agy = {
  step: (step_index, type, extra = {}) => ({ step_index, created_at: at, type, status: "DONE", ...extra }),
  calls: (index, ...names) => agy.step(index, "PLANNER_RESPONSE", { tool_calls: names.map((name) => ({ name, args: {} })) }),
  user: (index, text) => agy.step(index, "USER_INPUT", { content: `<USER_REQUEST>${text}</USER_REQUEST>` }),
};

test("Claude Code records who refused a tool, and a refusal isn't a failure", () => {
  const kinds = { a: "user-rejected", b: "permission-rule", c: "automode-blocked", d: "something-new" };
  const events = readAll("claude-code", Object.entries(kinds).flatMap(([id, toolDenialKind]) => [
    claude.call(id), claude.result(id, { toolDenialKind }, { is_error: true }),
  ]));
  assert.deepEqual(brief(only(events, "approval"), "call", "state", "by"), [
    ["a", "denied", "you"], ["b", "denied", "rule"], ["c", "denied", "automatic"], ["d", "denied", "unknown"],
  ]);
  assert.ok(only(events, "tool-result").every((e) => e.outcome === "denied"));
});

test("A tool that ran is never taken as approved", () => {
  assert.deepEqual(only(readAll("claude-code", [claude.call("a"), claude.result("a")]), "approval"), []);
  assert.deepEqual(only(readAll("codex", [codex.call("a"), codex.output("a")]), "approval"), []);
});

test("Work moved to the background is running, and an interrupted command is cancelled", () => {
  const events = readAll("claude-code", [
    claude.call("a"), claude.result("a", { toolUseResult: { backgroundTaskId: "b1", interrupted: false } }),
    claude.call("b"), claude.result("b", { toolUseResult: { isAsync: true } }),
    claude.call("c"), claude.result("c", { toolUseResult: { interrupted: true } }, { is_error: true }),
  ]);
  assert.deepEqual(brief(only(events, "tool-result"), "call", "outcome", "ms"), [
    ["a", "running", 3500], ["b", "running", 3500], ["c", "cancelled", 3500],
  ]);
});

test("Interruptions are kept, and only Claude Code says who interrupted", () => {
  const [mine] = readAll("claude-code", [claude.user("u", [{ type: "text", text: "[Request interrupted by user for tool use]" }], {})]);
  assert.deepEqual([mine.kind, mine.by], ["interruption", "you"]);
  const [theirs] = readAll("codex", [codex.event({ type: "turn_aborted", turn_id: "turn-1", reason: "interrupted" })]);
  assert.deepEqual([theirs.kind, theirs.by, theirs.source.record], ["interruption", "unknown", "turn-1"]);
});

test("Thinking says only whether the harness saved something readable", () => {
  const seen = (harness, records) => brief(only(readAll(harness, records), "thinking"), "readable");
  assert.deepEqual(seen("claude-code", [
    claude.reply("a", [{ type: "thinking", thinking: "", signature: "x" }]),
    claude.reply("b", [{ type: "redacted_thinking", data: "x" }]),
    claude.reply("c", [{ type: "thinking", thinking: "words" }]),
  ]), [[false], [false], [true]]);
  assert.deepEqual(seen("codex", [
    codex.response({ type: "reasoning", id: "a", summary: [], encrypted_content: "x" }),
    codex.response({ type: "reasoning", id: "b", summary: [{ type: "summary_text", text: "words" }] }),
  ]), [[false], [true]]);
  assert.deepEqual(seen("antigravity", [agy.step(0, "PLANNER_RESPONSE", { content: "Hi" })]), []);
});

test("Images Cami sends are attachments without their data or path", () => {
  const [first, second] = readAll("claude-code", [
    claude.user("u", [{ type: "image", source: { media_type: "image/png", data: "PRIVATE" } }, { type: "text", text: "This one" }]),
  ]);
  assert.equal(first.text, "This one");
  assert.deepEqual([second.kind, second.by, second.call, second.media, second.mime], ["attachment", "you", null, "image", "image/png"]);
  const sent = readAll("codex", [
    codex.item({ type: "UserMessage", id: "x", content: [{ type: "local_image", path: "/PRIVATE.png" }, { type: "text", text: "This one" }] }),
    codex.event({ type: "user_message", message: "And this", local_images: ["/PRIVATE.png"] }),
  ]);
  assert.deepEqual(brief(only(sent, "attachment"), "by", "media"), [["you", "image"], ["you", "image"]]);
  assert.doesNotMatch(JSON.stringify([first, second, sent]), /PRIVATE/);
});

test("A stop that isn't about usage is an error, never the agent's words", () => {
  const claudeStop = readAll("claude-code", [claude.reply("a", [{ type: "text", text: "API Error" }], { isApiErrorMessage: true, error: "server_error" })]);
  const codexStop = readAll("codex", [codex.event({ type: "task_complete", turn_id: "t", error: { codex_error_info: "other", message: "x" } })]);
  for (const events of [claudeStop, codexStop])
    assert.deepEqual(brief(events, "kind", "reason", "when", "until"), [["stop", "error", null, null]]);
});

test("Codex's own failure stands when the plain return follows, and sharpens one that came before", () => {
  const failed = codex.item({ type: "CommandExecution", id: "a", status: "failed" });
  const before = only(readAll("codex", [codex.call("a"), failed, codex.output("a")]), "tool-result");
  assert.deepEqual(brief(before, "outcome"), [["failed"]]);
  const after = only(readAll("codex", [codex.call("a"), codex.output("a"), failed]), "tool-result");
  assert.deepEqual(brief(after, "outcome", "unsure"), [["returned", []], ["failed", []]]);
});

test("A refused Codex command is kept even when its call can't be found", () => {
  const events = readAll("codex", [
    codex.call("a"), codex.item({ type: "CommandExecution", id: "a", status: "declined" }), codex.output("a"),
    codex.item({ type: "FileChange", id: "inner", status: "declined" }),
    codex.item({ type: "CommandExecution", id: "inner-2", status: "failed" }),
  ]);
  assert.deepEqual(brief(only(events, "approval"), "call", "by", "unsure"), [["a", "unknown", []], [null, "unknown", ["call"]]]);
  assert.deepEqual(brief(only(events, "tool-result"), "call", "outcome"), [["a", "denied"]]);
});

test("An ID used again for something different is kept and marked as conflicting", () => {
  const events = readAll("claude-code", [
    claude.reply("a", [{ type: "text", text: "First" }]),
    claude.reply("a", [{ type: "text", text: "Second" }]),
    claude.reply("a", [{ type: "text", text: "Second" }]),
    claude.call("t"), claude.result("t", {}, { is_error: true }), claude.result("t", { toolDenialKind: "user-rejected" }),
  ]);
  assert.deepEqual(brief(only(events, "message"), "text", "unsure"), [["First", []], ["Second", ["conflicting"]]]);
  assert.deepEqual(brief(only(events, "tool-result"), "outcome", "unsure"), [["failed", []], ["denied", ["conflicting"]]]);
  assert.equal(new Set(events.map((e) => e.id)).size, events.length);
});

test("A record or call without an ID is marked, not matched by guesswork", () => {
  const [message] = readAll("codex", [codex.event({ type: "agent_message", message: "Hi" })]);
  assert.deepEqual([message.source.record, message.unsure], [null, ["position"]]);
  const events = readAll("codex", [
    codex.response({ type: "function_call", id: "x", name: "search" }),
    codex.response({ type: "function_call_output", id: "y", output: "x" }),
  ]);
  assert.deepEqual(brief(events, "kind", "call", "unsure"), [["tool-call", null, ["call"]], ["tool-result", null, ["call"]]]);
});

test("A Claude Code message that doesn't say who wrote it is marked", () => {
  const events = readAll("claude-code", [claude.user("a", "Old message", {}), claude.user("b", "New message"), claude.user("c", "Not hers", { origin: { kind: "peer" } })]);
  assert.deepEqual(brief(events, "text", "unsure"), [["Old message", ["author"]], ["New message", []]]);
});

test("Antigravity results go to calls in order and say so", () => {
  const events = readAll("antigravity", [
    agy.calls(1, "read_file", "run_command", "list_dir"),
    agy.step(2, "GENERIC"), agy.step(3, "GENERIC", { status: "RUNNING" }), agy.step(4, "GENERIC", { status: "CANCELED" }),
    agy.step(3, "GENERIC", { status: "RUNNING" }), agy.step(3, "GENERIC"),
    agy.step(5, "GENERIC", { status: "BRAND_NEW" }),
  ]);
  assert.deepEqual(brief(only(events, "tool-result"), "call", "outcome", "unsure"), [
    ["ag1-0", "returned", ["order"]], ["ag1-1", "running", ["order"]], ["ag1-2", "cancelled", ["order"]],
    ["ag1-1", "returned", ["late", "order"]], [null, "unknown", ["call"]],
  ]);
});

test("An Antigravity call passed over by the next turn is unknown, not 'not run'", () => {
  const events = readAll("antigravity", [agy.calls(1, "run_command"), agy.user(2, "Stop"), agy.calls(3, "read_file"), agy.step(4, "GENERIC")]);
  assert.deepEqual(brief(only(events, "tool-result"), "call", "outcome", "unsure"), [
    ["ag1-0", "unknown", ["unrecorded"]], ["ag3-0", "returned", ["order"]],
  ]);
});

test("An Antigravity record that arrives out of order is marked and takes no one's result", () => {
  const events = readAll("antigravity", [agy.calls(5, "read_file"), agy.calls(3, "run_command"), agy.user(4, "Earlier"), agy.step(6, "GENERIC"), agy.step(7, "GENERIC")]);
  assert.deepEqual(brief(events, "kind", "call", "unsure"), [
    ["tool-call", "ag5-0", []], ["tool-call", "ag3-0", ["late"]], ["message", undefined, ["late"]], ["tool-result", "ag5-0", ["order"]],
    ["tool-result", null, ["call"]],
  ]);
});

test("Claude Code's helper, meta and summary records add no events of any kind", () => {
  const image = [{ type: "image", source: { media_type: "image/png", data: "x" } }];
  const work = [{ type: "thinking", thinking: "" }, { type: "text", text: "Helper" }, { type: "tool_use", id: "t", name: "Bash", input: {} }];
  const events = readAll("claude-code", [
    claude.reply("a", work, { isSidechain: true }),
    claude.reply("b", work, { isMeta: true }),
    claude.user("c", image, { origin: { kind: "human" }, isCompactSummary: true }),
    { type: "attachment", uuid: "d", timestamp: at, attachment: { type: "queued_command", prompt: image, origin: { kind: "human" }, isMeta: true } },
  ]);
  assert.deepEqual(events, []);
});
