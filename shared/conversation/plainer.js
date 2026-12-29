import { math } from "./math.js";

// Singers write some things that Markdown readers here leave raw: footnotes,
// everyday HTML and notices. This writes them as plain Markdown, before the
// phone, the Mac or a voice reads it. It only ever gives back text. What it
// doesn't know stays as written, and so do code, addresses and comments.
// Marks that no message uses. One that does is left alone.
const [opens, closes, listEnd, item] = ["\uE000", "\uE001", "\uE002", "\uE003"];
const attributes = "(?:\\s[^<>]*)?";
const pair = (names) => new RegExp(`<(${names})${attributes}>([^<>]*)</\\1\\s*>`, "gi");
const [codes, strongs, slants, struck, raised, lowered, summaries] =
  ["kbd|code|samp|tt", "b|strong", "i|em", "s|del|strike", "sup", "sub", "summary"].map(pair);
const arranging = "p|div|span|details|summary|ul|ol|li|section|article|header|footer|figure|figcaption|picture|center|small|big|mark|u|ins|abbr|font|kbd|samp|b|strong|i|em|s|del|strike|sup|sub|h[1-6]";
const wrappers = new RegExp(`<(/?)(${arranging})${attributes}>`, "gi");
const tags = new RegExp(`<(/?)(${arranging}|code|tt)${attributes}>`, "gi");
const leading = new RegExp(`^</?(?:${arranging})${attributes}>`, "i");
const items = new RegExp(`(?<!\\s)\\s*<li${attributes}>([^<>]*)</li\\s*>`, "gi");
const link = new RegExp(`<a(${attributes})>([^<>]*)</a\\s*>`, "gi");
const title = new RegExp(`^([ \\t>]*)<h([1-6])${attributes}>([^<>]*)</h\\2\\s*>\\s*$`, "i");
const powers = Object.fromEntries([..."0123456789+-n"].map((c, i) => [c, "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ"[i]]));
const depths = Object.fromEntries([..."0123456789+-"].map((c, i) => [c, "₀₁₂₃₄₅₆₇₈₉₊₋"[i]]));
const coded = { lt: "<", gt: ">", amp: "&", quot: '"', "#39": "'" };

/** Where each line of code by indentation starts. In a list, four spaces mean something else. */
function indented(text) {
  const found = new Set();
  if (!/^(?: {4}|\t)/.test(text) && !text.includes("\n    ") && !text.includes("\n\t")) return found;
  let at = 0, listed = false, blank = true, code = false;
  for (const line of text.split("\n")) {
    const deep = /^(?: {4}|\t)/.test(line), empty = !line.trim();
    if (/^ {0,3}(?:(?:[-*+]|\d+[.)])\s|\[\^)/.test(line)) listed = true;
    else if (blank && !deep && !empty) listed = false;
    code = deep && !empty && !listed && (blank || code);
    if (code) found.add(at);
    blank = empty;
    at += line.length + 1;
  }
  return found;
}

