import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAgyConversation } from "../../shared/antigravity.js";
import { codexTail, parseCodex } from "../../shared/choir/codex.js";
import { readNotes } from "../../shared/choir/notes.js";
import { readStop } from "../../shared/choir/stops.js";
import { parseConversation } from "../../shared/conversation/conversation.js";
import { parseOpenCode } from "../../shared/conversation/programs/opencode.js";
import { conversationEvents, harnesses } from "../../shared/conversation/events.js";
import { asReader, plain } from "./as-reader.js";
import { supper, toLines } from "./fixtures/supper.js";

const zone = "America/New_York";
const options = { readNotes, readStop: (text, at) => readStop(text, at, zone) };
const readers = { "claude-code": parseConversation, codex: parseCodex, antigravity: parseAgyConversation, opencode: parseOpenCode };
const eventsOf = (harness, text) => {
  const stream = conversationEvents({ harness, session: "s1", zone });
  return [...stream.push(text), ...stream.end()];
};
const same = (harness, text) =>
  assert.deepEqual(asReader(eventsOf(harness, text)), plain(readers[harness](text, options).items), harness);

const at = "2026-01-05T18:00:00.000Z";
const limit = "Usage limit reached. Resets at 11pm (America/New_York)";

test("Events hold the same messages, notes and tool labels the chats show now", () => {
  for (const harness of harnesses) same(harness, toLines(supper[harness]));
});

test("Events hold the same usage stops the chats show now", () => {
  const error = (codex_error_info) => ({ codex_error_info, message: limit });
  same("codex", toLines([
    ...supper.codex,
    { timestamp: at, type: "event_msg", payload: { type: "task_complete", turn_id: "turn-1", error: error("usage_limit_exceeded") } },
    { timestamp: at, type: "event_msg", payload: { type: "task_complete", turn_id: "turn-2", error: error("usage_limit_exceeded") } },
  ]));
  const stopped = (uuid) => ({
    type: "assistant", uuid, timestamp: at, isApiErrorMessage: true, error: "rate_limit", message: { content: [{ type: "text", text: limit }] },
  });
  same("claude-code", toLines([...supper["claude-code"], stopped("s1"), stopped("s2")]));
});

test("Claude's reminders, commands, side work and queued messages are read as the chats read them", () => {
  const human = { origin: { kind: "human" } };
  const user = (uuid, content, extra = human) => ({ type: "user", uuid, timestamp: at, message: { content }, ...extra });
  const queued = (uuid, prompt, kind = "human", extra = {}) => ({
    type: "attachment", uuid, timestamp: at, attachment: { type: "queued_command", prompt, origin: { kind }, ...extra },
  });
  same("claude-code", toLines([
    user("a", "<system-reminder>hidden</system-reminder>\nWhat next?"),
    user("b", '<pasted_content id="7">\nA <b>note</b>\n</pasted_content id="7">'),
    user("c", "<command-name>/clear</command-name>", {}),
    user("d", "<task-notification>done</task-notification>", { origin: { kind: "task-notification" } }),
    user("e", "helper prompt", { isSidechain: true }),
    user("f", "caveat", { isMeta: true }),
    user("g", "summary", { isCompactSummary: true }),
    queued("h", "Use the blue one"),
    queued("i", [{ type: "image", source: {} }, { type: "text", text: "Like this" }]),
    queued("j", "helper report", "peer", { isMeta: true }),
    user("k", 'Before <b>x</b>\n<hc from="t2">One</hc>\n<hc>Herdr notice</hc>\nAfter'),
  ]));
});

test("The shortened Codex transcript both chats read keeps the conversation and drops the details", async () => {
  const folder = mkdtempSync(join(tmpdir(), "chorale-events-"));
  const path = join(folder, "rollout.jsonl");
  writeFileSync(path, toLines(supper.codex));
  const tail = await codexTail(path, (file, args) => {
    const { status, stdout } = spawnSync(file, args, { encoding: "utf8" });
    return { code: status, stdout };
  });
  rmSync(folder, { recursive: true });
  const short = eventsOf("codex", tail.text);
  assert.deepEqual(asReader(short), asReader(eventsOf("codex", toLines(supper.codex))));
  // The filter strips statuses, thinking and images, so a failure reads as returned.
  assert.deepEqual(short.filter((e) => e.kind === "tool-result").map((e) => e.outcome), ["returned", "returned"]);
  assert.ok(!short.some((e) => e.kind === "thinking" || e.kind === "attachment"));
});

