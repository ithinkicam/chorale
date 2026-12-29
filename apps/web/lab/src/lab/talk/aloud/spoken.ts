// Turns Markdown replies into plain local-speech sentences using @tanstack/markdown.
import { parseMarkdown, type BlockNode, type InlineNode } from "@tanstack/markdown";
import { autolinksExtension } from "@tanstack/markdown/extensions/autolinks";
import { calloutsExtension } from "@tanstack/markdown/extensions/callouts";
import { pieces } from "../../../../../../../shared/conversation/aloud.js";
import { blocksOf } from "../../../../../../../shared/conversation/blocks.js";
import { withEmoji } from "../../../../../../../shared/conversation/emoji.js";

const emojiMeaning: Record<string, string> = {
  "✅": "Yes: ",
  "✔": "Yes: ",
  "☑": "Yes: ",
  "❌": "No: ",
  "✖": "No: ",
  "⚠": "Warning: ",
  "🚨": "Warning: ",
};

const pictographic =
  /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\u{1F3FB}-\u{1F3FF}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*)*/gu;

const filePathPattern =
  /(?<![\w/])(?:~|\.{1,2})?\/?(?:[\w.@-]+\/)+([\w.@-]+\.[a-z]\w{0,9})(?::\d+)*/gi;

const countLabel = (n: number, singular: string) => `${n} ${singular}${n === 1 ? "" : "s"}`;

function simplifyText(text: string): string {
  return withEmoji(text).replace(filePathPattern, "$1");
}

function siteLabel(href: string): string {
  try {
    return `link to ${new URL(/^www\./i.test(href) ? `https://${href}` : href).hostname.replace(/^www\./, "")}`;
  } catch {
    return "a link";
  }
}

function tidy(text: string): string {
  const cleaned = text
    .replace(pictographic, (one) => emojiMeaning[[...one][0]] ?? " ")
    .replace(/\s+/g, " ")
    .replace(/ (?=[.,;:!?](?:\s|$))/g, "")
    .trim();
  return cleaned || text.replace(/\s+/g, " ").trim();
}

function inlineWords(nodes: readonly InlineNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "break") out += " ";
    else if (node.type === "inlineCode") {
      out += node.value.length > 80 ? "some code" : simplifyText(node.value);
    } else if (node.type === "image") {
      out += `Image${node.alt ? `: ${simplifyText(node.alt)}` : ""}`;
    } else if (node.type === "link") {
      const label = inlineWords(node.children);
      const isBareUrl = !label.trim() || /^(?:https?:\/\/|www\.)/i.test(label.trim());
      out += isBareUrl ? siteLabel(node.href) : label;
    } else if (node.type === "text") {
      out += simplifyText(node.value);
    } else if ("children" in node && Array.isArray(node.children)) {
      out += inlineWords(node.children);
    }
  }
  return out;
}

function prefixFirst(mark: string, lines: string[]): string[] {
  const [first = "", ...rest] = lines;
  return [`${mark}${first}`, ...rest];
}

function describeCode(node: Extract<BlockNode, { type: "code" }>): string {
  const lang = node.lang?.toLowerCase();
  if (lang === "mermaid") return "Diagram, not read.";
  const rawFence = `\`\`\`${node.lang ?? ""}\n${node.value}\n\`\`\``;
  const [part] = blocksOf(rawFence);
  if (part?.kind === "diagram") return "Diagram, not read.";
  if (part?.kind === "drawing") return "Drawing, not read.";
  const lines = node.value ? node.value.split("\n").length : 0;
  return `Code, ${countLabel(lines, "line")}, not read.`;
}

function blockSentences(blocks: readonly BlockNode[]): string[] {
  const out: string[] = [];
  for (const node of blocks) {
    if (node.type === "thematicBreak") continue;
    if (node.type === "code") out.push(describeCode(node));
    else if (node.type === "table") {
      const columns = node.header.map((cell) => tidy(inlineWords(cell.children))).join(", ");
      out.push(`Table, ${countLabel(node.rows.length, "row")}, not read. Its columns are ${columns}.`);
    } else if (node.type === "heading") {
      const text = tidy(inlineWords(node.children));
      if (text) out.push(text.replace(/(?<![.!?:…])$/, "."));
    } else if (node.type === "blockquote") {
      out.push(...prefixFirst("Quote: ", blockSentences(node.children)));
    } else if (node.type === "callout") {
      const label = node.title ? `${node.title}: ` : `${node.kind}: `;
      out.push(...prefixFirst(label, blockSentences(node.children)));
    } else if (node.type === "list") {
      node.items.forEach((item, index) => {
        const order = node.ordered ? `${(node.start ?? 1) + index}. ` : "";
        const box = item.checked === undefined ? "" : item.checked ? "Done: " : "To do: ";
        out.push(...prefixFirst(`${order}${box}`, blockSentences(item.children)));
      });
    } else if (node.type === "paragraph") {
      const text = tidy(inlineWords(node.children));
      if (text) out.push(text);
    } else if (node.type === "footnotes") {
      for (const item of node.items) out.push(...blockSentences(item.children));
    } else if (node.type === "html") {
      const text = tidy(node.value.replace(/<br\s*\/?>/gi, " "));
      if (text) out.push(text);
    }
  }
  return out.filter(Boolean);
}

const spokenExtensions = [autolinksExtension(), calloutsExtension()];

/** Converts a Markdown message into short plain-text chunks suitable for local speech synthesis. */
export function spokenPartsFromMarkdown(text: string): string[] {
  const safe = typeof text === "string" ? text : String(text ?? "");
  if (!safe.trim()) return [];
  try {
    const doc = parseMarkdown(safe, { allowHtml: false, extensions: spokenExtensions });
    const lines = blockSentences(doc.children);
    return lines.flatMap((line) => pieces(line)).filter(Boolean);
  } catch {
    return pieces(tidy(simplifyText(safe))).filter(Boolean);
  }
}

export interface SpokenQueueOptions {
  /** Optional prefix announced before the message (for example when a singer is waiting). */
  waitingPrefix?: string;
}

export function buildSpokenQueue(text: string, options: SpokenQueueOptions = {}): string[] {
  const parts = spokenPartsFromMarkdown(text);
  const prefix = options.waitingPrefix?.trim();
  return prefix ? [prefix, ...parts] : parts;
}
