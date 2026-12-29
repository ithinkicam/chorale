// What a reply says when it is read aloud. It takes the parts Markdown finds
// and gives back plain sentences. Things made to be looked at are named.
import { blocksOf } from "./blocks.js";
import { withEmoji } from "./emoji.js";

const longest = 220;
const meaning = { "✅": "Yes: ", "✔": "Yes: ", "☑": "Yes: ", "❌": "No: ", "✖": "No: ", "⚠": "Warning: ", "🚨": "Warning: " };
const picture = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\u{1F3FB}-\u{1F3FF}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F]*)*/gu;
const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", times: "×", deg: "°", rarr: "→", larr: "←" };
const file = /(?<![\w/])(?:~|\.{1,2})?\/?(?:[\w.@-]+\/)+([\w.@-]+\.[a-z]\w{0,9})(?::\d+)*/gi;

const plain = (text) =>
  text
    .replace(/&(?:#(\d{1,6}|x[\da-f]{1,5})|([a-z]{2,6}));/gi, (all, code, name) => (name ? (Object.hasOwn(entities, name.toLowerCase()) ? entities[name.toLowerCase()] : all) : String.fromCodePoint(Number("0" + code))))
    .replace(file, "$1");
const site = (href) => {
  try {
    return "link to " + new URL(/^www\./i.test(href) ? "https://" + href : href).hostname.replace(/^www\./, "");
  } catch {
    return "a link";
  }
};

function words(tokens) {
  let out = "";
  for (const token of tokens ?? []) {
    const { type } = token;
    if (type === "br") out += " ";
    else if (type === "codespan") out += token.text.length > 80 ? "some code" : plain(token.text);
    else if (type === "escape") out += token.text;
    else if (type === "image") out += "Image" + (token.text ? ": " + plain(token.text) : "");
    else if (type === "checkbox") out += token.checked ? "Done: " : "To do: ";
    else if (type === "link" && /^<?(?:mailto:)?[^\s<>[\]:/]+@/i.test(token.raw)) out += token.text.replace(/^mailto:/i, "");
    else if (type === "link")
      out += /^\[/.test(token.raw) && !/^(?:https?:\/\/|www\.)/i.test(token.text) ? words(token.tokens) : site(token.href);
    else if (type === "html") out += /^<br\s*\/?>$/i.test(token.raw.trim()) ? " " : token.raw;
    else if (token.tokens) out += words(token.tokens);
    else out += plain(withEmoji(token.raw ?? ""));
  }
  return out;
}

function tidy(text) {
  const said = text
    .replace(picture, (one) => meaning[[...one][0]] ?? " ")
    .replace(/\s+/g, " ")
    .replace(/ (?=[.,;:!?](?:\s|$))/g, "")
    .trim();
  return said || text.replace(/\s+/g, " ").trim();
}

/** Short pieces, because long speech can stop partway on a phone. */
export function pieces(text) {
  const out = [];
  let held = "";
  for (let sentence of text.split(/(?<=[^\d\s][.!?…][)"'”’]?)\s+/)) {
    if (held && held.length + sentence.length < longest) {
      held += " " + sentence;
      continue;
    }
    if (held) out.push(held);
    while (sentence.length > longest) {
      const start = sentence.slice(0, longest);
      const at = Math.max(start.lastIndexOf(", ") + 1, 0) || start.lastIndexOf(" ");
      const cut = at > 0 ? at : longest;
      out.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut).trim();
    }
    held = sentence;
  }
  if (held) out.push(held);
  return out;
}

const count = (n, one) => n + " " + one + (n === 1 ? "" : "s");
function seen(token) {
  const [part] = blocksOf(token.raw.replace(/\n+$/, ""));
  if (token.type === "table")
    return `Table, ${count(token.rows.length, "row")}, not read. Its columns are ${token.header.map((cell) => tidy(words(cell.tokens))).join(", ")}.`;
  if (part?.kind === "diagram") return "Diagram, not read.";
  if (part?.kind === "drawing") return "Drawing, not read.";
  return `Code, ${count(token.text.split("\n").length, "line")}, not read.`;
}

function sentences(tokens) {
  const out = [];
  for (const token of tokens) {
    const { type } = token;
    if (["space", "hr", "def"].includes(type)) continue;
    if (type === "code" || type === "table") out.push(seen(token));
    else if (type === "heading") out.push(tidy(words(token.tokens)).replace(/(?<![.!?:…])$/, "."));
    else if (type === "blockquote") out.push(...first("Quote: ", sentences(token.tokens)));
    else if (type === "list")
      token.items.forEach((item, i) => {
        const mark = token.ordered ? (token.start || 1) + i + ". " : "";
        const box = item.task && !JSON.stringify(item.tokens).includes('"type":"checkbox"') ? words([{ type: "checkbox", checked: item.checked }]) : "";
        out.push(...first(mark + box, sentences(item.tokens)));
      });
    else if (type === "checkbox") out.push(words([token]));
    else out.push(tidy(token.tokens ? words(token.tokens) : words([token])));
  }
  // A box and the words beside it are one line.
  return out.reduce((all, line) => {
    if (/^(?:Done|To do): $/.test(all.at(-1) ?? "")) all[all.length - 1] += line;
    else all.push(line);
    return all;
  }, []).filter(Boolean);
}
const first = (mark, [start = "", ...rest]) => [mark + start, ...rest];

export const spokenParts = (tokens) => sentences(tokens).flatMap(pieces);
