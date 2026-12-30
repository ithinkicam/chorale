import { parseCodex } from "../../choir/codex.js";
import { readNotes } from "../../choir/notes.js";
import { readStop } from "../../choir/stops.js";
import { labelOf, list, speak, timeOf } from "../spoken.js";

const read = (entry) => parseCodex(JSON.stringify(entry), { readNotes }).items;
const work = ["CommandExecution", "FileChange", "McpToolCall"];

export function codex({ add, call, result, knows, zone }) {
  const attach = (where, count, facts) => {
    for (let i = 0; i < count; i++)
      add(
        "attachment",
        { ...where, part: (where.part ?? "content") + "-" + i },
        { ...facts, media: "image", mime: null },
      );
  };
  const images = (content) =>
    list(content).filter((part) => /image/i.test(part?.type)).length;

  // Codex runs some commands inside a wrapper call, under IDs of their own. Those
  // can't be tied to a call the chat shows, but a refusal still counts.
  function settled(where, item) {
    const known = knows(item.id);
    if (item.status === "declined")
      add(
        "approval",
        { ...where, key: item.id, unsure: known ? [] : ["call"] },
        { call: known ? item.id : null, state: "denied", by: "unknown" },
      );
    if (!known) return;
    if (item.status === "declined") result(where, { call: item.id, outcome: "denied" });
    if (item.status === "failed") result(where, { call: item.id, outcome: "failed" });
  }

  function completed(where, entry, item) {
    const here = { ...where, record: item?.id ?? null };
    if (item?.type === "UserMessage" || item?.type === "AgentMessage") {
      speak(add, here, read(entry));
      if (item.type === "UserMessage")
        attach(here, images(item.content), { by: "you", call: null });
    } else if (work.includes(item?.type) && typeof item.id === "string")
      settled(here, item);
  }

  function happened(where, entry, payload) {
    if (payload.type === "item_completed") completed(where, entry, payload.item);
    else if (payload.type === "user_message" || payload.type === "agent_message") {
      const here = { ...where, record: null };
      speak(add, here, read(entry));
      const sent = list(payload.images).length + list(payload.local_images).length;
      attach(here, sent, { by: "you", call: null });
    } else if (payload.type === "turn_aborted")
      add("interruption", where, { by: "unknown" });
    else if (payload.type === "task_complete" && payload.error) {
      const usage = payload.error.codex_error_info === "usage_limit_exceeded";
      const reset = usage
        ? readStop(payload.error.message, where.at, zone)
        : { when: null, until: null };
      add("stop", where, { reason: usage ? "usage" : "error", ...reset });
    }
  }

  function responded(where, entry, payload) {
    const id = typeof payload.call_id === "string" ? payload.call_id : null;
    if (payload.type === "reasoning")
      add("thinking", where, {
        readable: [...list(payload.summary), ...list(payload.content)].some(
          (part) => !!part?.text,
        ),
      });
    else if (/^(function|custom_tool)_call$/.test(payload.type)) {
      const name = typeof payload.name === "string" && payload.name.trim();
      if (name) call(where, { call: id, name, label: labelOf(read(entry)) });
    } else if (/^(function|custom_tool)_call_output$/.test(payload.type)) {
      result(where, { call: id, outcome: "returned" });
      attach({ ...where, part: id ?? "output" }, images(payload.output), {
        by: "tool",
        call: id,
      });
    }
  }

  return (entry) => {
    const payload = entry.payload;
    if (!payload || typeof payload !== "object") return;
    const group =
      payload.turn_id ??
      payload.internal_chat_message_metadata_passthrough?.turn_id ??
      null;
    const where = { group, at: timeOf(entry.timestamp) };
    if (entry.type === "event_msg")
      happened({ ...where, record: group }, entry, payload);
    else if (entry.type === "response_item")
      responded({ ...where, record: payload.id ?? null }, entry, payload);
  };
}
