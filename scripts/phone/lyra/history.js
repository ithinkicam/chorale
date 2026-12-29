import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The most bytes one message may hold. */
export const longest = { user: 1200, assistant: 16000 };
/** The most that is kept. Past either, the oldest message and its answer go together. */
export const room = { messages: 200, bytes: 500000 };

export const isUuid = (id) =>
  typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const isWords = (role, text) =>
  typeof text === "string" && !!text.trim() && !text.includes("\0") && text.isWellFormed() && Buffer.byteLength(text) <= longest[role];

/** Whole pairs only: what she was told, then what she said. */
const sound = (messages) =>
  Array.isArray(messages) &&
  messages.length % 2 === 0 &&
  messages.every((m, i) => m?.role === (i % 2 ? "assistant" : "user") && isWords(m.role, m.text) && isUuid(m.id)) &&
  new Set(messages.map((m) => m.id)).size === messages.length;

/** Whether it is there, and only this Mac account can open it. */
async function isPrivate(path, kind) {
  let found;
  try {
    found = await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (!found[kind]() || found.uid !== process.getuid() || found.mode & 0o077) throw Error("Lyra's history isn't private");
  return true;
}

/** Cami's conversation with Lyra, in a private file of its own. */
export function lyraHistory(folder = process.env.CHORALE_LYRA || join(homedir(), ".local/share/chorale/lyra")) {
  const file = join(folder, "history.json");
  // Anything wrong with the file stops here, so it is never written over.
  async function read() {
    if (!(await isPrivate(folder, "isDirectory")) || !(await isPrivate(file, "isFile"))) return [];
    const { messages } = JSON.parse(await readFile(file, "utf8"));
    if (!sound(messages)) throw Error("Lyra's history is damaged");
    return messages.map(({ role, text, id }) => ({ role, text, id }));
  }
  /** Everything kept once `pair` is added, or null if `after` is no longer the latest. */
  async function add(pair, after) {
    const messages = await read();
    if ((messages.at(-1)?.id ?? null) !== after) return null;
    messages.push(...pair);
    if (!sound(messages)) throw Error("Those words can't be kept");
    const written = () => JSON.stringify({ messages }, null, 1) + "\n";
    while (messages.length > room.messages || Buffer.byteLength(written()) > room.bytes) messages.splice(0, 2);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await isPrivate(folder, "isDirectory");
    const next = file + "." + randomUUID();
    try {
      await writeFile(next, written(), { mode: 0o600, flag: "wx", flush: true });
      await rename(next, file);
    } catch (error) {
      await rm(next, { force: true });
      throw error;
    }
    return messages;
  }
  return { read, add };
}
