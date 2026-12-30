import { readNotes } from "../../choir/notes.js";
import { readStop } from "../../choir/stops.js";
import { parseConversation } from "../conversation.js";
import { labelOf, list, speak, timeOf } from "../spoken.js";

const deniers = {
  "user-rejected": "you",
  "permission-rule": "rule",
  "automode-blocked": "automatic",
};
const read = (entry) =>
  parseConversation(JSON.stringify(entry), { readNotes }).items;
const wordsIn = (content) =>
  typeof content === "string"
    ? content
    : list(content)
        .filter((block) => block?.type === "text")
        .map((block) => block.text)
        .join("\n");

function outcomeOf(entry, block) {
  const details = entry.toolUseResult;
  if (entry.toolDenialKind) return "denied";
  if (details?.interrupted === true) return "cancelled";
  if (block.is_error === true) return "failed";
  if (details?.backgroundTaskId || details?.isAsync === true) return "running";
  return "returned";
}

export function claude({ add, call, result, zone }) {
  function attach(where, content, facts) {
    list(content).forEach((block, i) => {
      if (block?.type === "image" || block?.type === "document")
        add(
          "attachment",
          { ...where, part: (where.part ?? "content") + "-" + i },
          { ...facts, media: block.type, mime: block.source?.media_type ?? null },
        );
    });
  }

  function returned(where, entry, block) {
    const id = block.tool_use_id;
    if (entry.toolDenialKind)
      add(
        "approval",
        { ...where, key: id },
        { call: id, state: "denied", by: deniers[entry.toolDenialKind] ?? "unknown" },
      );
    result(where, { call: id, outcome: outcomeOf(entry, block) });
    attach({ ...where, part: id }, block.content, { by: "tool", call: id });
  }

  function user(where, entry) {
    const content = entry.message?.content;
    for (const block of list(content))
      if (block?.type === "tool_result" && typeof block.tool_use_id === "string")
        returned(where, entry, block);
    if (wordsIn(content).trim().startsWith("[Request interrupted by user")) {
      add("interruption", where, { by: "you" });
      return;
    }
    const author = entry.origin?.kind;
    if (author && author !== "human") return;
    const typed = author ? where : { ...where, unsure: ["author"] };
    speak(add, typed, read(entry));
    attach(typed, content, { by: "you", call: null });
  }

  function queued(where, entry) {
    const { type, origin, isMeta, prompt } = entry.attachment ?? {};
    if (type !== "queued_command" || origin?.kind !== "human" || isMeta) return;
    speak(add, where, read(entry));
    attach(where, prompt, { by: "you", call: null });
  }

  function assistant(where, entry) {
    const content = list(entry.message?.content);
    if (entry.isApiErrorMessage === true) {
      const usage = entry.error === "rate_limit";
      const reset = usage
        ? readStop(wordsIn(content), where.at, zone)
        : { when: null, until: null };
      add("stop", where, { reason: usage ? "usage" : "error", ...reset });
      return;
    }
    content.forEach((block, i) => {
      const here = { ...where, part: i };
      if (block?.type === "text" && block.text?.trim())
        add("message", here, { by: "agent", text: block.text.trim() });
      else if (block?.type === "thinking" || block?.type === "redacted_thinking")
        add("thinking", here, { readable: !!block.thinking });
      else if (block?.type === "tool_use")
        call(here, {
          call: block.id ?? null,
          name: block.name ?? "tool",
          label: labelOf(read({ ...entry, message: { content: [block] } })),
        });
    });
  }

  return (entry) => {
    if (entry.isSidechain || entry.isMeta || entry.isCompactSummary) return;
    const where = {
      record: entry.uuid ?? null,
      group: entry.message?.id ?? null,
      at: timeOf(entry.timestamp),
    };
    if (entry.type === "user") user(where, entry);
    else if (entry.type === "attachment") queued(where, entry);
    else if (entry.type === "assistant") assistant(where, entry);
  };
}
