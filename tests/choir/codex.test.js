import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parseCodex } from "../../shared/choir/codex.js";
import { temporary } from "../tidy/temporary.js";

test("parses messages and groups tool names without exposing private fields", () => {
  const entries = [
    {
      type: "event_msg",
      payload: {
        type: "user_message",
        message: "Hello",
        secret: "private metadata",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "search",
        arguments: "private arguments",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        name: "patch",
        input: "private input",
      },
    },
    {
      type: "response_item",
      payload: { type: "function_call_output", output: "private result" },
    },
    {
      type: "response_item",
      payload: { type: "reasoning", summary: "private thought" },
    },
    { type: "event_msg", payload: { type: "agent_message", message: "Done" } },
    {
      type: "response_item",
      payload: { type: "message", content: "private prompt" },
    },
  ];
  const result = parseCodex(entries.map(JSON.stringify).join("\n"), {
    truncated: true,
  });
  assert.deepEqual(result, {
    items: [
      { role: "you", text: "Hello" },
      {
        role: "steps",
        steps: [
          { name: "search", description: "search" },
          { name: "patch", description: "patch" },
        ],
      },
      { role: "agent", text: "Done" },
    ],
    truncated: true,
  });
  assert.ok(!JSON.stringify(result).includes("private"));
});
test("ignores malformed lines and non-string messages", () => {
  assert.deepEqual(
    parseCodex(
      'bad\nnull\n{"type":"event_msg","payload":{"type":"user_message","message":{}}}',
    ),
    { items: [], truncated: false },
  );
});

test("Completed Codex events show public text and never internal fields", () => {
  const text = [
    { type: "UserMessage", content: [{ type: "text", text: "Question" }] },
    { type: "Reasoning", content: [{ type: "Text", text: "private" }] },
    {
      type: "AgentMessage",
      phase: "final_answer",
      content: [{ type: "Text", text: "Reply" }],
    },
  ]
    .map((item) =>
      JSON.stringify({
        type: "event_msg",
        payload: { type: "item_completed", item },
      }),
    )
    .join("\n");
  assert.deepEqual(parseCodex(text).items, [
    { role: "you", text: "Question" },
    { role: "agent", text: "Reply" },
  ]);
});

test("browser completion markers stay out of replies without hiding user text", () => {
  const message = '::browser-complete{title="Checked the page"}';
  const rows = ["agent_message", "user_message"].map((type) =>
    JSON.stringify({ type: "event_msg", payload: { type, message } }),
  );
  assert.deepEqual(parseCodex(rows.join("\n")).items, [
    { role: "you", text: message },
  ]);
});

test("categorizes commands and correlates returns without exposing payloads", () => {
  const records = [
    {
      type: "response_item",
      payload: {
        type: "function_call",
        name: "exec",
        call_id: "a",
        arguments: JSON.stringify({ cmd: "node --test private-secret" }),
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "a",
        output: "private-secret",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        name: "mystery",
        call_id: "b",
        input: "private-secret",
      },
    },
  ];
  const result = parseCodex(records.map(JSON.stringify).join("\n"));
  assert.deepEqual(result.items[0].steps, [
    { name: "exec", description: "Running tests", status: "Returned" },
    { name: "mystery", description: "Using a tool" },
  ]);
  assert.ok(!JSON.stringify(result).includes("private-secret"));
});

test("Wrapper calls report a safe action and elapsed time without the command", () => {
  const lines = [
    {
      timestamp: "2026-01-01T00:00:01Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        name: "exec",
        call_id: "x",
        input:
          'await tools.exec_command({cmd:"herdr-app shot /private/tmp/secret.png"})',
      },
    },
    {
      timestamp: "2026-01-01T00:00:03Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call_output",
        call_id: "x",
        output: "secret",
      },
    },
  ];
  const step = parseCodex(lines.map(JSON.stringify).join("\n")).items[0]
    .steps[0];
  assert.deepEqual(step, {
    name: "exec",
    description: "Capturing the Herdr window",
    status: "Returned",
    duration: 2000,
  });
});

test("The native Codex tail keeps the receipt and omits its output", async () => {
  const { codexTail } = await import("../../shared/choir/codex.js");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const path = join(
    temporary("chorale-tail"),
    "fixture.jsonl",
  );
  writeFileSync(
    path,
    [
      {
        type: "custom_tool_call",
        name: "exec",
        call_id: "x",
        input: "npm test",
      },
      {
        type: "custom_tool_call_output",
        call_id: "x",
        output: "private result",
      },
    ]
      .map((payload) => JSON.stringify({ type: "response_item", payload }))
      .join("\n"),
  );
  const result = await codexTail(path, (cmd, args) => {
    const out = spawnSync(cmd, args, { encoding: "utf8" });
    return { code: out.status, stdout: out.stdout };
  });
  assert.ok(!result.text.includes("private result"));
  assert.equal(parseCodex(result.text).items[0].steps[0].status, "Returned");
});
