import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { clean, isId, newId, stacked, stampFor, timeOf, validAuthorName } from "../../shared/choir/room/store.js";

/** The most characters in one note, and notes on one project. */
export const room = { text: 4000, notes: 500 };
const again = 120000;
export const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Every checkout uses this one folder, which is in none of them. */
export function marginsFolder(env = process.env) {
  const folder = env.CHORALE_MARGINS || join(env.HOME || homedir(), ".local/share/chorale/margins");
  if (!isAbsolute(folder)) throw Error("CHORALE_MARGINS needs a whole path");
  return folder;
}

/** The words as they can be kept, or "". Line breaks stay, and nothing unseen does. */
export function wordsOf(text) {
  if (typeof text !== "string") return "";
  let kept = text;
  // Taking out something unseen can bring two marks together, so it looks again.
  for (let before; before !== kept; ) {
    before = kept;
    kept = kept.normalize("NFC").split(/\r\n|[\n\r\u2028\u2029]/).map(clean).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  return stacked(kept) ? "" : kept;
}
export const tooLong = (text) => [...text].length > room.text;
const validAuthor = (name) => name === "Cami" || validAuthorName(name);

function checked(raw, id) {
  const note = JSON.parse(raw);
  const { v, text, author } = note ?? {};
  if (v !== 1 || note.id !== id || !text || text !== wordsOf(text) || tooLong(text) || !validAuthor(author)) throw Error("is damaged");
  return { id, author, text, at: timeOf(id) };
}

/** Whether it is there. Throws unless it is only for this Mac account. */
async function isPrivate(path) {
  const found = await lstat(path).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (found && (!found.isDirectory() || found.uid !== process.getuid() || found.mode & 0o077)) throw Error("The margins folder isn't private");
  return !!found;
}

async function readFile(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const found = await file.stat();
    if (!found.isFile() || found.size > room.text * 8) throw Error("isn't a note");
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

/** Notes beside each project, a private file for each note, so two writers never meet. */
export function marginStore(root = marginsFolder()) {
  const folderOf = (id) => {
    if (typeof id !== "string" || !ID.test(id)) throw Error("That isn't a project's id");
    return join(root, id);
  };
  async function idsIn(folder) {
    if (!(await isPrivate(root)) || !(await isPrivate(folder))) return [];
    return (await readdir(folder)).filter((n) => n.endsWith(".json") && isId(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort();
  }

  /** A project's notes, oldest first, and how many are there but can't be read. */
  async function read(project) {
    const folder = folderOf(project), notes = [];
    let unread = 0;
    for (const id of await idsIn(folder)) {
      try {
        notes.push(checked(await readFile(join(folder, id + ".json")), id));
      } catch {
        unread++;
      }
    }
    return { notes, unread };
  }

  /** Keeps one more note, and never touches those already there. */
  async function add(project, author, words, now = Date.now()) {
    const folder = folderOf(project), text = wordsOf(words);
    if (!text || tooLong(text) || !validAuthor(author)) throw Error("Those words can't be kept");
    await isPrivate(root);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const ids = await idsIn(folder);
    if (ids.length >= room.notes) throw Object.assign(Error("There is no more room in this margin"), { code: "FULL" });
    const id = newId(stampFor(ids, now)), draft = join(folder, ".tmp-" + randomBytes(8).toString("hex"));
    try {
      await writeFile(draft, JSON.stringify({ v: 1, id, author, text }) + "\n", { mode: 0o600, flag: "wx", flush: true });
      // A link is there whole or not at all, and never replaces a note.
      await link(draft, join(folder, id + ".json"));
    } finally {
      await unlink(draft).catch(() => {});
    }
    return { id, author, text, at: timeOf(id) };
  }

  let last = Promise.resolve();
  /** The same, unless its author just left the same words. A phone that didn't hear back sends them again. */
  function addOnce(project, author, words, now = Date.now()) {
    const work = async () => {
      const text = wordsOf(words);
      const before = (await read(project)).notes.find((note) => note.author === author && note.text === text && now - note.at < again);
      return before ?? add(project, author, words, now);
    };
    return (last = last.then(work, work));
  }
  return { read, add, addOnce };
}
