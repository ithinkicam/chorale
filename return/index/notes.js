// The little of Markdown the index reads: headings, paragraphs and lists, as plain text.

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const URL_IN_TEXT = /\b(?:https?|file|ftp):\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/g;

/** Plain text: no markup, addresses, angle brackets or invisible characters. */
export function plain(markdown) {
  const code = [];
  return markdown
    .replace(/`+([^`]*)`+/g, (_match, inside) => `\u0000${code.push(inside) - 1}\u0000`)
    .replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<(?:https?|mailto):[^>]*>/g, "(link)")
    .replace(/<\/?[a-z!][^>]*>/gi, "")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_(?=\S)([^_]+?)(?<=\S)_(?!\w)/g, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_match, at) => code[at])
    .replace(URL_IN_TEXT, "(link)")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, "")
    .trim();
}

export function shorten(text, limit) {
  const characters = [...text];
  if (characters.length <= limit) return text;
  const cut = characters.slice(0, limit - 1).join("");
  return cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length) + "…";
}

const anchorOf = (heading) => plain(heading).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Lines that are prose: front matter, comments, code blocks and tables are left out. */
function prose(markdown) {
  const lines = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split("\n");
  let fence = null, listed = false;
  const kept = lines.map((line) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark === fence) fence = null;
      return "";
    }
    if (mark) {
      fence = mark;
      return "";
    }
    if (ITEM.test(line)) listed = true;
    else if (/^\S/.test(line)) listed = false;
    return !listed && /^(?: {4}|\t)/.test(line) ? "" : line;
  });
  // A table is known by the row of dashes under its first one.
  kept.forEach((line, at) => {
    if (!/^[\s>|:-]*$/.test(line) || !line.includes("|") || !line.includes("-") || !kept[at - 1]?.trim()) return;
    kept[at - 1] = "";
    for (let row = at; kept[row]?.trim() && !HEADING.test(kept[row]); row++) kept[row] = "";
  });
  return kept;
}

/**
 * Refuses a note with a heading, or code around one, that `passage` could miss.
 * Words under a missed heading would be taken for part of the one before.
 */
export function plainlyHeaded(markdown) {
  let fence = null;
  for (const line of markdown.split(/\r\n?|\n/)) {
    const [, mark, rest] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!mark || (fence && mark[0] !== fence[0])) continue;
    if (mark.length > 3 || rest.includes("`") || (fence && rest.trim())) throw Error("has code that isn’t plainly fenced");
    fence = fence ? null : mark;
  }
  if (fence) throw Error("has code that is never closed");
  const lines = prose(markdown);
  const hidden = (markdown.match(/<!--[\s\S]*?(?:-->|$)/g) ?? []).some((comment) => /^\s*#{1,6}\s/m.test(comment));
  const missed = lines.some((line, at) => {
    const inner = line.replace(/^(?:\s|>|[-*+]\s|\d+[.)]\s)+/, "");
    const above = lines[at - 1] ?? "";
    return (inner !== line && /^#{1,6}(?:\s|$)/.test(inner)) || /^(?:#{1,6}\s*$|#{2,6}[^\s#])/.test(inner) || /<h[1-6]\b/i.test(line) ||
      (/^[\s>]*(?:=+|-+)\s*$/.test(line) && /[^\s>]/.test(above) && !HEADING.test(above));
  });
  if (hidden || missed) throw Error("has a heading that isn’t written as a line starting with “#”");
}

/** Paragraphs and lists, in order. A nested item stays part of the item above it. */
function blocks(lines) {
  const found = [];
  let open = null;
  for (const line of lines) {
    const item = ITEM.exec(line);
    if (!line.trim() || line.trim().startsWith("|")) open = null;
    else if (item && !(open?.items && item[1].length > open.indent)) {
      if (!open?.items) found.push((open = { items: [], indent: item[1].length }));
      open.items.push(item[2]);
    } else if (open?.items) open.items[open.items.length - 1] += " " + (item ? item[2] : line.trim());
    else {
      if (!open) found.push((open = { text: "" }));
      open.text += " " + line.replace(/^\s*>\s?/, "").trim();
    }
  }
  return found;
}

/**
 * The title of the note, the heading with this anchor, and the paragraphs and
 * lists directly under it, up to the next heading. With no anchor, those under
 * the title.
 */
export function passage(markdown, anchor) {
  const lines = prose(markdown);
  const headings = lines.flatMap((line, at) => {
    const match = HEADING.exec(line);
    return match ? [{ at, level: match[1].length, words: plain(match[2]), anchor: anchorOf(match[2]) }] : [];
  });
  const title = headings[0]?.level === 1 ? headings[0].words : "";
  let start = 0, heading = "";
  if (anchor) {
    const matches = headings.filter((heading) => heading.anchor === anchor);
    if (matches.length !== 1) throw Error(matches.length ? `more than one heading is #${anchor}` : `no heading is #${anchor}`);
    start = matches[0].at + 1;
    heading = matches[0].words;
  } else if (title) start = headings[0].at + 1;
  const end = headings.find((heading) => heading.at >= start)?.at ?? lines.length;
  return { title, heading, blocks: blocks(lines.slice(start, end)) };
}

export const section = (markdown, anchor) => passage(markdown, anchor).blocks;
