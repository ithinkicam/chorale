// The composer's own files in a folder of their own, with stand-ins for Herdr.
import { readFileSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { temporary } from "../tests/tidy/temporary.js";

const source = readFileSync(new URL("../scripts/stage-choir.js", import.meta.url), "utf8");
const files = [...source.matchAll(/"((?:shared|native)\/[\w/-]+\.js)"/g)].map((m) => m[1])
  .filter((file) => /^shared|^native\/(composer|aloud|noticing)/.test(file)).concat("native/composer/main.js");

export async function folderWith(herdr, extra = {}, kit = null) {
  const folder = temporary("chorale-composer");
  for (const file of files) {
    let text = await readFile(new URL("../" + file, import.meta.url), "utf8");
    text = text.replaceAll('from "herdr"', 'from "./herdr.js"');
    if (kit) text = text.replace(/from "gpui-(?:kit|base)"/g, 'from "./kit.js"');
    await writeFile(join(folder, file === "native/composer/main.js" ? "composer.js" : basename(file)), text);
  }
  await copyFile(new URL("../vendor/marked/marked.umd.js", import.meta.url), join(folder, "marked.umd.js"));
  // Nobody sees the window, unless a check says so.
  if (!/\bwindow\b/.test(herdr)) herdr += "\nexport const window = () => null;";
  await writeFile(join(folder, "herdr.js"), herdr);
  if (kit) await writeFile(join(folder, "kit.js"), kit);
  for (const [name, text] of Object.entries(extra)) await writeFile(join(folder, name), text);
  return folder;
}
// Just enough of Herdr's kit to press what the composer draws.
export const kit = `
const element = (kind) => {
  // The last value given to each style, for a check that works out heights.
  const el = { kind, name: "", words: "", kids: [], clicks: null, keys: null, set: {} };
  return new Proxy(el, { get(_t, key, self) {
    if (key in el) return el[key];
    if (key === "child") return (kid) => (el.kids.push(kid), self);
    if (key === "children") return (kids) => (el.kids.push(...kids), self);
    if (key === "when") return (on, then) => (on ? then(self) : self);
    if (key === "on_click") return (press) => ((el.clicks = press), self);
    if (key === "on_key_down") return (press) => ((el.keys = press), self);
    if (key === "id") return (id) => ((el.name = id), self);
    if (typeof key === "symbol" || key === "then") return undefined;
    return (value = true) => ((el.set[key] = value), self);
  } });
};
const written = (_id, words) => { const el = element("text"); el.words = words; return el; };
const named = (kind) => ({ new: (id) => { const el = element(kind); return typeof id === "string" ? el.id(id) : el; } });
export const [div, h_flex, v_flex, image, svg] = ["div", "h_flex", "v_flex", "image", "svg"].map((kind) => () => element(kind));
export const [Textarea, Button] = ["Textarea", "Button"].map(named);
export const TextView = { markdown: written, html: written };
export class View {}
export const ScrollHandle = { new: () => {
  const frame = { y: 0, viewport: 0, content: 0, wanted: null };
  return { frame, viewport_size: () => ({ height: frame.viewport }), offset: () => ({ y: frame.y }), content_size: () => ({ height: frame.content }), scroll_to_item: (i) => (frame.wanted = i) };
} };
export const TextareaState = { new: () => {
  let value = "", at = 0;
  const on = {};
  const box = {
    cx: { notify() {} },
    value: () => value, focus() {}, blur() {}, on: (name, act) => (on[name] = act),
    selected_range: () => ({ start: at, end: at }), set_selected_range: ({ end }) => (at = end),
    set_value(next) { value = next; at = next.length; on.change?.({}, box.cx); },
    // As Herdr does it: the new line goes in first, then comes the submit.
    enter(cx, secondary) { box.cx = cx; box.set_value(value + "\\n"); on.submit({ secondary }, cx); },
  };
  return box;
} };`;
