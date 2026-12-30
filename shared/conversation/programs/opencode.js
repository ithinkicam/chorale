import { readNotes } from "../../choir/notes.js";
import { labelOf, list, speak, timeOf } from "../spoken.js";

const tools = { read: "Read", grep: "Grep", glob: "Grep", edit: "Edit", write: "Write" };
const outcomes = { completed: "returned", error: "failed" };
const base = (path) => String(path).split("/").pop();

function step(record, part, ordinal) {
  const name = tools[part.name] ?? part.name ?? "tool";
  const path = part.state?.input?.path;
  return {
    id: `${record}-${ordinal}`,
    name,
    description: tools[part.name] && path ? `${name} ${base(path)}` : name,
    result: Object.hasOwn(outcomes, part.state?.status) ? "Returned" : "",
  };
}

/** One message from OpenCode's records, written as a line by opencode-records.js. */
export function parseOpenCode(jsonl, { readNotes, name, timed } = {}) {
  const items = [];
  const push = (item) => {
    const last = items.at(-1);
    if (item.role === "agent" && last?.role === "agent") last.text += "\n\n" + item.text;
    else if (item.role === "steps" && last?.role === "steps") last.steps.push(...item.steps);
    else items.push(item);
  };
  let record;
  for (const line of jsonl.split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof entry?.id !== "string") continue;
    name?.(items, record);
    record = entry.id;
    if (entry.type === "user" && typeof entry.text === "string") {
      const said = readNotes ? readNotes(entry.text) : [{ role: "you", text: entry.text.trim() }];
      for (const item of said)
        if (item.text) items.push((timed || item.role === "note") && entry.at ? { ...item, at: entry.at } : item);
    } else if (entry.type === "assistant") {
      list(entry.parts).forEach((part, i) => {
        if (part?.type === "text" && part.text?.trim()) push({ role: "agent", text: part.text.trim() });
        else if (part?.type === "tool") push({ role: "steps", steps: [step(entry.id, part, i)] });
      });
    }
  }
  name?.(items, record);
  return { items };
}

export function opencode({ add, call, result }) {
  return (entry) => {
    if (typeof entry.id !== "string") return;
    const where = { record: entry.id, at: Number.isFinite(entry.at) ? entry.at : timeOf(entry.at), unsure: [] };
    const read = (one) => parseOpenCode(JSON.stringify(one), { readNotes }).items;
    if (entry.type === "user") return speak(add, where, read(entry));
    if (entry.type !== "assistant") return;
    const text = list(entry.parts).filter((part) => part?.type === "text");
    if (list(entry.parts).some((part) => part?.type === "reasoning")) add("thinking", where, { readable: true });
    speak(add, where, read({ ...entry, parts: text }));
    // A call and its result share a record, so a result is never without its call.
    const calls = list(entry.parts).flatMap((part, i) => (part?.type === "tool" ? [{ part, id: `${entry.id}-${i}` }] : []));
    for (const { part, id } of calls)
      call(where, { call: id, name: part.name ?? "tool", label: labelOf(read({ ...entry, parts: [part] })) });
    for (const { part, id } of calls)
      if (Object.hasOwn(outcomes, part.state?.status))
        result({ ...where, at: Number.isFinite(part.done) ? part.done : where.at }, { call: id, outcome: outcomes[part.state.status] });
  };
}
