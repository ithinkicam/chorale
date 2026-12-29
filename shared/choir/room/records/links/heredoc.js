// The files a shell command writes whole, from a here-document: cat > "notes/plan.md" <<'END'. Anything that can't be
// told for certain ends the reading, so what comes after it doesn't count.

const word = String.raw`"[^"\\` + "`" + String.raw`\n]+"|'[^'\n]+'|[^\s"'\\;&|<>()` + "`" + String.raw`]+`;
const mark = String.raw`<<\s*(?:'\w+'|"\w+"|\w+)`;
const writing = new RegExp(String.raw`^cat\s*(?:>\s*(?<to>${word})\s*${mark}|${mark}\s*>\s*(?<or>${word}))\s*$`);

/** One line outside every here-document: where its last command starts, the here-documents it opens, and any quote left open. */
function lineOf(line, quote) {
  const opens = [];
  let start = quote ? null : 0;
  for (let i = 0; i < line.length; i++) {
    const one = line[i], two = line.slice(i, i + 2);
    if (quote === "'") {
      if (one === "'") quote = null;
    } else if (one === "`" || /^\$(?:[(']|\{(?!\w+\}))/.test(line.slice(i, i + 80))) return null;
    else if (one === "\\") {
      // A command that goes on to the next line could make that line mean something else.
      if (i === line.length - 1) return null;
      i++;
    } else if (quote) {
      if (one === quote) quote = null;
    } else if (one === "'" || one === '"') quote = one;
    else if (one === "#" && (i === 0 || /[ \t;&|()<>]/.test(line[i - 1]))) break;
    else if (one === ";" || two === "&&") start = i + (one === ";" ? 1 : 2);
    else if (two === "<<") {
      const [whole, , name] = /^<<\s*(["']?)(\w+)\1(?=[\s;&|>]|$)/.exec(line.slice(i)) ?? [];
      if (!whole) return null;
      opens.push({ name, plain: /["']/.test(whole) });
      i += whole.length - 1;
    }
  }
  return { opens, quote, start };
}

export function heredocs(command) {
  const lines = command.split("\n"), written = [];
  let quote = null;
  for (let at = 0; at < lines.length; at++) {
    const line = lineOf(lines[at], quote);
    if (!line || (line.opens.length && line.quote)) return written;
    ({ quote } = line);
    const first = at;
    for (const { name, plain } of line.opens) {
      const end = lines.indexOf(name, at + 1);
      if (end < 0) return written;
      const body = lines.slice(at + 1, end), { to, or } = (line.start !== null && line.opens.length === 1 && writing.exec(lines[first].slice(line.start).trim())?.groups) || {};
      // Without quotes round its mark, the shell would change some of what is in it.
      if ((to || or) && (plain || !/[$`\\]/.test(body.join("\n")))) written.push({ path: (to ?? or).replace(/^(["'])(.*)\1$/, "$2"), text: body.map((words) => words + "\n").join("") });
      at = end;
    }
  }
  return written;
}
