import { wordsIn } from "../../place.js";
// A passage is a range of characters in one message's words, as `wordsIn` counts them.
const blockParts = "li, .para, .heading, blockquote, code.block, td, th, p, [data-turn]";
const cells = "td, th";
/** Whether a line break stands between this node and the words before it. */
function afterBreak(node, block) {
  let at = node;
  while (at !== block && !at.previousSibling) at = at.parentElement;
  return at !== block && at.previousSibling.nodeName === "BR";
}
function between(node, last) {
  if (!last) return "";
  const block = node.parentElement.closest(blockParts), was = last.parentElement.closest(blockParts);
  if (block !== was) return block.matches(cells) && was.closest("tr") === block.closest("tr") ? "\t" : "\n";
  return afterBreak(node, block) ? "\n" : "";
}
/** The part of one message inside a range, with the line breaks it shows. Null for no words. */
export function passageOf(row, range) {
  let before = 0, start = null, end = 0, text = "", last = null;
  for (const node of wordsIn(row)) {
    if (range.intersectsNode(node) && !node.parentElement.closest(".pictures")) {
      let from = node === range.startContainer ? range.startOffset : 0, to = node === range.endContainer ? range.endOffset : node.length;
      if (start === null) from += /^\s*/.exec(node.data.slice(from, to))[0].length;
      if (from < to) {
        start ??= before + from;
        const gap = between(node, last);
        text += (gap === "\n" && text.endsWith("\n") ? "" : gap) + node.data.slice(from, to);
        // Spaces at the end are left out of both the words and the range.
        const words = node.data.slice(from, to).trimEnd();
        if (words) end = before + from + words.length;
        last = node;
      }
    }
    before += node.length;
  }
  return end ? { start, end, text: text.trimEnd() } : null;
}
function wholeOf(row) {
  const range = document.createRange();
  range.selectNodeContents(row);
  return passageOf(row, range);
}
/** Where a kept passage is in a message, or null if the message reads differently now. */
export function rangeOf(row, { start, end, text }) {
  const range = document.createRange();
  let before = 0;
  for (const node of wordsIn(row)) {
    const after = before + node.length;
    if (start >= before && start < after) range.setStart(node, start - before);
    if (end > before && end <= after) {
      range.setEnd(node, end - before);
      return passageOf(row, range)?.text === text ? range : null;
    }
    before = after;
  }
  return null;
}
const messageRows = "article > p, article > details > p";
/** The message and passage selected on the page, when they are all in one message. */
function selectedIn(main) {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(main)) return null;
  const found = [...main.querySelectorAll(messageRows)]
    .filter((row) => range.intersectsNode(row))
    .map((row) => ({ row, passage: passageOf(row, range) }))
    .filter(({ passage }) => passage);
  return found.length === 1 ? found[0] : null;
}
/** Marks a passage without changing the page under it. The whole message if it can't. */
export function showPassage(row, range) {
  clearPassage();
  if (range && globalThis.Highlight) CSS.highlights.set("kept", new Highlight(range));
  else row.classList.add("found");
}
export function clearPassage() {
  globalThis.CSS?.highlights?.delete("kept");
  document.querySelector(".found")?.classList.remove("found");
}
