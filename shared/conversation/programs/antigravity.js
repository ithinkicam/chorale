import { parseAgyConversation } from "../../antigravity.js";
import { readNotes } from "../../choir/notes.js";
import { labelOf, list, speak, timeOf } from "../spoken.js";

const outcomes = {
  DONE: "returned",
  RUNNING: "running",
  ERROR: "failed",
  INVALID: "failed",
  CANCELED: "cancelled",
};
const read = (entry) =>
  parseAgyConversation(JSON.stringify(entry), { readNotes }).items;

export function antigravity({ add, call, result }) {
  // Results name no call. They follow their calls in order, so that is the match.
  const answered = new Map();
  let open = [];
  let newest = -1;

  function abandon(where) {
    for (const id of open)
      result({ ...where, unsure: ["unrecorded"] }, { call: id, outcome: "unknown" });
    open = [];
  }

  function returned(where, entry) {
    const step = entry.step_index;
    if (!answered.has(step)) answered.set(step, open.shift() ?? null);
    const id = answered.get(step);
    const here = { ...where, unsure: [...where.unsure, ...(id ? ["order"] : [])] };
    result(here, { call: id, outcome: outcomes[entry.status] ?? "unknown" });
    list(entry.media).forEach((file, i) =>
      add(
        "attachment",
        { ...here, part: "media-" + i },
        {
          by: "tool",
          call: id,
          media: /^image\//.test(file?.mime_type) ? "image" : "document",
          mime: file?.mime_type ?? null,
        },
      ),
    );
  }

  function planned(where, entry) {
    const text = typeof entry.content === "string" && entry.content.trim();
    if (entry.thinking) add("thinking", where, { readable: true });
    if (text) add("message", where, { by: "agent", text });
    list(entry.tool_calls).forEach((made, i) => {
      const id = "ag" + entry.step_index + "-" + i;
      const label = labelOf(read({ ...entry, content: "", tool_calls: [made] }));
      const fresh = call(where, { call: id, name: made?.name ?? "tool", label });
      if (fresh && entry.step_index >= newest) open.push(id);
    });
  }

  return (entry) => {
    const step = entry.step_index;
    if (typeof step !== "number") return;
    const late = step < newest;
    const where = {
      record: "step-" + step,
      at: timeOf(entry.created_at),
      unsure: late ? ["late"] : [],
    };
    const turn = entry.type === "USER_INPUT" || entry.type === "PLANNER_RESPONSE";
    if (turn && step > newest) abandon({ at: where.at, record: where.record });
    newest = Math.max(newest, step);
    if (entry.type === "GENERIC") returned(where, entry);
    else if (entry.type === "USER_INPUT") speak(add, where, read(entry));
    else if (entry.type === "PLANNER_RESPONSE") planned(where, entry);
  };
}
