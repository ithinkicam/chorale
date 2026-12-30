import { antigravity } from "./programs/antigravity.js";
import { claude } from "./programs/claude.js";
import { codex } from "./programs/codex.js";
import { opencode } from "./programs/opencode.js";
import { ledger } from "./ledger.js";

const adapters = { "claude-code": claude, codex, antigravity, opencode };

export const harnesses = Object.keys(adapters);

/**
 * Turns one conversation's transcript into events, a piece at a time. `push`
 * takes text cut anywhere and returns the events it completed. `end` is for a
 * read that won't continue. `status` takes Herdr's record for the terminal, the
 * only sign of an approval that is still open. `zone` is for runtimes without
 * Intl. docs/architecture/conversation-events.md describes the events.
 */
export function conversationEvents({ harness, session, truncated = false, zone }) {
  if (!Object.hasOwn(adapters, harness)) throw Error("Unknown harness: " + harness);
  if (typeof session !== "string" || !session) throw Error("Events need a session");
  const book = ledger({ harness, session });
  const read = adapters[harness]({ ...book, zone });
  const gap = (reason) => book.add("gap", {}, { reason });
  let rest = "";
  let requests = 0;
  let waiting = false;

  if (truncated) gap("truncated");

  function readLine(line, broken) {
    book.nextLine();
    if (!line.trim()) return;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {}
    if (!entry || typeof entry !== "object") return gap(broken);
    // The formats change without notice. One odd record mustn't stop the rest.
    try {
      read(entry);
    } catch {
      gap("unsupported");
    }
  }

  return {
    push(text) {
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      for (const line of lines) readLine(line, "unreadable");
      return book.take();
    },
    end() {
      const last = rest;
      rest = "";
      readLine(last, "unfinished");
      return book.take();
    },
    status(record, at = null) {
      const asks =
        record?.state === "blocked" &&
        !["question", "auth"].includes(record.kind);
      if (asks !== waiting) {
        waiting = asks;
        if (asks) requests++;
        const unsure = ["call"];
        if (asks && record.kind !== "permission") unsure.push("kind");
        book.add(
          "approval",
          { from: "herdr", at, key: "herdr-" + requests + (asks ? "" : "-closed"), unsure },
          { call: null, state: asks ? "waiting" : "closed", by: null },
        );
      }
      return book.take();
    },
  };
}
