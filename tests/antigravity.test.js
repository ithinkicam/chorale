import { test } from "node:test";
import assert from "node:assert/strict";
import { findAgyTranscript, parseAgyConversation } from "../shared/antigravity.js";
import { canChat } from "../shared/view-toggle.js";

const HOME = "/Users/someone";
const ID = "11111111-2222-3333-4444-555555555555";
const hc = async () => ({ stdout: JSON.stringify({ foreground: { pid: 4242, name: "agy" } }) });
const lsof = (lines) => async (cmd, args) => {
  assert.match(cmd, /lsof$/);
  assert.deepEqual(args, ["-p", "4242", "-Fn"]);
  return { stdout: lines.join("\n") };
};

const line = (o) => JSON.stringify({ source: "MODEL", status: "DONE", created_at: "2026-12-10T13:31:46Z", ...o });
const result = (step_index, text, extra = {}) =>
  line({ step_index, type: "GENERIC", content: `Created At: 2026-12-10T08:31:50-05:00\nCompleted At: 2026-12-10T08:31:51-05:00\n${text}`, ...extra });
const system = (step_index) => line({ step_index, source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content: "The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n<SYSTEM_MESSAGE>\nrules\n</SYSTEM_MESSAGE>" });
const you = (step_index, text) => line({ step_index, source: "USER_EXPLICIT", type: "USER_INPUT", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>` });
const reply = (step_index, content, tool_calls) => line({ step_index, type: "PLANNER_RESPONSE", content, ...(tool_calls ? { tool_calls } : {}) });

test("An Antigravity agent's conversation is found from the conversation lock its process holds open", async () => {
  const exec = lsof(["p4242", "fcwd", `n${HOME}`, "f12", `n${HOME}/.gemini/antigravity-cli/settings.json`, "f29", `n${HOME}/.gemini/antigravity-cli/presence/${ID}.lock`]);
  const found = await findAgyTranscript({ address: "t3", home: HOME, hc, exec });
  assert.equal(found.path, `${HOME}/.gemini/antigravity-cli/brain/${ID}/.system_generated/logs/transcript_full.jsonl`);
  assert.equal(found.note, undefined);
});

test("With no conversation lock open, the view says there is no conversation to show", async () => {
  const found = await findAgyTranscript({ address: "t3", home: HOME, hc, exec: lsof(["p4242", "fcwd", `n${HOME}`]) });
  assert.equal(found.path, undefined);
  assert.match(found.note, /no conversation/i);
  const noPid = await findAgyTranscript({ address: "t3", home: HOME, hc: async () => ({ stdout: "{}" }), exec: lsof([]) });
  assert.match(noPid.note, /no conversation/i);
});

test("Your Antigravity messages appear, taken from inside the user request tags", () => {
  const { items } = parseAgyConversation([you(0, "turn the wiki into a git repo"), "not json", you(5, "yes and yes")].join("\n"));
  assert.deepEqual(items.map((i) => [i.role, i.text]), [["you", "turn the wiki into a git repo"], ["you", "yes and yes"]]);
});

test("Antigravity's replies appear, and system messages are left out", () => {
  const { items } = parseAgyConversation([you(0, "hello"), system(1), reply(2, "Hi. Here is the plan."), system(3), reply(4, "")].join("\n"));
  assert.deepEqual(items.map((i) => [i.role, i.text]), [["you", "hello"], ["agent", "Hi. Here is the plan."]]);
});

test("Antigravity's tool calls fold into a run of steps with readable descriptions", () => {
  const calls = [
    { name: "run_command", args: { CommandLine: "ls -la ~/vault", toolSummary: "List the vault" } },
    { name: "run_command", args: { CommandLine: "git status" } },
    { name: "read_file", args: { Path: "/a/b/README.md" } },
    { name: "edit_file", args: { Path: "/a/settings.json" } },
    { name: "call_mcp_tool", args: { ServerName: "household", ToolName: "list_memory_bank_files" } },
    { name: "search_web", args: { query: "choir rehearsal times" } },
    { name: "update_steps", args: {} },
  ];
  const { items } = parseAgyConversation([you(0, "go"), reply(1, "", calls.slice(0, 3)), reply(5, "", calls.slice(3))].join("\n"));
  assert.equal(items.length, 2);
  assert.equal(items[1].role, "steps");
  assert.deepEqual(items[1].steps.map((s) => s.description), [
    "Running a command", "Running a command", "Read README.md", "Edit settings.json",
    "household: list_memory_bank_files", "Searching the web", "update_steps",
  ]);
  assert.deepEqual(items[1].steps.map((s) => s.name).slice(0, 4), ["Bash", "Bash", "Read", "Edit"]);
});

test("Each Antigravity tool call gets the next result after it, without the timing header lines", () => {
  const calls = [{ name: "read_file", args: { Path: "/x/one.md" } }, { name: "read_file", args: { Path: "/x/two.md" } }];
  const { items } = parseAgyConversation([
    you(0, "read both"), reply(1, "Reading.", calls), result(2, "first file"), system(3), result(4, "boom", { status: "ERROR" }), reply(5, "Done."),
  ].join("\n"));
  const steps = items.find((i) => i.role === "steps").steps;
  assert.deepEqual(steps.map((s) => s.result), ["first file", "boom"]);
  assert.equal(items.at(-1).text, "Done.");
});

test("An Antigravity tool call with no result before the next message is marked not run", () => {
  const calls = [{ name: "run_command", args: { CommandLine: "rm -rf /tmp/x" } }];
  const { items } = parseAgyConversation([you(0, "clean up"), reply(1, "", calls), you(2, "no, stop")].join("\n"));
  assert.equal(items[1].steps[0].result, "Not run");
  const waiting = parseAgyConversation([you(0, "clean up"), reply(1, "", calls)].join("\n"));
  assert.equal(waiting.items[1].steps[0].result, "");
});

test("Antigravity agents get the Chat / Terminal toggle", () => {
  assert.equal(canChat("antigravity"), true);
  assert.equal(canChat("claude-code"), true);
  assert.equal(canChat("codex"), false);
});

test("Only what you typed counts as yours in an Antigravity conversation", () => {
  const typed = (step_index, content, extra) => line({ step_index, source: "USER_EXPLICIT", type: "USER_INPUT", content, ...extra });
  const { items } = parseAgyConversation([
    typed(0, "No tags\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>"),
    typed(1, "<USER_REQUEST>\nhouse rules\n</USER_REQUEST>", { source: "SYSTEM_SDK" }),
    you(2, "Tagged"),
  ].join("\n"));
  assert.deepEqual(items.map((i) => [i.role, i.text]), [["you", "No tags"], ["you", "Tagged"]]);
});

test("An Antigravity step recorded twice shows once, as it ended", () => {
  const calls = [{ name: "run_command", args: {} }, { name: "run_command", args: {} }];
  const { items } = parseAgyConversation([
    you(0, "go"), reply(1, "Hel", calls), reply(1, "Hello", calls),
    result(2, "half", { status: "RUNNING" }), result(2, "whole"), result(3, "second"),
  ].join("\n"));
  assert.deepEqual(items.map((i) => i.text ?? i.steps.map((s) => s.result)), ["go", "Hello", ["whole", "second"]]);
});
