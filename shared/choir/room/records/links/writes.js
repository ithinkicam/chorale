// The files a singer wrote whole, straight from its own transcript. docs/architecture/links.md has the rules.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { heredocs } from "./heredoc.js";

const recent = 24000000;
const isText = (value) => typeof value === "string";
const written = {
  Write: ({ file_path: path, content: text }) => (isText(path) && isText(text) ? [{ path, text }] : []),
  Bash: ({ command }) => (isText(command) ? heredocs(command) : []),
};

/**
 * Each recent write to a file with one of `names`, as `{path, text}`, once its tool has said that it worked. Only Claude
 * Code's are known. Codex writes from scripts, which could do anything with the words in them.
 */
export async function writesOf({ path, app }, names) {
  const waiting = new Map(), done = [];
  if (app !== "claude-code" || !names.length) return done;
  // As they would be spelled in the transcript.
  const marks = names.map((name) => JSON.stringify(name).slice(1, -1));
  const { size } = await stat(path);
  for await (const line of createInterface({ input: createReadStream(path, { start: Math.max(0, size - recent) }), crlfDelay: Infinity })) {
    const answers = waiting.size && [...waiting.keys()].some((id) => line.includes(id));
    if (!answers && !marks.some((mark) => line.includes(mark))) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    // A helper's work is not the singer's own.
    if (entry?.isSidechain || !Array.isArray(entry?.message?.content)) continue;
    for (const part of entry.message.content) {
      if (entry.type === "assistant" && part?.type === "tool_use" && isText(part.id) && Object.hasOwn(written, part.name)) {
        const files = written[part.name](part.input ?? {}).filter((file) => names.some((name) => file.path.endsWith(name)));
        if (files.length) waiting.set(part.id, files);
      } else if (entry.type === "user" && part?.type === "tool_result" && waiting.has(part.tool_use_id)) {
        if (!part.is_error) done.push(...waiting.get(part.tool_use_id));
        waiting.delete(part.tool_use_id);
      }
    }
  }
  return done;
}
