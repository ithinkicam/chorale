// Finds the links in a singer's message that are worth finding again. docs/architecture/links.md has the rules.
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";
import { parseMarkdown } from "@tanstack/markdown";
import { autolinksExtension } from "@tanstack/markdown/extensions/autolinks";
import { credential } from "../../credential.js";
import { namesPrivateFolder } from "../../left.js";

const most = { links: 50, target: 2000, words: 200 };
const readable = new Set([".md", ".txt", ".html", ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg"]);
const secretNames = new Set("access accesskey apikey auth authkey authorization authtoken code credential credentials expires invite jsessionid jwt key otp passcode passwd password pin policy pwd rlkey secret session sessionid sid sig signature signed ticket token".split(" "));
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const commit = /^(?:commits?|blob|tree|raw)$/;
const unseen = /[\p{Cc}\p{Cf}]/u;

/** Words with every layer of %20 and the like taken off, or null when there is no end to it. */
function plain(words) {
  for (let i = 0; i < 5; i++) {
    let next;
    try {
      next = decodeURIComponent(words);
    } catch {
      return words;
    }
    if (next === words) return words;
    words = next;
  }
  return null;
}
/** Whether words look made to be hard to guess, so that an address with them may be a key by itself. It can't be sure. */
function unguessable(words) {
  if (uuid.test(words)) return false;
  const runs = words.split(/[^A-Za-z0-9]+/);
  if (runs.some((run) => (run.length >= 20 && /\d/.test(run) && /[a-z]/i.test(run)) || run.length >= 36)) return true;
  // Short runs that jump between capitals, small letters and digits more than words do.
  const odd = runs.filter((run) => run.length > 3 && /[a-z]\d|\d[a-z]+\d|\d[A-Z]|[a-z][A-Z]+[a-z]*[A-Z]/.test(run));
  return odd.join("").length >= 16;
}
const secretName = (name) => {
  const parts = name.replace(/([a-z])(?=[A-Z])/g, "$1-").toLowerCase().split(/[^a-z]+/);
  return parts.some((part) => secretNames.has(part)) || secretNames.has(parts.join("")) || /^x-(?:amz|goog)-/i.test(name);
};
/** An address inside another has the same rules. */
const secretInside = (words) => /^https?:/i.test(words) && (!URL.canParse(words) || holdsSecret(new URL(words)));
function secretPath(path) {
  const pieces = path.split("/").map(plain);
  return pieces.some((piece, i) => {
    if (piece === null) return true;
    if (/^[0-9a-f]{40}$/.test(piece) && commit.test(pieces[i - 1])) return false;
    return unguessable(piece) || secretInside(piece) || (uuid.test(piece) && secretNames.has(pieces[i - 1]));
  });
}
function holdsSecret(url) {
  const whole = plain(url.href);
  if (whole === null || url.username || url.password || unseen.test(whole) || credential.some((pattern) => pattern.test(whole))) return true;
  if (unguessable(url.hostname) || secretPath(url.pathname)) return true;
  return [...url.searchParams, ...new URLSearchParams(url.hash.slice(1))].some(([given, value]) => {
    const name = plain(given), words = plain(value);
    return name === null || words === null || secretName(name) || unguessable(name) || unguessable(words) || secretInside(words);
  });
}

function web(target, ours) {
  if (!URL.canParse(target)) return null;
  const url = new URL(target), here = ours.includes(url.host);
  if (url.protocol !== "https:" || holdsSecret(url)) return null;
  // A page of ours can name a file it shows.
  if (here && url.href.split(/[?#&=]/).some((piece) => namesPrivateFolder(plain(piece)))) return null;
  return { target: url.href, made: here || (url.hostname === "claude.ai" && /^\/(?:code\/|public\/)?artifacts?\//.test(url.pathname)) };
}
function file(target, folder) {
  const path = plain(target)?.replace(/(?::\d+){1,2}$|#[^/]*$/, "");
  if (!path || unseen.test(path) || /^[a-z][\w+.-]*:/i.test(path) || !readable.has(extname(path).toLowerCase()) || credential.some((pattern) => pattern.test(path))) return null;
  const whole = /^~\//.test(path) ? join(homedir(), path.slice(2)) : path;
  return isAbsolute(whole) || folder ? { target: resolve(folder || "/", whole), made: true } : null;
}

const wordsOf = (node) => node.value ?? node.alt ?? (node.children ?? []).map(wordsOf).join("");
/** Every node, wherever a paragraph, list or table keeps it. */
function* within(node) {
  if (Array.isArray(node)) for (const one of node) yield* within(one);
  else if (node && typeof node === "object") {
    yield node;
    for (const inside of Object.values(node)) if (typeof inside === "object") yield* within(inside);
  }
}
function written(node) {
  if (node.type === "link") return node.href;
  if (node.type === "image") return node.src;
  // A file is often named as code. A bare name is too often only talked about.
  return node.type === "inlineCode" && /\//.test(node.value) && !/\s/.test(node.value) ? node.value : null;
}

/** The links in `text`, each once. `folder` is where the singer works, and `ours` the hosts whose pages are made here. */
export function linksIn(text, { folder, ours = [] } = {}) {
  const found = new Map();
  for (const node of within(parseMarkdown(text, { extensions: [autolinksExtension()] }))) {
    const target = written(node);
    if (typeof target !== "string" || !target || target.length > most.target || unseen.test(target)) continue;
    const one = /^https?:/i.test(target) ? web(target, ours) : file(target, folder);
    if (!one || found.has(one.target) || found.size >= most.links) continue;
    // Cut before they are checked, because some of the patterns for passwords are slow on very long words.
    const words = wordsOf(node).slice(0, 2000).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
    const safe = words && words !== target && !unguessable(words) && !credential.some((pattern) => pattern.test(words));
    found.set(one.target, { ...one, words: safe ? [...words].slice(0, most.words).join("") : "" });
  }
  return [...found.values()];
}
