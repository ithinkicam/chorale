import { test } from "node:test";
import assert from "node:assert/strict";
import { sent } from "../../native/composer/attachments.js";
import { parseConversation } from "../../shared/conversation/conversation.js";

const jsonl = (...entries) => entries.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n");
const user = (content, extra = {}) => ({ type: "user", message: { content }, ...extra });
const assistant = (content, extra = {}) => ({ type: "assistant", message: { content }, ...extra });
const text = (t) => ({ type: "text", text: t });
const tool = (id, name, input = {}) => ({ type: "tool_use", id, name, input });
const result = (id, content) => user([{ type: "tool_result", tool_use_id: id, content }]);

test("Your typed messages appear, and system text wrapped in angle brackets does not", () => {
  const { items } = parseConversation(
    jsonl(
      user("first question"),
      user("<system-reminder>hidden</system-reminder>"),
      user([text("second question")]),
      user([text("<command-name>/clear</command-name>")]),
    ),
  );
  assert.deepEqual(items, [
    { role: "you", text: "first question" },
    { role: "you", text: "second question" },
  ]);
});

test("The agent's replies are kept in order, and reply blocks in a row join into one", () => {
  const { items } = parseConversation(
    jsonl(
      user("question"),
      assistant([text("part one")]),
      assistant([text("part two"), text("part three")]),
      user("follow-up"),
      assistant([text("later answer")]),
    ),
  );
  assert.deepEqual(items, [
    { role: "you", text: "question" },
    { role: "agent", text: "part one\n\npart two\n\npart three" },
    { role: "you", text: "follow-up" },
    { role: "agent", text: "later answer" },
  ]);
});

test("Tool calls in a row fold into one run of steps", () => {
  const { items } = parseConversation(
    jsonl(
      user("do it"),
      assistant([text("starting"), tool("toolu_1", "Read", { file_path: "/a/STATE.md" })]),
      assistant([tool("toolu_2", "Bash", { command: "ls" })]),
      assistant([tool("toolu_3", "Grep", { pattern: "x" }), text("done")]),
    ),
  );
  assert.deepEqual(
    items.map((i) => i.role),
    ["you", "agent", "steps", "agent"],
  );
  assert.deepEqual(
    items[2].steps.map((s) => s.name),
    ["Read", "Bash", "Grep"],
  );
});

test("A tool call written twice counts once", () => {
  const { items } = parseConversation(
    jsonl(
      assistant([tool("toolu_1", "Read", { file_path: "/a/b.md" })]),
      assistant([tool("toolu_1", "Read", { file_path: "/a/b.md" }), tool("toolu_2", "Bash", { command: "ls" })]),
    ),
  );
  assert.deepEqual(
    items[0].steps.map((s) => s.id),
    ["toolu_1", "toolu_2"],
  );
});

test("Each step keeps its name, a short description and the first lines of its result", () => {
  const long = "x".repeat(500);
  const { items } = parseConversation(
    jsonl(
      assistant([
        tool("toolu_1", "Bash", { command: "npm test", description: "Run the tests" }),
        tool("toolu_2", "Read", { file_path: "/a/b/STATE.md" }),
        tool("toolu_3", "TodoWrite", {}),
        tool("toolu_4", "Grep", { pattern: "x" }),
      ]),
      result("toolu_1", "1\n2\n3\n4\n5\n6\n7"),
      result("toolu_2", [{ type: "text", text: "alpha" }, { type: "text", text: "beta" }]),
      result("toolu_4", long),
    ),
  );
  assert.deepEqual(items[0].steps, [
    { id: "toolu_1", name: "Bash", description: "Run the tests", result: "1\n2\n3\n4\n5" },
    { id: "toolu_2", name: "Read", description: "Read STATE.md", result: "alpha\nbeta" },
    { id: "toolu_3", name: "TodoWrite", description: "TodoWrite", result: "" },
    { id: "toolu_4", name: "Grep", description: "Grep", result: "x".repeat(400) },
  ]);
});

test("Thinking, sub-agent and meta entries are left out", () => {
  const { items } = parseConversation(
    jsonl(
      user("question"),
      assistant([{ type: "thinking", thinking: "secret musings" }, text("answer")]),
      assistant([text("from a sub-agent"), tool("toolu_s", "Bash", {})], { isSidechain: true }),
      user("sub-agent prompt", { isSidechain: true }),
      user("meta caveat text", { isMeta: true }),
      { type: "attachment", message: { content: "ignored" } },
      { type: "system", content: "ignored" },
    ),
  );
  assert.deepEqual(items, [
    { role: "you", text: "question" },
    { role: "agent", text: "answer" },
  ]);
});

