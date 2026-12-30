import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { agentSource } from "../../../../scripts/phone-source.js";
import { conversationEvents } from "../../../../shared/conversation/events.js";
import { supper, toLines } from "../../../conversation/fixtures/supper.js";
import { temporary } from "../../../tidy/temporary.js";

const exec = promisify(execFile);
const run = async (file, args) => ({ code: 0, ...(await exec(file, args, { maxBuffer: 9000000 })) });
const folder = temporary("chorale-since");
let made = 0;
function source(app, records) {
  const path = join(folder, ++made + ".jsonl");
  writeFileSync(path, toLines(records));
  return agentSource({ address: "t1", app, how: app === "claude-code" ? "claude" : undefined, created: 1, pid: 2, session: "made-up", path, run });
}
const events = (harness, records) => conversationEvents({ harness, session: "made-up" }).push(toLines(records));
const lastWords = (harness) => Math.max(...events(harness, supper[harness]).filter((e) => e.kind === "message" && e.by === "you").map((e) => e.at));
const claude = (uuid, at, type, text) => ({ type, uuid, timestamp: new Date(at).toISOString(), message: { content: [{ type: "text", text }] } });

test("Each program's transcript says whether Cami spoke in a turn", async () => {
  // OpenCode keeps no transcript file. opencode.test.js asks it the same.
  for (const app of Object.keys(supper).filter((app) => app !== "opencode")) {
    const spoke = lastWords(app), one = source(app, supper[app]);
    assert.ok(Number.isFinite(spoke), app);
    assert.deepEqual(await one.since(spoke), { asked: true, cut: false }, app);
    assert.deepEqual(await one.since(spoke + 1), { asked: false, cut: false }, app);
  }
});

test("Another singer's message isn't Cami's", async () => {
  const later = lastWords("claude-code") + 60000;
  const note = claude("n1", later, "user", '<hc from="t7 review">Look at the pantry list, please.</hc>');
  assert.deepEqual(await source("claude-code", [...supper["claude-code"], note]).since(later - 1), { asked: false, cut: false });
});

test("A stop counts only after Cami's last words", async () => {
  const later = lastWords("claude-code") + 60000;
  const stop = claude("i1", later + 1000, "user", "[Request interrupted by user]");
  const asked = (id, at) => claude(id, at, "user", "What about the soup?");
  const base = [...supper["claude-code"], asked("q1", later), claude("r1", later + 500, "assistant", "The so")];
  assert.deepEqual(await source("claude-code", [...base, stop]).since(later), { asked: true, cut: true });
  assert.deepEqual(await source("claude-code", [...base, stop, asked("q2", later + 2000)]).since(later), { asked: true, cut: false });
  const at = lastWords("codex");
  const aborted = { timestamp: new Date(at + 5000).toISOString(), type: "event_msg", payload: { type: "turn_aborted", turn_id: "turn-9", reason: "interrupted" } };
  assert.deepEqual(await source("codex", [...supper.codex, aborted]).since(at), { asked: true, cut: true });
});
