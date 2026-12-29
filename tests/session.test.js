import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { claudeKinds, findClaudeTranscript, readTail } from "../shared/session.js";

const HOME = "/home/cami";

function fakes({ pid = 4242, files = {} } = {}) {
  const calls = [];
  const hc = async (args) => {
    calls.push(args);
    return { code: 0, stdout: JSON.stringify({ id: "t1", foreground: { pid } }), stderr: "" };
  };
  const readTextFile = async (path) => {
    if (!(path in files)) throw new Error(`ENOENT ${path}`);
    return files[path];
  };
  return { hc, readTextFile, calls, files };
}

test("An agent's transcript is found from its foreground process's Claude session file", async () => {
  const f = fakes({
    files: { [`${HOME}/.claude/sessions/4242.json`]: JSON.stringify({ sessionId: "abc-123", cwd: "/Users/cami/Dev/my.project" }) },
  });
  const found = await findClaudeTranscript({ address: "t1", home: HOME, hc: f.hc, readTextFile: f.readTextFile });
  assert.deepEqual(f.calls, [["get", "t1", "--json"]]);
  assert.deepEqual(found, {
    path: `${HOME}/.claude/projects/-Users-cami-Dev-my-project/abc-123.jsonl`,
    sessionId: "abc-123",
  });
});

test("When the session file names a new session, the view follows the new transcript", async () => {
  const sessionFile = `${HOME}/.claude/sessions/4242.json`;
  const f = fakes({ files: { [sessionFile]: JSON.stringify({ sessionId: "old-id", cwd: "/work" }) } });
  const args = { address: "t1", home: HOME, hc: f.hc, readTextFile: f.readTextFile };
  assert.equal((await findClaudeTranscript(args)).path, `${HOME}/.claude/projects/-work/old-id.jsonl`);
  f.files[sessionFile] = JSON.stringify({ sessionId: "new-id", cwd: "/work" });
  const next = await findClaudeTranscript(args);
  assert.equal(next.sessionId, "new-id");
  assert.equal(next.path, `${HOME}/.claude/projects/-work/new-id.jsonl`);
});

test("An agent with no Claude session file says why its conversation can't be shown", async () => {
  const f = fakes({ files: {} });
  const found = await findClaudeTranscript({ address: "t1", home: HOME, hc: f.hc, readTextFile: f.readTextFile });
  assert.equal(found.path, undefined);
  assert.equal(
    found.note,
    "This terminal isn't running Claude Code, so there is no conversation to show. Use the terminal instead.",
  );
});

const line = (text) => JSON.stringify({ type: "user", text }) + "\n";
async function tailOf(content, bytes, only = claudeKinds) {
  const folder = await mkdtemp(join(tmpdir(), "chorale-tail-"));
  const path = join(folder, "it's a file.jsonl");
  await writeFile(path, content);
  try {
    return await readTail({ path, bytes, only, exec: async (...args) => ({ code: 0, ...(await promisify(execFile)(...args, { timeout: 6000, maxBuffer: 2e6 })) }) });
  } finally {
    await rm(folder, { recursive: true });
  }
}

test("readTail reads a whole small file", async () => {
  const all = line("one") + line("två 🎄");
  assert.deepEqual(await tailOf(all, 1000), { text: all, truncated: false });
});

test("readTail keeps the last whole lines of a long file and says it was cut", async () => {
  const all = [1, 2, 3, 4, 5, 6].map((n) => line("line " + n));
  assert.deepEqual(await tailOf(all.join(""), all[0].length * 4), { text: all.slice(2).join(""), truncated: true });
});

test("A picture's pixels don't push out the words before it, and one huge line is left out alone", async () => {
  const picture = (data) => JSON.stringify({ type: "user", source: { type: "base64", data } }) + "\n";
  const huge = line("x ".repeat(3000));
  assert.deepEqual(await tailOf(line("before") + picture("iVBORw0K/+".repeat(5000)) + line("after"), 4000), {
    text: line("before") + picture("") + line("after"),
    truncated: false,
  });
  assert.deepEqual(await tailOf(line("before") + huge + line("after"), 4000), {
    text: line("before") + line("after"),
    truncated: true,
  });
});

test("Long tool results keep their start as sound JSON, and the program's own records are left out", async () => {
  const result = (text) =>
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: text }] } });
  for (const unit of ["x", "é", "🎄", '"', "\\", "\n", "\u0001", "a\\"]) {
    for (let shift = 0; shift < 7; shift++) {
      const text = "y".repeat(shift) + unit.repeat(5000);
      const rows = [JSON.stringify({ type: "system", note: "z".repeat(9000) }), line("before").trim(), result(text)];
      const tail = await tailOf(rows.join("\n") + "\n", 20000);
      const [before, cut, ...rest] = tail.text.trim().split("\n").map(JSON.parse);
      assert.deepEqual([before.text, rest.length, tail.truncated], ["before", 0, false]);
      const kept = cut.message.content[0].content;
      assert.ok(text.startsWith(kept) && kept.length > 150, unit + kept.length);
    }
  }
});

test("A tool result with a great many line breaks and quotes is trimmed quickly", async () => {
  const content = '  "name": "value",\n'.repeat(100000);
  const row = JSON.stringify({ type: "user", toolUseResult: content, message: { content: [{ type: "tool_result", content }] } });
  const { text, truncated } = await tailOf(line("before") + row + "\n" + line("after"), 20000);
  const [before, cut, after] = text.trim().split("\n").map(JSON.parse);
  assert.deepEqual([before.text, after.text, truncated], ["before", "after", false]);
  assert.ok(content.startsWith(cut.message.content[0].content));
});

test("Another program's conversation is read with every kind of record it has", async () => {
  const rows = ["USER_INPUT", "PLANNER_RESPONSE", "GENERIC"].map((type) => JSON.stringify({ type, content: "words" }) + "\n").join("");
  assert.equal((await tailOf(rows, 4000, null)).text, rows);
});

test("a missing session file read as null, as herdr's readTextFile does, gives the note", async () => {
  const hc = async () => ({ code: 0, stdout: JSON.stringify({ foreground: { pid: 4242 } }), stderr: "" });
  const found = await findClaudeTranscript({ address: "t1", home: HOME, hc, readTextFile: async () => null });
  assert.ok(found.note);
});

test("a terminal with nothing in the foreground gives a note instead of failing", async () => {
  const hc = async () => ({ code: 0, stdout: JSON.stringify({ foreground: null }), stderr: "" });
  const found = await findClaudeTranscript({ address: "t1", home: HOME, hc, readTextFile: async () => null });
  assert.ok(found.note);
});
