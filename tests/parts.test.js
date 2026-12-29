import { test } from "node:test";
import assert from "node:assert/strict";
import { parseClaudeTranscript, claudeProjectDir } from "../mods/chorale-test/transcript.js";
import { SPRITES, SIZE, spriteFor, pixels } from "../shared/sprite.js";

const line = (o) => JSON.stringify(o);

test("project folder name matches Claude Code's", () => {
  assert.equal(claudeProjectDir("/Users/example"), "-Users-example");
  assert.equal(claudeProjectDir("/Volumes/Drive X/Dev/chorale"), "-Volumes-Drive-X-Dev-chorale");
});

test("keeps the conversation and folds tool steps", () => {
  const jsonl = [
    line({ type: "user", message: { content: "Read STATE.md" } }),
    line({ type: "user", isMeta: true, message: { content: [{ type: "text", text: "skill text" }] } }),
    line({ type: "user", message: { content: [{ type: "text", text: "<system-reminder>x</system-reminder>" }] } }),
    line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "hm" }] } }),
    line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { description: "List files" } }] } }),
    line({ type: "user", message: { content: [{ type: "tool_result", content: "a b" }] } }),
    line({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/x/STATE.md" } }] } }),
    line({ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } }),
    line({ type: "assistant", message: { content: [{ type: "text", text: "Next?" }] } }),
    line({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text: "subagent" }] } }),
    "not json",
  ].join("\n");

  assert.deepEqual(parseClaudeTranscript(jsonl), [
    { role: "you", text: "Read STATE.md" },
    { role: "steps", steps: ["List files", "Read STATE.md"] },
    { role: "agent", text: "Done.\n\nNext?" },
  ]);
});

test("a tool call written twice is counted once", () => {
  const call = line({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { description: "List files" } }] } });
  assert.deepEqual(parseClaudeTranscript([call, call].join("\n")), [{ role: "steps", steps: ["List files"] }]);
});

test("every sprite is 16 by 16 and uses only colours it defines", () => {
  for (const app of [...Object.keys(SPRITES), "something-else"]) {
    const sprite = spriteFor(app);
    assert.equal(sprite.rows.length, SIZE, app);
    for (const row of sprite.rows) assert.equal(row.length, SIZE, `${app}: ${row}`);
    const known = new Set([".", "w", "r", ...Object.keys(sprite.colours)]);
    for (const row of sprite.rows) for (const ch of row) assert.ok(known.has(ch), `${app} uses undefined ${ch}`);
  }
});

test("the robe takes the day's colour", () => {
  const grid = pixels(spriteFor("claude-code"), "#4f6fa8");
  assert.equal(grid[8][2], "#4f6fa8");
  assert.equal(grid[1][2], "#d97757");
  assert.equal(grid[0][0], null);
});
