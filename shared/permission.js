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
