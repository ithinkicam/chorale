import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isUuid } from "./history.js";

/** Limits for Lyra's durable, user-curated memory. */
export const memoryRoom = { records: 20, bytes: 320 };

export const isMemoryText = (text) =>
  typeof text === "string" &&
  !!text.trim() &&
  !text.includes("\0") &&
  text.isWellFormed() &&
  Buffer.byteLength(text) <= memoryRoom.bytes;

const queues = new Map();

function serialize(key, task) {
  const prev = queues.get(key) ?? Promise.resolve();
  const result = prev.then(task, task);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, tail);
  return result.finally(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
}

const isRecord = (entry) =>
  entry !== null &&
  typeof entry === "object" &&
  !Array.isArray(entry) &&
  Object.keys(entry).length === 2 &&
  Object.hasOwn(entry, "id") &&
  Object.hasOwn(entry, "text") &&
  isUuid(entry.id) &&
  isMemoryText(entry.text);

function parseRecords(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Error("Lyra's memory is damaged");
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length !== 1 ||
    !Object.hasOwn(parsed, "records")
  ) {
    throw Error("Lyra's memory is damaged");
  }
  const { records } = parsed;
  if (
    !Array.isArray(records) ||
    records.length > memoryRoom.records ||
    !records.every(isRecord)
  ) {
    throw Error("Lyra's memory is damaged");
  }
  if (new Set(records.map((r) => r.id)).size !== records.length) {
    throw Error("Lyra's memory is damaged");
  }
  if (new Set(records.map((r) => r.text)).size !== records.length) {
    throw Error("Lyra's memory is damaged");
  }
  return records.map(({ id, text }) => ({ id, text }));
}

/** Whether the path exists and only this Mac account can open it, without following links. */
async function isPrivate(path, kind) {
  let found;
  try {
    found = await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (!found[kind]() || found.uid !== process.getuid() || found.mode & 0o077) {
    throw Error("Lyra's memory isn't private");
  }
  return true;
}

async function readPrivateFile(file) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code === "ELOOP") throw Error("Lyra's memory isn't private");
    throw error;
  }
  try {
    const found = await handle.stat();
    if (!found.isFile() || found.uid !== process.getuid() || found.mode & 0o077) {
      throw Error("Lyra's memory isn't private");
    }
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

async function writeRecords(folder, file, records) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await isPrivate(folder, "isDirectory"))) {
    throw Error("Lyra's memory isn't private");
  }
  await isPrivate(file, "isFile");
  const next = file + "." + randomUUID();
  const body = JSON.stringify({ records }, null, 1) + "\n";
  try {
    await writeFile(next, body, { mode: 0o600, flag: "wx", flush: true });
    await rename(next, file);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}

/** Cami's explicit, user-curated memory for Lyra, in a private file separate from history. */
export function lyraMemory(
  folder = process.env.CHORALE_LYRA || join(homedir(), ".local/share/chorale/lyra"),
) {
  if (typeof folder !== "string" || !folder.trim()) {
    throw Error("Lyra's memory folder isn't valid");
  }
  const file = join(folder, "memory.json");
  const lockKey = resolve(folder);

  async function read() {
    if (!(await isPrivate(folder, "isDirectory"))) return [];
    const raw = await readPrivateFile(file);
    if (raw === null) return [];
    return parseRecords(raw);
  }

  async function list() {
    return read();
  }

  async function remember(text) {
    if (!isMemoryText(text)) throw Error("Those words can't be kept");
    return serialize(lockKey, async () => {
      const records = await read();
      const existing = records.find((record) => record.text === text);
      if (existing) return { id: existing.id, text: existing.text };
      if (records.length >= memoryRoom.records) {
        throw Error("Lyra's memory is full");
      }
      const created = { id: randomUUID(), text };
      records.push(created);
      await writeRecords(folder, file, records);
      return { id: created.id, text: created.text };
    });
  }

  async function forget(id) {
    if (!isUuid(id)) throw Error("That memory id isn't valid");
    return serialize(lockKey, async () => {
      const records = await read();
      const index = records.findIndex((record) => record.id === id);
      if (index === -1) return false;
      records.splice(index, 1);
      await writeRecords(folder, file, records);
      return true;
    });
  }

  return { list, remember, forget };
}
