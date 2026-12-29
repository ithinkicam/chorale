// Splits a reply into the parts a chat draws itself: tables, and drawings made
// of plain characters. Everything else stays as written, for Markdown.
const fence = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)*)(`{3,}|~{3,})[ \t]*([^`]*)$/;
// Box lines, or a row with nothing but the strokes between two labels.
const isDrawn = (lines) =>
  lines.some(
    (line) =>
      /[\u2500-\u257f]|\+[-=]{2,}\+/.test(line) ||
      (/[|/\\]/.test(line) && !/[^\s|/\\+<>^v-]/.test(line)),
  );
const rule = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** The cells of one table row. A bar that is escaped or in code stays in its cell. */
function cells(line) {
  const found = [""];
  const parts = line.trim().match(/\\[\s\S]|(`+)(?:(?!`)[\s\S])*?\1(?!`)|[\s\S]/g) ?? [];
  for (const part of parts)
    if (part === "|") found.push("");
    else found[found.length - 1] += part.replaceAll("\\|", "|");
  if (parts[0] === "|") found.shift();
  if (parts.length > 1 && parts.at(-1) === "|") found.pop();
  return found.map((cell) => cell.trim());
}

const isTable = (lines, i) =>
  /^ {0,3}\S/.test(lines[i]) &&
  lines[i].includes("|") &&
  !!lines[i + 1]?.includes("-") &&
  rule.test(lines[i + 1]) &&
  cells(lines[i]).length === cells(lines[i + 1]).length;

function table(lines, i) {
  const head = cells(lines[i]);
  let end = i + 2;
  while (lines[end]?.trim() && lines[end].includes("|") && !fence.test(lines[end])) end++;
  const rows = lines
    .slice(i + 2, end)
    .map(cells)
    .map((row) => {
      // Extra cells join the last one, so no words are lost.
      const last = row.slice(head.length - 1);
      while (last.at(-1) === "") last.pop();
      return head.map((_, n) => (n < head.length - 1 ? row[n] : last.join(" | ")) ?? "");
    });
  return { part: { kind: "table", head, rows }, end };
}

function fenced(lines, i) {
  const [, before, mark, language] = lines[i].match(fence);
  const closes = (line) =>
    line.trim().startsWith(mark) &&
    !line.trim().replaceAll(mark[0], "") &&
    (!/^ {0,3}$/.test(before) || /^ {0,3}\S/.test(line));
  let end = i + 1;
  while (end < lines.length && !closes(lines[end])) end++;
  const inside = lines.slice(i + 1, end);
  const drawn =
    end < lines.length &&
    /^ {0,3}$/.test(before) &&
    /^(?:text|txt|ascii|plain)?$/i.test(language.trim()) &&
    isDrawn(inside);
  if (end < lines.length && /^ {0,3}$/.test(before) && /^mermaid$/i.test(language.trim()))
    return { part: { kind: "diagram", source: inside.join("\n"), text: lines.slice(i, end + 1).join("\n") }, end: end + 1 };
  const part = drawn ? { kind: "drawing", text: inside.join("\n") } : null;
  return { part, end: Math.min(end + 1, lines.length) };
}

export function blocksOf(text) {
  const lines = text.split("\n");
  const parts = [];
  let from = 0;
  const words = (to) => {
    const rest = lines.slice(from, to).join("\n");
    if (rest.trim()) parts.push({ kind: "text", text: rest });
  };
  for (let i = 0; i < lines.length; ) {
    const found = fence.test(lines[i])
      ? fenced(lines, i)
      : isTable(lines, i)
        ? table(lines, i)
        : { part: null, end: i + 1 };
    if (found.part) {
      words(i);
      parts.push(found.part);
      from = found.end;
    }
    i = found.end;
  }
  words(lines.length);
  return parts;
}

/** One cell for a Markdown renderer, which would take its start for a heading or list. */
export const inCell = (cell) =>
  cell
    .replace(/^(?=(?:#{1,6}|[-+*])(?:\s|$)|>|([-*_])(?:\s*\1){2,}\s*$)/, "\\")
    .replace(/^(\d+)(?=[.)](?:\s|$))/, "$1\\");

/** Each column's share of the width, so a short column leaves room for a long one. */
export const shares = ({ head, rows }) =>
  head.map((title, n) => {
    const longest = Math.max(...[title, ...rows.map((row) => row[n])].map((cell) => cell.replace(/\]\([^)]*\)/g, "").length));
    return Math.min(40, Math.max(8, longest));
  });