/** Swaps everything that must stay as written for a mark, and says how to swap it back. */
function setAside(text, aloud) {
  const kept = [], indents = indented(text), ticks = new Map(), blanks = [];
  if (text.includes("`")) {
    for (const { 0: run, index } of text.matchAll(/`+/g)) {
      if (!ticks.has(run.length)) ticks.set(run.length, []);
      ticks.get(run.length).push(index);
    }
    for (const { index } of text.matchAll(/\n(?=[ \t]*\n)/g)) blanks.push(index);
  }
  // Each list is only ever read forwards, so a long message can't be slow.
  const read = new Map();
  const after = (list, at) => {
    let i = read.get(list) ?? 0;
    while (i < list.length && list[i] <= at) i++;
    read.set(list, i);
    return list[i] ?? Infinity;
  };
  // The Mac app tries a pattern slowly, so its first characters rule out most places.
  const what = /(?:(?=[`$\\\]h<])|^(?=[ \t>*+\-\d~]))(?:^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:(`{3,})[^`\n]*$|(~{3,})[^\n]*$)|^(?: {4}|\t)|(?<![\w$€£/}\])^+])\$\$[^$`]{1,2000}\$\$(?![\w$({@/]|\[(?!\^)|\.\w)|(?<![\w$€£/}\])^+])\$(?=[^\s$])[^$\n`]{0,198}[^\s$`\\]\$(?![\w$({@/]|\[(?!\^)|\.\w)|\\\((?:(?!\\[()]|\n[ \t>]*\n)[^`]){1,500}\\\)|\\\[(?:(?!\\[[\]]|\n[ \t>]*\n)[^`]){1,500}\\\]|\\[\s\S]|`+|\]\(|https?:\/\/[^\s<>"'`]+|<!--)/gim;
  const notes = new Set(!text.includes("]:") ? [] : [...text.matchAll(/^ {0,3}\[\^([^\]\s]{1,60})\]:/gm)].map(([, name]) => name.toLowerCase()));
  let out = "", done = 0, bracket = 0, uncommented = false, start = 0, next = text.indexOf("\n");
  for (let m; (m = what.exec(text)); ) {
    const [all, tickFence, tildeFence] = m, { index } = m;
    let end = index + all.length, instead;
    if (/^(?:\$|\\[([][^])/.test(all)) {
      while (next >= 0 && next < index) {
        start = next + 1;
        next = text.indexOf("\n", start);
      }
      const beyond = text.slice(end, end + 100), [, note] = beyond.match(/^\[\^([^\]\s]*)/) ?? [];
      // "$i$[^a-z]" is a pattern, unless there is a note of that name.
      const pattern = all[0] === "$" && note !== undefined && !notes.has(note.toLowerCase());
      instead = pattern ? null : formula(all, text.slice(start, Math.min(index, start + 200)), beyond, aloud);
      if (instead === null && all[0] === "$") {
        what.lastIndex = index + (all[1] === "$" ? 2 : 1);
        continue;
      }
      // These are only brackets kept from Markdown.
      if (instead === null) end = index + 2;
    }
    if (tickFence || tildeFence) {
      const close = new RegExp(`^[ \\t>]*${tickFence || tildeFence}[\`~]*[ \\t]*$`, "gm");
      close.lastIndex = end;
      end = close.exec(text) ? close.lastIndex : text.length;
    } else if (/^(?: {4}|\t)$/.test(all)) {
      if (!indents.has(index)) continue;
      end = text.indexOf("\n", index);
      if (end < 0) end = text.length;
    } else if (all === "](") {
      if (bracket < end) bracket = (text.indexOf(")", end) + 1 || Infinity) - 1;
      if (bracket > end + 2000 || text.slice(end, bracket).includes("\n")) continue;
      end = bracket + 1;
    } else if (all[0] === "`") {
      const close = after(ticks.get(all.length), index);
      if (close < after(blanks, index)) end = close + all.length;
    } else if (all === "<!--") {
      const close = uncommented ? -1 : text.indexOf("-->", end);
      uncommented = close < 0;
      if (!uncommented) end = close + 3;
    }
    out += text.slice(done, index) + opens + kept.length + closes;
    kept.push(instead ?? text.slice(index, end));
    what.lastIndex = done = end;
  }
  const back = (words) => (words.includes(opens) ? words.replace(/\uE000(\d+)\uE001/g, (_all, n) => kept[n]) : words);
  const keep = (words) => opens + (kept.push(back(words)) - 1) + closes;
  return { left: out + text.slice(done), back, keep };
}

/** HTML is often written indented. Without its tags, that would read as code. */
function undented(text) {
  if (!text.includes("<") || !/(?:^|\n)[ \t]*<\/?[a-z]/i.test(text)) return text;
  let listed = false, blank = true, block = null;
  return text
    .split("\n")
    .map((line) => {
      const [, lead, rest] = line.match(/^([ \t]*)([^]*)$/), tag = leading.test(rest);
      if (/^(?:[-*+]|\d+[.)])\s/.test(rest) && !/^(?: {4}|\t)/.test(lead)) listed = true;
      else if (blank && rest && !/^(?: {4}|\t)/.test(lead)) listed = false;
      blank = !rest;
      if (blank || (block && lead.length < block.base.length)) block = null;
      if (tag && !block) block = { base: listed || !/^(?: {4}|\t)/.test(lead) ? lead : "" };
      if (!block) return line;
      // What follows a tag keeps its own shape, such as one list inside another.
      if (tag || block.fresh) block.cut = lead.length;
      block.fresh = tag;
      return block.base + lead.slice(block.cut) + rest;
    })
    .join("\n");
}

/** Every opening tag with the closing tag that ends it. */
function pairs(text, names) {
  const open = new Map(), found = [];
  for (const { 0: all, 1: slash, 2: tag, index } of text.matchAll(names)) {
    const name = tag.toLowerCase(), end = index + all.length;
    if (!open.has(name)) open.set(name, []);
    if (!slash) open.get(name).push({ index, end, all });
    else if (open.get(name).length) found.push([open.get(name).pop(), { index, end, all }]);
  }
  return found;
}

/** Keeps the tags in "wrap it in <b> and </b>", where they are the words. */
function mentioned(text, keep) {
  if (!text.includes("</")) return text;
  const said = [];
  for (const [first, last] of pairs(text, tags)) {
    const inside = text.slice(first.end, Math.min(last.index, first.end + 200));
    const spaced = /^[\s,.;:)]/.test(inside) && /[ \t]/.test(text[last.index - 1]);
    if (!(spaced || (!inside && !/\s/.test(first.all))) || text.slice(first.end, last.index).includes("\n")) continue;
    const before = text.slice(Math.max(0, first.index - 40), first.index), after = text.slice(last.end, last.end + 40);
    // A pair with nothing beside it wraps the words, however they are spaced.
    const alone = !/^[,.;:)]/.test(inside) && /(?:^|[\n|>]|(?:^|\n)[ \t]*(?:[-*+]|\d+[.)]))[ \t]*$/.test(before) && (/^<summary/i.test(first.all) || /^[ \t]*(?:$|[\n|<])/.test(after));
    if (!alone) said.push(first, last);
  }
  let out = "", done = 0;
  for (const { index, end, all } of said.sort((a, b) => a.index - b.index)) {
    out += text.slice(done, index) + keep("\\" + all);
    done = end;
  }
  return out + text.slice(done);
}

