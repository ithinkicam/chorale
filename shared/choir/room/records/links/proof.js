// Whether a note is a singer's own work, and still the same one. docs/architecture/links.md has the rules.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { credential } from "../../credential.js";

const largest = 500000;

/**
 * A note as it is on the Mac now: where it really is, its text, and a hash of its bytes. Null unless it is an
 * ordinary, readable file outside every private folder. What is hashed is what was read, so nothing can be swapped in between.
 */
export async function noteAt(target, isPrivate) {
  let file;
  try {
    const real = await realpath(target);
    if (await isPrivate(real)) return null;
    file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const found = await file.stat();
    if (!found.isFile() || found.size > largest) return null;
    const bytes = Buffer.alloc(found.size), { bytesRead } = await file.read(bytes, 0, found.size, 0);
    if (bytesRead !== found.size) return null;
    return { real, hash: createHash("sha256").update(bytes).digest("hex"), text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

/** Whether a path in a command is this note. One that starts from an unknown folder has to match as far as it goes. */
async function isSame(path, target, real) {
  const whole = path.replace(/^~(?=\/)/, homedir());
  if (isAbsolute(whole)) return (await realpath(whole).catch(() => null)) === real;
  const known = whole.replace(/^\$(?:\w+|\{\w+\})\//, "").replace(/^(?:\.\/)+/, "");
  return !/[$*?~]|(?:^|\/)\.\.?(?:\/|$)/.test(known) && target.endsWith("/" + known);
}

/** Whether one of the singer's writes, from `writesOf`, put exactly this text in this file. */
export async function isOwnWork({ text, real }, target, writes) {
  let wrote = false;
  for (const { path, text: given } of writes) wrote ||= given === text && (await isSame(path, target, real));
  // Very long words would make the patterns for passwords slow.
  return wrote && !!text.trim() && !text.split(/\s+/).some(({ length }) => length > 1000) && !credential.some((pattern) => pattern.test(text));
}
