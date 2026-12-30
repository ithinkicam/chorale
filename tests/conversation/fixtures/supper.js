// One invented conversation, as each harness would write it. PRIVATE marks what
// must never reach an event: tool input and output, thinking and image data.
const at = (second) => "2026-01-05T18:00:" + String(second).padStart(2, "0") + ".000Z";
const ask = "Plan the choir supper";
const note = '<hc from="t7 review">The pantry list is ready.</hc>';
const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "PRIVATE-pixels" } };

const line = (uuid, second, type, content, extra = {}) => ({
  type, uuid, timestamp: at(second), message: { ...(type === "assistant" ? { id: "msg-" + uuid } : {}), content }, ...extra,
});
const typed = { origin: { kind: "human" } };
const returned = (id, content, extra = {}) => [{ type: "tool_result", tool_use_id: id, content, ...extra }];
const claude = [
  line("c1", 0, "user", ask, typed),
  line("c2", 1, "assistant", [{ type: "thinking", thinking: "PRIVATE-thought", signature: "PRIVATE-signature" }]),
  line("c3", 2, "assistant", [{ type: "text", text: "I'll check the pantry." }]),
  line("c4", 3, "assistant", [{ type: "tool_use", id: "one", name: "Bash", input: { command: "PRIVATE-command" } }]),
  line("c5", 4, "assistant", [{ type: "tool_use", id: "two", name: "Read", input: { file_path: "/PRIVATE-folder/menu.png" } }]),
  line("c6", 5, "user", returned("one", "PRIVATE-output", { is_error: true }), { toolUseResult: "PRIVATE-output" }),
  line("c7", 6, "user", returned("two", [picture]), { toolUseResult: { file: "PRIVATE-output" } }),
  line("c8", 7, "user", note, typed),
  line("c9", 8, "assistant", [{ type: "text", text: "Soup and bread, then." }]),
];

const event = (second, payload) => ({ timestamp: at(second), type: "event_msg", payload });
const item = (second, it) => event(second, { type: "item_completed", thread_id: "th", turn_id: "turn-1", item: it });
const response = (second, payload) => ({
  timestamp: at(second), type: "response_item",
  payload: { ...payload, internal_chat_message_metadata_passthrough: { turn_id: "turn-1" } },
});
const said = (id, second, text) => item(second, { type: "AgentMessage", id, content: [{ type: "Text", text }] });
const wrote = (id, second, text) => item(second, { type: "UserMessage", id, content: [{ type: "text", text }] });
const codex = [
  { timestamp: at(0), type: "session_meta", payload: { id: "th", instructions: "PRIVATE-instructions" } },
  wrote("x1", 0, ask),
  response(1, { type: "reasoning", id: "x2", summary: [{ type: "summary_text", text: "PRIVATE-thought" }], encrypted_content: "PRIVATE-blob" }),
  said("x3", 2, "I'll check the pantry."),
  response(3, { type: "function_call", id: "x4", call_id: "one", name: "pantry", arguments: '{"q":"PRIVATE-command"}' }),
  response(4, { type: "custom_tool_call", id: "x5", call_id: "two", name: "exec", input: "PRIVATE-command" }),
  item(5, { type: "McpToolCall", id: "one", status: "failed", arguments: "PRIVATE-command", result: "PRIVATE-output" }),
  response(5, { type: "function_call_output", id: "x6", call_id: "one", output: "PRIVATE-output" }),
  response(6, { type: "custom_tool_call_output", id: "x7", call_id: "two", output: [{ type: "input_image", image_url: "PRIVATE-pixels" }] }),
  wrote("x8", 7, note),
  said("x9", 8, "Soup and bread, then."),
];

const step = (step_index, second, type, extra) => ({ step_index, created_at: at(second), type, status: "DONE", source: "MODEL", ...extra });
const request = (text) => `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nPRIVATE-metadata\n</ADDITIONAL_METADATA>`;
const antigravity = [
  step(0, 0, "USER_INPUT", { content: request(ask) }),
  step(1, 1, "SYSTEM_MESSAGE", { content: "PRIVATE-instructions" }),
  step(2, 1, "PLANNER_RESPONSE", { thinking: "PRIVATE-thought" }),
  step(3, 2, "PLANNER_RESPONSE", { content: "I'll check the pantry." }),
  step(4, 3, "PLANNER_RESPONSE", { tool_calls: [
    { name: "run_command", args: { CommandLine: "PRIVATE-command", toolSummary: "PRIVATE-command" } },
    { name: "read_file", args: { Path: "/PRIVATE-folder/menu.png" } },
  ] }),
  step(5, 5, "GENERIC", { status: "ERROR", content: "PRIVATE-output", error: "PRIVATE-output" }),
  step(6, 6, "GENERIC", { content: "PRIVATE-output", media: [{ mime_type: "image/png", uri: "PRIVATE-pixels" }] }),
  step(7, 7, "USER_INPUT", { content: request(note) }),
  step(8, 8, "PLANNER_RESPONSE", { content: "Soup and bread, then." }),
];

const when = (second) => Date.parse(at(second));
const says = (id, second, parts) => ({ id, type: "assistant", at: when(second), parts });
const opencode = [
  { id: "o1", type: "user", at: when(0), text: ask },
  says("o2", 1, [{ type: "reasoning", text: "PRIVATE-thought" }]),
  says("o3", 2, [{ type: "text", text: "I'll check the pantry." }]),
  says("o4", 3, [
    { type: "tool", name: "grep", done: when(5), state: { status: "error", input: { pattern: "PRIVATE-command" } } },
    { type: "tool", name: "read", done: when(6), state: { status: "completed", input: { path: "/PRIVATE-folder/menu.md" } } },
  ]),
  { id: "o5", type: "user", at: when(7), text: note },
  says("o6", 8, [{ type: "text", text: "Soup and bread, then." }]),
];

export const supper = { "claude-code": claude, codex, antigravity, opencode };
export const toLines = (records) => records.map((r) => JSON.stringify(r) + "\n").join("");
