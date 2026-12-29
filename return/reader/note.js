// Opens one whole note that a project names, and nothing it could lead to.
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { passage } from "../index/notes.js";
import { vouched } from "../index/source.js";

const LARGEST = 512 * 1024;
const kinds = { ".md": "markdown", ".txt": "text" };

/** Whether a path names a Markdown or plain text file inside its folder, with nothing hidden on the way. */
export const plainPath = (path) =>
  typeof path === "string" && !/[\\\p{Cc}]/u.test(path) && Object.hasOwn(kinds, extname(path)) &&
  path.split("/").every((part) => part && !part.startsWith("."));

// Only shapes that are hardly ever anything else, so an ordinary note isn't held back.
const keys = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/, /\bsk-[\w-]{20,}/, /\b[rs]k_(?:live|test)_\w{16,}/, /\bgh[pousr]_\w{30,}/, /\bgithub_pat_\w{30,}/, /\bA(?:KIA|SIA)[A-Z0-9]{16}\b/,
  /\bxox[abprs]-[\w-]{10,}/, /\bAIza[\w-]{35}/, /\btskey-[\w-]{12,}/, /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/, /\bAGE-SECRET-KEY-1\w{20,}/,
];
// Controls, and marks that make words read in another order than they are written.
const unseen = /(?![\n\t])[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;

function bytesOf(root, path) {
  const file = join(realpathSync(root), path);
  // A link inside an approved folder could still lead to a note nobody chose.
  const straight = () => {
    if (realpathSync(file) !== file) throw Error("goes through a link");
  };
  straight();
  const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const found = fstatSync(handle);
    if (!found.isFile()) throw Error("is not a file");
    if (found.size > LARGEST) throw Error("is too large to be a note");
    const bytes = readFileSync(handle);
    straight();
    const now = statSync(file);
    if (now.ino !== found.ino || now.dev !== found.dev) throw Error("changed while it was read");
    return { file, bytes, at: found.mtime };
  } finally {
    closeSync(handle);
  }
}

/** The words as they may be shown. Throws if they aren't plain text, or hold a key. */
export function readable(text) {
  if (text.includes("\0")) throw Error("is not plain text");
  const shown = text.replace(/\r\n?/g, "\n").replace(unseen, "");
  if (keys.some((key) => key.test(shown))) throw Error("seems to hold a key or a password");
  return shown;
}

/** The note's name, kind, day and words. With `committed`, it must be just as it was last committed. */
export function note(root, path, committed) {
  if (!plainPath(path)) throw Error("is not a plain path to a Markdown or text file");
  const { file, bytes, at } = bytesOf(root, path);
  if (committed) vouched(file, bytes);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("is not plain text");
  }
  text = readable(text);
  const kind = kinds[extname(path)];
  // Swedish dates are ISO dates, in local time.
  return { name: (kind === "markdown" && passage(text).title) || basename(path), kind, updated: at.toLocaleDateString("sv-SE"), text };
}
