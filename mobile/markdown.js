const linkSyntax =
  /(?<fence>^[ \t>]*(?<mark>`{3,}(?=[^`\n]*$)|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\k<mark>[`~]*[ \t]*$|(?![\s\S]))|(?![\s\S])))|(?<code>(?<tick>`+)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<tick>(?!`)|`+)|(?<escape>\\[\s\S])|(?<md>!?\[(?<label>(?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\()|(?<url>(?<![a-z0-9+-])https?:\/\/[^\s<>"`]+)/gim;
function webURL(url) {
  if (!/^https?:\/\/(?![^\/\\?#]*@)/i.test(url) || /[\p{Cc}\p{Cf}]/u.test(url))
    return false;
  return URL.canParse(url);
}
function closingParen(text, from) {
  for (let i = from, depth = 0; i < text.length && text[i] !== "\n"; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && !depth--) return i;
  }
  return -1;
}
function trimURL(url) {
  const count = (c) => url.split(c).length;
  for (;;) {
    const last = url.at(-1),
      open = { ")": "(", "]": "[", "}": "{" }[last];
    if (/[.,;:!?'*_~…。，”’]/.test(last) || (open && count(last) > count(open)))
      url = url.slice(0, -1);
    else return url;
  }
}
/** Words as they were typed, with only their web addresses made into links. */
function linked(text) {
  const out = document.createDocumentFragment();
  const syntax = new RegExp(linkSyntax);
  let done = 0;
  const add = (from, to, href, label) => {
    out.append(text.slice(done, from), anchor(href, label));
    done = to;
  };
  for (let m; (m = syntax.exec(text)); ) {
    const { md, label, url } = m.groups;
    if (url) {
      const href = trimURL(url);
      if (webURL(href)) add(m.index, m.index + href.length, href, href);
    } else if (md) {
      const end = closingParen(text, syntax.lastIndex);
      if (end < 0) continue;
      const href = text
        .slice(syntax.lastIndex, end)
        .match(/^\s*<?([^\s<>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/)?.[1];
      syntax.lastIndex = end + 1;
      if (md[0] !== "!" && label && href && webURL(href))
        add(m.index, end + 1, href, label);
    }
  }
  out.append(text.slice(done));
  return out;
}
// An agent's reply, drawn from Markdown. The reader only says what each part
// is. Every element is made here from text, so nothing in a reply can become
// markup, and a part that isn't known shows its characters.
let quoteDepth = 0;
const markdown = new marked.Marked({
  gfm: true,
  tokenizer: {
    blockquote(source) {
      // ">= 5" is a comparison, and no one means a quote ten deep.
      if (/^ {0,3}>=/.test(source) || quoteDepth > 9) return undefined;
      quoteDepth++;
      try {
        return marked.Tokenizer.prototype.blockquote.call(this, source);
      } finally {
        quoteDepth--;
      }
    },
    // One tilde is a home folder or "about", so only two strike words out.
    del(source) {
      return source.startsWith("~~") ? false : undefined;
    },
  },
});
const make = (tag, className, ...inside) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...inside);
  return el;
};
function anchor(href, ...label) {
  const a = make("a", "", ...label);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
// Only a coded character reaches the parser here, never a tag.
const decoded = (text) =>
  text.replace(/&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi, (code) => {
    const box = document.createElement("textarea");
    box.innerHTML = code;
    return box.value;
  });
const isPath = (href) => /^(?:file:\/\/|~?\/|\.{0,2}\/|[\w@.-]+(?:\/|\.\w+(?:[:#]|$)))/.test(href) && !/^\w+:(?!\/\/|\d)/.test(href);

function linkOf(token, inLink) {
  if (!/^\[/.test(token.raw)) {
    // A bare address, perhaps with the end of a sentence on it.
    const inside = token.raw.replace(/^<|>$/g, "");
    const href = trimURL(inside);
    const full = /^www\./i.test(href) ? "https://" + href : href;
    if (/^(?:mailto:)?[^\s:/]+@[^\s:/]+$/i.test(inside)) return [inside.replace(/^mailto:/i, "")];
    if (inLink || !webURL(full)) return [token.raw];
    return [anchor(full, href), token.raw.startsWith("<") ? "" : inside.slice(href.length)];
  }
  const href = decoded(token.href);
  const label = inline(token.tokens, true);
  if (!inLink && token.text && webURL(href)) return [anchor(href, label)];
  if (!token.text || !isPath(href)) return [token.raw];
  // A file on the Mac, which the phone can't open. Its path shows if the label doesn't say it.
  let name = href.replace(/^file:\/\//, "");
  try {
    name = decodeURI(name);
  } catch {
    // A stray % is part of the name.
  }
  const said = label.textContent.includes(name.split("/").at(-1).replace(/[:#].*$/, ""));
  const file = make("span", "file", label);
  file.dataset.path = name;
  return [file, said ? "" : make("span", "path", " (" + name + ")")];
}
function imageOf(token, inLink) {
  const words = "Image" + (token.text ? ": " + decoded(token.text) : "");
  const href = decoded(token.href);
  // The page loads no pictures from elsewhere, which would tell the sender it was read.
  if (inLink) return words;
  if (webURL(href)) return anchor(href, words);
  return isPath(href) ? words + " (" + href + ")" : token.raw;
}
function inline(tokens, inLink = false) {
  const out = document.createDocumentFragment();
  for (const token of tokens ?? []) {
    const { type } = token;
    if (type === "strong" || type === "em" || type === "del")
      out.append(make(type, "", inline(token.tokens, inLink)));
    else if (type === "codespan") out.append(make("code", "", token.text));
    else if (type === "br") out.append(make("br", ""));
    else if (type === "escape") out.append(token.text);
    else if (type === "link") out.append(...linkOf(token, inLink));
    else if (type === "image") out.append(imageOf(token, inLink));
    else if (type === "checkbox") out.append(boxOf(token.checked));
    else if (type === "html") out.append(/^<br\s*\/?>$/i.test(token.raw.trim()) ? make("br", "") : token.raw);
    else if (type === "text" && token.tokens) out.append(inline(token.tokens, inLink));
    else if (type === "text") out.append(withEmoji(decoded(token.raw)));
    else out.append(token.raw);
  }
  return out;
}
function boxOf(checked) {
  const box = make("span", "box", checked ? "☑" : "☐");
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", checked ? "Done" : "To do");
  return box;
}
// The page's own title is level 1.
function headingOf(token) {
  const el = make("span", "heading", inline(token.tokens));
  el.setAttribute("role", "heading");
  el.setAttribute("aria-level", Math.min(token.depth + 1, 6));
  return el;
}
function tableOf({ head, rows }, align = []) {
  const line = (cells, tag) =>
    make("tr", "", ...cells.map((words, n) => {
      const cell = make(tag, "", inline(marked.Lexer.lexInline(words, markdown.defaults)));
      if (["center", "right"].includes(align[n])) cell.style.textAlign = align[n];
      return cell;
    }));
  return make("table", "",
    make("thead", "", line(head, "th")),
    make("tbody", "", ...rows.map((row) => line(row, "td"))));
}
function listOf(token) {
  const list = make(token.ordered ? "ol" : "ul", "");
  if (token.ordered && token.start !== 1) list.start = token.start;
  for (const item of token.items) {
    const li = make("li", item.task ? "task" : "");
    if (item.task && !JSON.stringify(item.tokens).includes('"type":"checkbox"')) li.append(boxOf(item.checked));
    li.append(blocks(item.tokens));
    list.append(li);
  }
  return list;
}
function codeOf(token) {
  const [part] = blocksOf(token.raw.replace(/\n+$/, ""));
  if (part?.kind === "diagram" && drawsDiagrams) return diagramOf(part);
  const code = make("code", "block", part?.kind === "drawing" ? part.text : token.text);
  return part?.kind === "drawing" ? wide(code, "Drawing in plain characters") : code;
}
function blocks(tokens) {
  const out = document.createDocumentFragment();
  for (const token of tokens) {
    const { type } = token;
    if (type === "space") continue;
    if (type === "heading") out.append(headingOf(token));
    else if (type === "paragraph") out.append(make("span", "para", inline(token.tokens)));
    else if (type === "list") out.append(listOf(token));
    else if (type === "blockquote") out.append(make("blockquote", "", blocks(token.tokens)));
    else if (type === "code") out.append(codeOf(token));
    else if (type === "hr") out.append(make("hr", ""));
    else if (type === "table") {
      // Read again with every cell, as the reader drops any past the last heading.
      for (const part of blocksOf(token.raw))
        if (part.kind === "table") out.append(wide(tableOf(part, token.align), "Table"));
        else out.append(make("span", "para", inline(marked.Lexer.lexInline(part.text.trim(), markdown.defaults))));
    } else if (type === "html" || type === "def") out.append(make("span", "para", token.raw.trim().replace(/<br\s*\/?>/gi, "\n")));
    else if (type === "text" || type === "checkbox") {
      const words = inline([token]);
      // The end of a list item's line would show as a gap before the next part.
      if (words.lastChild?.nodeType === Node.TEXT_NODE) words.lastChild.data = words.lastChild.data.replace(/\n$/, "");
      out.append(words);
    }
    else out.append(token.raw);
  }
  return out;
}
const reply = (text) => blocks(markdown.lexer(plainer(text)));
// A file can be private, so its diagrams stay as written and nothing is asked for.
let drawsDiagrams = true;
function documentOf(text) {
  drawsDiagrams = false;
  try {
    return replyOr(text);
  } finally {
    drawsDiagrams = true;
  }
}
function wide(inside, label) {
  const el = document.createElement("span");
  el.className = "wide";
  el.tabIndex = 0;
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", label);
  el.append(inside);
  return el;
}
// A part that is the same, or has only grown, stays where it was scrolled to.
function redraw(old, next) {
  const places = [...old.querySelectorAll(".wide")].map((el) => ({
    words: el.textContent,
    left: el.scrollLeft,
    focused: el === document.activeElement,
  }));
  const drawings = [...old.querySelectorAll(".wide[data-source]")];
  next.querySelectorAll(".wide[data-source]").forEach((el) => {
    const at = drawings.findIndex((d) => d.dataset.source === el.dataset.source);
    if (at >= 0) el.replaceWith(drawings.splice(at, 1)[0]);
  });
  old.replaceChildren(...next.childNodes);
  old.querySelectorAll(".wide").forEach((el, i) => {
    if (!places[i] || !el.textContent.startsWith(places[i].words)) return;
    el.scrollLeft = places[i].left;
    if (places[i].focused) el.focus({ preventScroll: true });
  });
}
// A reply that is still growing is built again each time, so these are kept.
const drawings = new Map();
function drawn(source) {
  if (!drawings.has(source)) {
    const svg = fetch("api/diagram?source=" + encodeURIComponent(source)).then((answer) => {
      if (!answer.ok) throw Error("Not drawn");
      return answer.text();
    });
    svg.catch(() => setTimeout(() => drawings.delete(source), 60000));
    drawings.set(source, svg);
    if (drawings.size > 40) drawings.delete(drawings.keys().next().value);
  }
  return drawings.get(source);
}
async function drawing(source) {
  const svg = await drawn(source);
  const img = new Image();
  // The words for it come inside, from the same reading as the picture.
  img.alt = new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("desc")?.textContent ?? "Diagram";
  img.className = "diagram";
  img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  await img.decode().finally(() => URL.revokeObjectURL(img.src));
  // Its words are drawn at 13, so this makes them as large as the reply's.
  img.style.width = img.naturalWidth / 13 + "em";
  return img;
}
// The Mac draws it. Until then, or if it can't, the words it was made from show.
function diagramOf({ source }) {
  const code = document.createElement("code");
  code.className = "block";
  code.textContent = source;
  const out = wide(code, "Diagram, as written");
  if (source.length > 4000) return out;
  drawing(source)
    .then((img) => {
      const swap = () => {
        code.replaceWith(img);
        out.setAttribute("aria-label", "Diagram");
      };
      // The page makes the change, so what is being read stays where it is.
      if (!out.isConnected) return swap();
      out.dispatchEvent(new CustomEvent("drawn", { bubbles: true, detail: swap }));
    })
    .catch(() => {});
  out.dataset.source = source;
  return out;
}
function replyOr(text) {
  try {
    return reply(text);
  } catch (error) {
    reportError(error);
    return text;
  }
}