/** What to show for math between these words, or null when it isn't sure to be math. */
function formula(all, before, after, aloud) {
  const wide = all[0] === "\\" || all[1] === "$";
  const body = wide ? all.slice(2, -2) : all.slice(1, -1);
  // A blank line ends a paragraph, and a bar in a table ends a cell.
  if (/\n[ \t>]*\n/.test(body) || (body.includes("|") && /^[ \t>]*\|/.test(before))) return null;
  const quoted = /^[ \t]*>/.test(before);
  if (/\n[ \t]*>/.test(body) && !quoted) return null;
  const plain = quoted ? body.replace(/\n[ \t]*>/g, "\n") : body;
  const written = math(plain, { firm: all[0] === "\\", aloud });
  const alone = /^[ \t>]*$/.test(before) && /^[ \t]*\n[^]*\S[^]*\n[ \t>]*$/.test(body) && /^[ \t]*(?:\n|$)/.test(after);
  return written?.[0] === "`" && alone && plain.trim().includes("\n") ? "```" + body + "```" : written;
}

/** Numbers each note, and puts it in a paragraph of its own where it stands. */
function footnotes(text, aloud) {
  if (!text.includes("[^") || !text.includes("]:")) return text;
  const note = /^ {0,3}\[\^([^\]\s]{1,60})\]:[ \t]*(.*)$/, mark = /\[\^([^\]\s]{1,60})\]/g;
  const lines = text.split("\n");
  const names = new Set(lines.map((line) => line.match(note)?.[1].toLowerCase()).filter(Boolean));
  if (!names.size) return text;
  const own = [...names].every((name) => /^\d{1,3}$/.test(name)), numbers = new Map();
  const number = (name) => {
    if (!numbers.has(name)) numbers.set(name, own ? Number(name) : numbers.size + 1);
    return numbers.get(name);
  };
  for (const line of lines)
    for (const [, name] of line.replace(note, "$2").matchAll(mark)) if (names.has(name.toLowerCase())) number(name.toLowerCase());
  const marked = (line) =>
    line.replace(mark, (all, name) => (!names.has(name.toLowerCase()) ? all : aloud ? "" : `\\[${number(name.toLowerCase())}\\]`));
  const out = [];
  let inside = false;
  for (const line of lines) {
    const [, name, words] = line.match(note) ?? [];
    if (name) {
      if (out.at(-1)?.trim()) out.push("");
      const n = number(name.toLowerCase());
      out.push((aloud ? `Note ${n}: ` : `\\[${n}\\] `) + marked(words));
      inside = true;
      continue;
    }
    if (line.trim() && !/^(?: {2}|\t)/.test(line)) inside = false;
    out.push(marked(inside ? line.replace(/^(?: {1,4}|\t)/, "") : line));
  }
  return out.join("\n");
}

const round = (mark) => (_all, _tag, words) =>
  words
    .split(/(\n[ \t]*\n\s*)/)
    .map((part) => (/^[\p{L}\p{N}](?:[^]*[\p{L}\p{N}])?$/u.test(part) ? mark + part + mark : part))
    .join("");
const bold = round("**");
const small = (letters, otherwise) => (_all, _tag, words) =>
  /^[\p{L}\p{N}+-]{1,12}$/u.test(words) ? ([...words].every((c) => letters[c]) ? [...words].map((c) => letters[c]).join("") : /^\p{L}{2,}$/u.test(words) && otherwise === "^" ? words : otherwise + words) : words;

