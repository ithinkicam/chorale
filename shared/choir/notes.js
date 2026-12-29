import { seatOf } from "./people.js";

const opening = /^[ \t]*<hc((?:[ \t][^\n>]*)?)>/gm;
const closing = "</hc>";

/**
 * Splits a prompt into what Cami wrote and what other agents sent. Herdr puts
 * a tag around text one terminal types into another, and around its own
 * notices, which are left out. It doesn't escape the text, so a message runs to
 * the last closing tag before the next one opens.
 */
export function readNotes(text) {
  const items = [];
  const you = (words) => {
    if (words.trim()) items.push({ role: "you", text: words.trim() });
  };
  const tags = [...text.matchAll(opening)];
  let done = 0;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    const start = tag.index + tag[0].length;
    const first = text.indexOf(closing, start);
    if (first < 0) break;
    // A tag that opens before this one closes is quoted inside it.
    while (i + 1 < tags.length && tags[i + 1].index < first) i++;
    const next = tags[i + 1]?.index ?? text.length;
    const end = text.lastIndexOf(closing, next - 1);
    you(text.slice(done, tag.index));
    const from = /(?:^|\s)from="(.*?)"(?=\s+[\w-]+="|\s*$)/.exec(tag[1])?.[1].trim();
    const words = text.slice(start, end).trim();
    if (from && words) items.push({ role: "note", from, text: words });
    done = end + closing.length;
  }
  you(text.slice(done));
  return items;
}

/**
 * Who sent it: "t7 review" is a terminal address, then its name if it has one.
 * A message sent `at` a time before the address's agent arrived isn't theirs.
 */
export function noteName(from, saved, at) {
  const [address, ...rest] = from.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().split(/\s+/);
  const held = seatOf(saved, address);
  const seat = at < held?.since ? null : held?.name;
  const name = [seat, rest.join(" ")]
    .map((n) => (typeof n === "string" ? n.trim() : ""))
    .find((n) => n && n.toLowerCase() !== "cami");
  return (name || "Agent " + address).slice(0, 40);
}

/** Messages with the same speaker sit under one byline. */
export const speaker = (item) =>
  item.role === "you" || item.role === "stop"
    ? item.role
    : item.role === "note"
      ? "note " + item.from
      : "agent";
