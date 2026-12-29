function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
}

function shortResult(content) {
  return textOf(content).split("\n").slice(0, 5).join("\n").slice(0, 400);
}

function describe(block) {
  const input = block.input ?? {};
  if (typeof input.description === "string" && input.description) return input.description;
  if (typeof input.file_path === "string") return `${block.name} ${input.file_path.split("/").pop()}`;
  return block.name ?? "tool";
}

const reminder = { open: "<system-reminder>", close: "</system-reminder>" };

// What was typed, without the blocks Claude Code puts around it.
function unwrap(content, human) {
  let text = textOf(content).trim();
  if (!human) return text;
  while (text.startsWith(reminder.open)) {
    const end = text.indexOf(reminder.close);
    if (end < 0) break;
    text = text.slice(end + reminder.close.length).trimStart();
  }
  while (text.endsWith(reminder.close)) {
    const start = text.lastIndexOf(reminder.open);
    if (start < 0) break;
    text = text.slice(0, start).trimEnd();
  }
  return text.replace(/<\/?pasted_content\b[^>]*>/g, "").trim();
}

// Claude Code takes a picture's path out of a message and records it after, in
// an entry of its own. This puts the two back together as they were sent.
const asked = /^(?:\[Image #\d+\] ?)+([\s\S]*?)\n*(Please view the attached local images?:)\s*$/;
const source = /^\[Image: source: (\/[^\n]+)\]$/;
function withPaths(text, content) {
  const found = asked.exec(text);
  const paths = Array.isArray(content) ? content.map((b) => source.exec(b?.text ?? "")?.[1]) : [];
  if (!found || !paths.length || !paths.every(Boolean)) return text;
  return (found[1] && found[1] + "\n\n") + found[2] + "\n" + paths.join("\n");
}

export function parseConversation(jsonl, { truncated = false, readNotes, readStop, name, timed } = {}) {
  const items = [];
  let record;
  const seenTools = new Set();
  const stepsById = new Map();
  let typedLast;
  const push = (item) => {
    const last = items[items.length - 1];
    if (item.role === "agent" && last?.role === "agent") {
      last.text += "\n\n" + item.text;
    } else if (item.role === "stop" && last?.role === "stop") {
      items[items.length - 1] = item;
    } else if (item.role === "steps" && last?.role === "steps") {
      last.steps.push(...item.steps);
    } else {
      items.push(item);
    }
  };

  for (const line of jsonl.split("\n")) {
    name?.(items, record);
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    record = entry?.uuid;
    if (entry?.isMeta && entry.type === "user" && typedLast && entry.parentUuid === typedLast.uuid)
      typedLast.item.text = withPaths(typedLast.item.text, entry.message?.content);
    if (!entry || entry.isSidechain || entry.isMeta || entry.isCompactSummary) continue;
    const typed = (raw, human) => {
      const text = unwrap(raw, human);
      const at = Date.parse(entry.timestamp);
      for (const item of readNotes ? readNotes(text) : [{ role: "you", text }]) {
        if ((timed || item.role === "note") && at) item.at = at;
        // Commands and notices start with a tag. So can something Cami typed.
        const notice = item.text.startsWith(human ? "<hc" : "<");
        if (item.text && (item.role === "note" || !notice)) push(item);
        if (item.role === "you" && entry.uuid) typedLast = { uuid: entry.uuid, item };
      }
    };
    const queued = entry.attachment;
    if (entry.type === "attachment" && queued?.type === "queued_command") {
      if (queued.origin?.kind === "human" && !queued.isMeta) typed(queued.prompt, true);
      continue;
    }
    const content = entry.message?.content;
    if (entry.type === "user") {
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === "tool_result" && stepsById.has(block.tool_use_id)) {
            stepsById.get(block.tool_use_id).result = shortResult(block.content);
          }
        }
      }
      const text = textOf(content).trim();
      if (text.startsWith("[Request interrupted by user")) {
        const last = items[items.length - 1];
        if (last?.role === "agent") last.interrupted = true;
      } else {
        typed(content, entry.origin?.kind === "human");
      }
    } else if (readStop && entry.type === "assistant" && entry.isApiErrorMessage === true && entry.error === "rate_limit") {
      push({ role: "stop", ...readStop(textOf(content), Date.parse(entry.timestamp)) });
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "text" && block.text?.trim()) push({ role: "agent", text: block.text.trim() });
        if (block?.type === "tool_use") {
          if (block.id && seenTools.has(block.id)) continue;
          if (block.id) seenTools.add(block.id);
          const step = { id: block.id, name: block.name ?? "tool", description: describe(block), result: "" };
          if (block.id) stepsById.set(block.id, step);
          push({ role: "steps", steps: [step] });
        }
      }
    }
  }
  name?.(items, record);
  return { items, truncated };
}