/** Takes away tags that only arrange the page, when both ends are there. */
function unwrapped(text) {
  const paired = new Set(pairs(text, wrappers).flat().map(({ index }) => index));
  return text.replace(wrappers, (all, slash, tag, index) => (!paired.has(index) ? all : slash && /^[uo]l$/i.test(tag) ? listEnd : ""));
}

function html(text, back) {
  if (!/<(?:\/|hr|img|li)/i.test(text)) return text;
  const web = (inside, name) => {
    const address = back(inside.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']?([^"'\\s]+)`, "i"))?.[1] ?? "");
    return /^https?:\/\/[^\s()<>]+$/i.test(address) ? address : "";
  };
  const lines = text
    .replace(codes, (all, _tag, words) => {
      const said = back(words).replace(/&(lt|gt|amp|quot|#39);/g, (_all, name) => coded[name]);
      return !said.trim() || /[`\n]/.test(said) ? all : "`" + said + "`";
    })
    .replace(/<img\s([^<>]*)>/gi, (all, inside) => {
      const address = web(inside, "src"), [, , words = ""] = inside.match(/(?:^|\s)alt\s*=\s*(["'])(.*?)\1/i) ?? [];
      return address ? `![${words.replace(/[\[\]]/g, " ")}](${address})` : all;
    })
    .replace(raised, small(powers, "^"))
    .replace(lowered, small(depths, "\\_"))
    .replace(slants, round("*"))
    .replace(struck, round("~~"))
    .replace(strongs, bold)
    .replace(link, (all, inside, words) => {
      const address = web(inside, "href");
      return address && words.trim() && !/[\[\]]/.test(words) ? `[${words}](${address})` : all;
    })
    .split("\n")
    .map((line) => !line.includes("</") ? line :
      line
        .replace(title, (_all, before, depth, words) => before + "#".repeat(depth) + " " + words.trim())
        .replace(summaries, (all, _tag, words, at) => {
          const more = line.slice(at + all.length).trim();
          return bold("", "", words.trim()) + (line.includes("|") ? " " : more ? "  \n" : "  ");
        }),
    )
    .join("\n");
  return unwrapped(lines.replace(items, (_all, words) => item + words))
    .split("\n")
    .map((line) => {
      if (!/[<\uE002\uE003]/.test(line)) return line;
      // A new line would end a table's row, so items there stay on it.
      if (line.includes("|")) return line.replace(/ ?\uE003/g, " • ").replaceAll(listEnd, "");
      if (/^\s*<hr\s*\/?>\s*$/i.test(line)) return "***";
      const ended = line.replace(/^([ \t>]*)\uE002/, "$1").replaceAll(listEnd, "\n");
      return ended.replace(/^([ \t>]*)\uE003/, "$1- ").replaceAll(item, "\n- ");
    })
    .join("\n");
}

const notice = /^((?:[ \t]*>)+[ \t]*)\[!(note|tip|important|warning|caution)\][ \t]*$/gim;
// "**Now:**then" isn't bold to a reader, which needs a space there. "f(**a, **b)" is code.
const touching = /\*\*(?<=(?:^|[\s|])\*\*)(?=[^\s*])([^*\n]*[^\s*,/\p{L}\p{N}])\*\*(?=[\p{L}\p{N}]|(\uE000\d+\uE001))/gmu;

/** With `aloud`, the marks that point to notes are left out, as a voice would trip on them. */
export function plainer(text, aloud = false) {
  const has = (mark) => text.includes(mark);
  if (!["</", "[^", "[!", "**", "$", "\\(", "\\["].some(has) && !(has("<") && /<(?:hr|img)/i.test(text))) return text;
  if ([opens, closes, listEnd, item].some(has)) return text;
  const { left, back, keep } = setAside(text.replaceAll("\r\n", "\n"), aloud);
  let written = html(footnotes(mentioned(undented(left), keep), aloud), back);
  if (written.includes("[!"))
    written = written.replace(notice, (_all, before, kind) => `${before}**${kind[0].toUpperCase() + kind.slice(1).toLowerCase()}:**  `);
  if (written.includes("**"))
    written = written.replace(touching, (all, words, kept) => (kept && !/^[\p{L}\p{N}]/u.test(back(kept)) ? all : `**${words}** `));
  if (written.includes("**  \n")) written = written.replace(/\*\*  (?=\n[ \t>]*(?:\n|$))/g, "**");
  return back(written);
}