test("A reply cut off by an interruption is marked as interrupted", () => {
  const { items } = parseConversation(
    jsonl(
      user("question"),
      assistant([text("half an ans")]),
      user([text("[Request interrupted by user]")]),
      user("carry on"),
      assistant([text("full answer")]),
    ),
  );
  assert.deepEqual(items, [
    { role: "you", text: "question" },
    { role: "agent", text: "half an ans", interrupted: true },
    { role: "you", text: "carry on" },
    { role: "agent", text: "full answer" },
  ]);
});

test("When only the end of the transcript was read, the conversation says earlier messages are not shown", () => {
  const log = jsonl(user("late question"));
  assert.equal(parseConversation(log, { truncated: true }).truncated, true);
  assert.equal(parseConversation(log, { truncated: false }).truncated, false);
  assert.equal(parseConversation(log).truncated, false);
});

test("Lines that are not valid JSON are skipped", () => {
  const { items } = parseConversation(
    jsonl(user("before"), '{"type":"user","message":{"cont', "not json at all", "", assistant([text("after")])),
  );
  assert.deepEqual(items, [
    { role: "you", text: "before" },
    { role: "agent", text: "after" },
  ]);
});

test("Claude context summaries are not attributed to the director", () => {
  const { items } = parseConversation(jsonl(
    user("automatic summary", { isCompactSummary: true }),
    user("my summary"),
  ));
  assert.deepEqual(items, [{ role: "you", text: "my summary" }]);
});

test("A message sent to Claude Code while it works appears in its place", () => {
  const queued = (prompt, kind = "human", extra = {}) => ({
    type: "attachment",
    attachment: { type: "queued_command", commandMode: "prompt", prompt, origin: { kind }, ...extra },
  });
  const jsonl = [
    { type: "assistant", message: { content: [{ type: "text", text: "Starting" }] } },
    queued("Use the blue one"),
    queued([{ type: "image", source: {} }, { type: "text", text: "Like this" }]),
    queued("<task-notification>finished</task-notification>", "task-notification"),
    queued("A helper's report", "peer", { isMeta: true }),
    queued("<hc>A Herdr note</hc>"),
    { type: "assistant", message: { content: [{ type: "text", text: "Blue it is" }] } },
  ].map((entry) => JSON.stringify(entry)).join("\n");
  assert.deepEqual(parseConversation(jsonl).items, [
    { role: "agent", text: "Starting" },
    { role: "you", text: "Use the blue one" },
    { role: "you", text: "Like this" },
    { role: "agent", text: "Blue it is" },
  ]);
});

test("Pasted text and messages that follow a system reminder still appear as yours", () => {
  const typed = (content, origin = { kind: "human" }) => JSON.stringify({ type: "user", origin, message: { content } });
  const jsonl = [
    typed('<pasted_content id="7">\nA pasted <b>note</b>\n</pasted_content id="7">'),
    typed("<system-reminder>\nhidden\n</system-reminder>\nWhat next?"),
    typed("<system-reminder>only this</system-reminder>"),
    typed("<hc>A Herdr note</hc>"),
    typed("<bash-input>ls</bash-input>", null),
  ].join("\n");
  assert.deepEqual(parseConversation(jsonl).items, [
    { role: "you", text: "A pasted <b>note</b>" },
    { role: "you", text: "What next?" },
  ]);
});

test("Pictures Cami sent are put back in the message they came with", () => {
  const folder = "/var/folders/fr/x/T/chorale-images/";
  const one = folder + "59f26b31-853b-42a8-a70b-166265a041fb.png";
  const two = folder + "6dcb6eeb-b92e-46f6-8ce0-5c5cb41e8797.png";
  const row = (uuid, text, extra = {}) =>
    JSON.stringify({ type: "user", uuid, origin: { kind: "human" }, message: { content: [].concat(text).map((text) => ({ type: "text", text })) }, ...extra });
  const paths = (parentUuid, ...all) =>
    row("m", all.map((path) => `[Image: source: ${path}]`), { isMeta: true, parentUuid });
  const read = (...rows) => parseConversation(rows.join("\n")).items.map((item) => item.text);
  const said = "[Image #7] [Image #8] Look\nPlease view the attached local images:";
  const [text] = read(row("a", said), paths("a", one, two));
  assert.deepEqual(sent(text), { text: "Look", images: [one, two] });
  assert.deepEqual(sent(read(row("a", "[Image #1] Please view the attached local image:"), paths("a", one))[0]), { text: "", images: [one] });
  // Not hers, not the message before it, or not paths at all.
  assert.deepEqual(read(row("a", said), paths("b", one, two)), [said]);
  assert.deepEqual(read(row("a", "Look [Image #1]"), paths("a", one)), ["Look [Image #1]"]);
  assert.deepEqual(read(row("a", said), row("m", "a note", { isMeta: true, parentUuid: "a" })), [said]);
});
