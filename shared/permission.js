const MARKED = /^(\s*)([❯›>])\s+(?=\S)/;
const NUMBERED = /^(\d+)\.\s+(.*)$/;

function indent(line) {
  return line.length - line.trimStart().length;
}

export function readPrompt(rows) {
  const lines = rows.map((r) => String(r ?? "").replace(/\s+$/, ""));
  let m = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (MARKED.test(lines[i])) {
      m = i;
      break;
    }
  }
  if (m < 0) return null;

  const col = MARKED.exec(lines[m])[0].length;
  const inBlock = (i) => i !== m && lines[i] !== "" && indent(lines[i]) >= col && !MARKED.test(lines[i]);
  let top = m;
  while (top - 1 >= 0 && inBlock(top - 1)) top--;
  let bottom = m;
  while (bottom + 1 < lines.length && inBlock(bottom + 1)) bottom++;

  const numbered = NUMBERED.test(lines[m].slice(col));
  const choices = [];
  let current = -1;
  for (let i = top; i <= bottom; i++) {
    const text = i === m ? lines[i].slice(col) : lines[i].slice(col);
    const starts = numbered ? NUMBERED.test(text) : indent(lines[i]) === col || i === m;
    if (starts) {
      const n = numbered ? NUMBERED.exec(text) : null;
      choices.push({ label: (n ? n[2] : text).trim(), number: n ? n[1] : null });
      if (i === m) current = choices.length - 1;
    } else if (choices.length) {
      choices[choices.length - 1].label += " " + text.trim();
    }
  }
  if (choices.length < 2 || current < 0) return null;

  return {
    top,
    bottom,
    choices: choices.map((c, i) => {
      if (c.number) return { label: c.label, keys: [c.number] };
      const move = i > current ? "down" : "up";
      return { label: c.label, keys: [...Array(Math.abs(i - current)).fill(move), "enter"] };
    }),
  };
}

const BAR = /^\s*┃ ?/;
const ALLOW = /^\s*┃\s+Allow once\s{2,}Always allow\s{2,}Reject(?:\s+ctrl\+f fullscreen\s|\s*$)/;
const spaced = (row) => row.trim().replace(/ {2,}/g, " ");

// What the box says about an edit or a tool, or null for anything else. Each row of an edit is numbered, or is
// the rest of a long line, set in under it. OpenCode's own words, like its warning about "Always allow", are not.
function openCodeAsks(inside) {
  const first = inside.findIndex((row) => row);
  const gap = inside.findIndex((row, i) => i > first && !row);
  if (first < 0 || gap < 0) return null;
  const [title, ...more] = inside.slice(first, gap);
  // In a narrow terminal, a long path goes on underneath, set in further than its start.
  if (!more.every((row) => /^ {5,}\S/.test(row))) return null;
  const body = inside.slice(gap).filter(Boolean);
  if (/^→ (Edit|Write) \S/.test(title.trim())) {
    const rows = body.every((row) => /^ {4,}\S/.test(row) || /^\s*\d+( |$)/.test(row));
    return rows && body.some((row) => /(^|\s)\d+ [+-]( |$)/.test(row)) ? {} : null;
  }
  const tool = /^⚙ Call tool (\S+)$/.exec(title.trim())?.[1];
  return tool && !more.length && body.length === 1 && body[0].trim() === "Tool: " + tool ? { tool } : null;
}

/**
 * OpenCode's request, as `{text, cut, choices}`, or null when any of it is unfamiliar. Its choices sit side by
 * side and the screen's words don't say which is lit, so only a box known to have "Allow once" lit gets buttons.
 * Enter on "Always allow" would allow every edit there is. If "Reject" is lit, Enter rejects.
 */
export function readOpenCodePrompt(rows) {
  const bottom = rows.findLastIndex((row) => ALLOW.test(row));
  const top = rows.findLastIndex((row, i) => i < bottom && /^\s*┃\s+△ Permission required\s*$/.test(row));
  // A narrow terminal has the hints under the choices.
  if (!rows.slice(bottom, bottom + 3).some((row) => /\sctrl\+f fullscreen\s/.test(row))) return null;
  if (top < 0 || rows.slice(bottom + 1).filter((row) => row.replace(BAR, "").trim()).length > 3) return null;
  const inside = rows.slice(top + 1, bottom).map((row) => row.replace(BAR, "").trimEnd());
  // A wrapped warning can be indented like a continuation of an edit.
  // The plain terminal capture loses the highlight, so never guess here.
  if (/always allow/i.test(spaced(inside.join(" ")))) return null;
  const asks = openCodeAsks(inside);
  if (!asks) return null;
  let start = top;
  while (start > 0 && !rows[start - 1].replace(BAR, "").trim()) start--;
  const end = start;
  while (start > 0 && rows[start - 1].trim() && !BAR.test(rows[start - 1])) start--;
  // What a tool was given is above the box, or off the screen.
  // Its row starts with a spinner while it waits.
  const above = rows.slice(start, end).map(spaced);
  const from = above.findIndex((row) => /^[\u2800-\u28ff] /.test(row) && row.slice(2).startsWith(asks.tool + " ["));
  const running = from < 0 ? "" : above.slice(from).join(" ").slice(2);
  const alone = !above.slice(from + 1).some((row) => /^\S \S+ \[/.test(row));
  const given = alone && running.endsWith("]") ? running : null;
  const text = [given, ...inside.map(spaced)].filter(Boolean).join("\n");
  return {
    text: text.slice(-4000),
    // A long change fills the box and scrolls inside it.
    cut: inside.at(-1) !== "" || text.length > 4000 || (asks.tool !== undefined && (!given || given.includes("…"))),
    choices: [{ label: "Allow once", keys: ["enter"] }, { label: "Reject", keys: ["esc"] }],
  };
}

export async function answer({ choice, status, rows, keys }) {
  if (status !== "blocked") return false;
  const fresh = readPrompt(rows);
  const same = fresh?.choices.some((c) => c.label === choice.label && c.keys.join(" ") === choice.keys.join(" "));
  if (!same) return false;
  await keys(choice.keys);
  return true;
}

export function cardHeading(msg) {
  const t = String(msg ?? "").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : "Waiting for you";
}