const own = "01a29970-0000-7000-8000-000000000001";
const drawings = "/Users/wren/.codex/generated_images/" + own;
const drawn = (savedPath, extra = {}) => ({
  timestamp: at,
  type: "event_msg",
  payload: {
    type: "item_completed",
    thread_id: own,
    turn_id: "turn-1",
    item: {
      type: "Extension", kind: "image_gen.generation", id: "exec-1", status: "completed",
      revisedPrompt: 'PRIVATE prompt with a \\"kind\\"', result: "PRIVATE" + "iVBORw0KGgo+/".repeat(20000) + "==",
      transparentBackground: false, failure: null, savedPath, ...extra,
    },
  },
});
const says = (text) => ({ timestamp: at, type: "event_msg", payload: { type: "agent_message", message: text } });
async function shortened(entries) {
  const folder = mkdtempSync(join(tmpdir(), "chorale-images-"));
  try {
    const path = join(folder, "rollout.jsonl");
    writeFileSync(path, toLines(entries));
    return (await codexTail(path, (file, args) => {
      const { status, stdout } = spawnSync(file, args, { encoding: "utf8" });
      return { code: status, stdout };
    })).text;
  } finally {
    rmSync(folder, { recursive: true });
  }
}

test("An image Codex makes keeps its place, and its pixels and prompt never leave the transcript", async () => {
  const text = await shortened([says("Here it is"), drawn(drawings + "/exec-1.png"), says("Do you like it?")]);
  assert.ok(!text.includes("PRIVATE") && text.length < 2000);
  const { items } = parseCodex(text, { ...options, drawings });
  assert.deepEqual(items, [
    { role: "agent", text: "Here it is" },
    { role: "image", path: drawings + "/exec-1.png" },
    { role: "agent", text: "Do you like it?" },
  ]);
});

test("An image from anywhere but this conversation's own folder has no path to show", async () => {
  const elsewhere = [
    "/Users/wren/.codex/generated_images/01a29970-0000-7000-8000-000000000002/exec-1.png",
    drawings + "/../01a29970-0000-7000-8000-000000000002/exec-1.png",
    drawings + "/more/exec-1.png",
    drawings + "/exec-1.jpg",
    drawings + "/.png",
    drawings + "-other/exec-1.png",
    "/Users/wren/Pictures/family.png",
    "exec-1.png",
    null,
    { path: drawings + "/exec-1.png" },
  ];
  const text = await shortened([...elsewhere.map((path) => drawn(path)), drawn(drawings + "/exec-1.png", { status: "failed" })]);
  const none = { role: "image", path: null };
  assert.deepEqual(parseCodex(text, { ...options, drawings }).items, Array(11).fill(none));
  // Without a known folder nothing is trusted.
  assert.deepEqual(parseCodex(await shortened([drawn(drawings + "/exec-1.png")]), options).items, [none]);
});

test("An image record of an unexpected shape costs neither the messages nor the notice of an image", async () => {
  const image = drawn(drawings + "/exec-1.png");
  const text = await shortened([
    says("Before"),
    { ...image, payload: [image.payload] },
    [image],
    { ...image, payload: { ...image.payload, item: [image.payload.item] } },
    drawn(drawings + "/exec-1.png", { inputImages: ["PRIVATE".repeat(30000)] }),
    says("After"),
  ]);
  assert.ok(!text.includes("PRIVATE"));
  assert.deepEqual(parseCodex(text, { ...options, drawings }).items, [
    { role: "agent", text: "Before" },
    { role: "image", path: null },
    { role: "agent", text: "After" },
  ]);
});

test("Words about an image record, and Codex's other extensions, aren't images", async () => {
  const text = await shortened([
    says('It said {"type":"Extension","kind":"image_gen.generation"}'),
    drawn(null, { kind: "web.search" }),
  ]);
  assert.deepEqual(parseCodex(text, { ...options, drawings }).items.map((i) => i.role), ["agent"]);
});
