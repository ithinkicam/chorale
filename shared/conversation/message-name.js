// Only IDs made to be unique. Codex has also written counters such as "item-3".
const unique = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/;
const records = {
  "claude-code": new RegExp(`^${unique.source}$`, "i"),
  codex: new RegExp(`^(?:(?:msg|call)_[\\da-z]{24,}|${unique.source})$`, "i"),
  // A step number can come round again after a rewind, but not at the same time.
  antigravity: /^step-\d+$/,
  opencode: /^msg_[\da-zA-Z]{20,}$/,
};

/**
 * A name for one message from `conversationEvents`, or null when it can't be
 * certain. It is the same after a reload, a restart or a resume, and however
 * much of the transcript is read. docs/architecture/conversation-events.md says
 * what it relies on.
 */
export function messageName({ id, kind, at, source, unsure }) {
  if (kind !== "message" && kind !== "note") return null;
  const { harness, session, record } = source;
  if (!at || !Object.hasOwn(records, harness) || !records[harness].test(record ?? "")) return null;
  if (unsure.includes("position") || unsure.includes("conflicting")) return null;
  const part = id.slice(id.lastIndexOf("/") + 1);
  return [harness, session, record, part, at].join("/");
}
