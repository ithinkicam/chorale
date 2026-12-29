export function claudeProjectDir(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
}

function stepLabel(block) {
  const input = block.input ?? {};
  if (typeof input.description === "string" && input.description) return input.description;
  if (typeof input.file_path === "string") return `${block.name} ${input.file_path.split("/").pop()}`;
  return block.name ?? "tool";
}

export function parseClaudeTranscript(jsonl) {
  const items = [];
  const seenTools = new Set();
  const push = (item) => {
    const last = items[items.length - 1];
    if (item.role === "steps" && last?.role === "steps") {
      last.steps.push(...item.steps);
    } else if (item.role === "agent" && last?.role === "agent") {
      last.text += "\n\n" + item.text;
    } else {
      items.push(item);
    }
  };

  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain || entry.isMeta) continue;
    const content = entry.message?.content;

    if (entry.type === "user") {
      const text = textOf(content).trim();
      if (text && !text.startsWith("<")) push({ role: "you", text });
    } else if (entry.type === "assistant" && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "text" && block.text?.trim()) push({ role: "agent", text: block.text.trim() });
        if (block?.type === "tool_use") {
          if (block.id && seenTools.has(block.id)) continue;
          if (block.id) seenTools.add(block.id);
          push({ role: "steps", steps: [stepLabel(block)] });
        }
      }
    }
  }
  return items;
}
