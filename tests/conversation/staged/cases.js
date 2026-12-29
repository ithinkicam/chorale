import { supper, toLines } from "../fixtures/supper.js";

const at = (second) => "2026-01-05T18:01:" + String(second).padStart(2, "0") + ".000Z";
const limit = "Usage limit reached. Resets at 11pm (America/New_York)";

const claude = (uuid, second, type, content, extra = {}) => ({
  type, uuid, timestamp: at(second), message: { content }, ...extra,
});
const text = (words) => [{ type: "text", text: words }];
const codex = (second, payload) => ({ timestamp: at(second), type: "event_msg", payload });

const claudeCut = [
  claude("i1", 0, "assistant", text("First, the so")),
  claude("i2", 1, "user", text("[Request interrupted by user]")),
];
const codexCut = [
  codex(0, { type: "agent_message", message: "First, the so" }),
  codex(1, { type: "turn_aborted", turn_id: "turn-2", reason: "interrupted" }),
];

/**
 * `failed` and `interrupted` count events. `marked` counts the replies the chat
 * marks as cut off, which it never does for Codex.
 * `zone` stands in for the Mac's own, since Herdr's runtime has no Intl.
 * Antigravity has no known record of an interruption, so it has no such case.
 */
export const zone = "America/New_York";
export const cases = [
  ...Object.entries(supper).map(([harness, records]) => ({
    name: harness + ", messages and a failed tool", harness, failed: 1, interrupted: 0, marked: 0, text: toLines(records),
  })),
  { name: "claude-code, interrupted", harness: "claude-code", failed: 1, interrupted: 1, marked: 1, text: toLines([...supper["claude-code"], ...claudeCut]) },
  { name: "codex, interrupted", harness: "codex", failed: 1, interrupted: 1, marked: 0, text: toLines([...supper.codex, ...codexCut]) },
  {
    name: "claude-code, out of usage", harness: "claude-code", failed: 0, interrupted: 0, marked: 0,
    text: toLines([claude("s1", 0, "assistant", text(limit), { isApiErrorMessage: true, error: "rate_limit" })]),
  },
];
