import type { BlockNode, InlineNode, MarkdownExtension, TableCellNode } from "@tanstack/markdown";
import { autolinksExtension } from "@tanstack/markdown/extensions/autolinks";
import { calloutsExtension } from "@tanstack/markdown/extensions/callouts";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";
import { withEmoji } from "../../../../../../../shared/conversation/emoji.js";
import { isSafeLocalFile, splitLocalFilePaths } from "./links";

function localFileNode(path: string, value: string): InlineNode {
  return {
    type: "inlineComponent",
    name: "local-file",
    tagName: "local-file",
    attributes: { path },
    properties: { "data-path": path },
    children: [{ type: "text", value }],
  };
}

function transformTextNodes(nodes: InlineNode[], insideLink = false): InlineNode[] {
  const out: InlineNode[] = [];
  for (const node of nodes) {
    if (node.type === "link") {
      out.push({ ...node, children: transformTextNodes(node.children, true) });
      continue;
    }
    if (node.type === "text") {
      const withShortcodes = withEmoji(node.value);
      if (insideLink || !withShortcodes.includes(".")) {
        out.push(withShortcodes === node.value ? node : { ...node, value: withShortcodes });
        continue;
      }
      for (const part of splitLocalFilePaths(withShortcodes)) {
        if (part.kind === "file") out.push(localFileNode(part.path, part.path));
        else out.push({ type: "text", value: part.text });
      }
      continue;
    }
    if (node.type === "inlineCode") {
      if (!insideLink && isSafeLocalFile(node.value)) {
        out.push({
          type: "inlineComponent",
          name: "local-code-file",
          tagName: "code",
          attributes: {},
          children: [localFileNode(node.value, node.value)],
        });
      } else {
        out.push(node);
      }
      continue;
    }
    if ("children" in node && Array.isArray(node.children)) {
      out.push({
        ...node,
        children: transformTextNodes(node.children, insideLink),
      } as InlineNode);
      continue;
    }
    out.push(node);
  }
  return out;
}

const brTag = /<br\s*\/?>/gi;

function replaceBreakInText(nodes: InlineNode[]): InlineNode[] {
  const out: InlineNode[] = [];
  for (const node of nodes) {
    if (node.type === "text" && brTag.test(node.value)) {
      brTag.lastIndex = 0;
      const parts = node.value.split(brTag);
      parts.forEach((part, index) => {
        if (index > 0) out.push({ type: "break" });
        if (part) out.push({ type: "text", value: part });
      });
      continue;
    }
    if (node.type === "inlineCode") {
      out.push(node);
      continue;
    }
    if ("children" in node && Array.isArray(node.children)) {
      out.push({ ...node, children: replaceBreakInText(node.children) } as InlineNode);
      continue;
    }
    out.push(node);
  }
  return out;
}

function transformCell(cell: TableCellNode): void {
  cell.children = replaceBreakInText(cell.children);
}

function transformTableBreaks(blocks: BlockNode[]): void {
  for (const block of blocks) {
    if (block.type === "table") {
      block.header.forEach(transformCell);
      for (const row of block.rows) row.forEach(transformCell);
    } else if (block.type === "blockquote" || block.type === "callout") {
      transformTableBreaks(block.children);
    } else if (block.type === "list") {
      for (const item of block.items) transformTableBreaks(item.children);
    } else if (block.type === "footnotes") {
      for (const item of block.items) transformTableBreaks(item.children);
    }
  }
}

const chatInlineExtension: MarkdownExtension = {
  name: "chorale-chat-inline",
  transformDocument(document) {
    transformTableBreaks(document.children);
  },
  transformInline(nodes) {
    return transformTextNodes(nodes);
  },
};

export const markdownExtensions: MarkdownExtension[] = [
  autolinksExtension(),
  calloutsExtension(),
  streamingMarkdownExtension(),
  chatInlineExtension,
];
