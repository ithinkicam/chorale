// The passages Cami keeps. docs/architecture/music-stand.md says who may see them.
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { credential } from "../credential.js";
import { drop, idsIn, save, textIn } from "./files.js";

/** The most characters in one passage, and passages in one place. */
export const room = { text: 4000, own: 200, choir: 500 };
export const ID = /^[a-f0-9]{32}$/;
const mostBytes = 40000;

export function bookmarksFolder(env = process.env) {
  const folder = env.CHORALE_BOOKMARKS || join(env.HOME || homedir(), ".local/share/chorale/bookmarks");
  if (!isAbsolute(folder)) throw Error("CHORALE_BOOKMARKS needs a whole path");
  return folder;
}

const refusal = (code) => Object.assign(Error("That can’t be kept"), { code });
const named = (words) => createHash("sha256").update(words).digest("hex");
const isTime = Number.isSafeInteger;

/** The words exactly as selected, or a refusal that says why not. */
export function checkText(text) {
  if (typeof text !== "string" || !text.trim() || !text.isWellFormed() || /(?![\n\t])\p{Cc}/u.test(text)) throw refusal("WORDS");
  if ([...text].length > room.text) throw refusal("LONG");
  if (credential.some((pattern) => pattern.test(text))) throw refusal("SECRET");
}

export function checkSource({ source, start, end }) {
  const inside = isTime(start) && isTime(end) && start >= 0 && end > start;
  if (typeof source !== "string" || !source || source.length > 200 || !inside) throw refusal("WORDS");
}

function sharedFrom(raw, id) {
  const { v, text, at } = JSON.parse(raw);
  checkText(text);
  if (v !== 1 || !isTime(at)) throw Error("Damaged");
  return { id, text, at };
}

function ownFrom(raw, id) {
  const { source, start, end, shared, sharing, ...rest } = JSON.parse(raw);
  checkSource({ source, start, end });
  for (const other of [shared, sharing]) if (other !== undefined && !ID.test(other)) throw Error("Damaged");
  return { ...sharedFrom(JSON.stringify(rest), id), source, start, end, shared, sharing };
}

/**
 * A private file for each bookmark. Those in one conversation are found only by
 * its session. A shared one is a second file that holds the words and the time,
 * under an ID that says nothing about where they came from.
 */
export function bookmarkStore(root = bookmarksFolder()) {
  const choirFolder = join(root, "choir");
  const ownFolder = (session) => {
    if (typeof session !== "string" || !session) throw Error("Whose conversation isn’t known");
    return join(root, "own", named(session));
  };
  const at = (folder, id) => {
    if (!ID.test(id)) throw refusal("WORDS");
    return join(folder, id + ".json");
  };

  async function readAll(folder, parse) {
    const kept = [];
    let unread = 0;
    for (const id of await idsIn(root, folder, ID)) {
      try {
        const raw = await textIn(at(folder, id), mostBytes);
        if (raw !== null) kept.push(parse(raw, id));
      } catch {
        unread++;
      }
    }
    return { kept: kept.sort((a, b) => a.at - b.at), unread };
  }

  /** One conversation's bookmarks and everyone's, oldest first. */
  async function read(session) {
    const [mine, everyone] = [await readAll(ownFolder(session), ownFrom), await readAll(choirFolder, sharedFrom)];
    const there = new Set(await idsIn(root, choirFolder, ID));
    // A shared one that was taken down from somewhere else has gone from here too.
    const own = mine.kept
      .filter(({ shared }) => !shared || there.has(shared))
      // Sharing that stopped part way counts only if the words got there.
      .map(({ sharing, shared = there.has(sharing) ? sharing : undefined, ...one }) => ({ ...one, shared }));
    return { own, choir: everyone.kept, unread: mine.unread + everyone.unread };
  }

  async function keep(session, { source, start, end, text, choir = false }, now = Date.now()) {
    checkSource({ source, start, end });
    checkText(text);
    const folder = ownFolder(session), id = named(JSON.stringify([source, start, end])).slice(0, 32);
    const { own } = await read(session);
    const before = own.find((one) => one.id === id);
    // The same passage sent twice is kept once, and never goes back to private by itself.
    if (before?.shared || (before && !choir)) return id;
    if (!before && own.length >= room.own) throw refusal("FULL");
    const one = { v: 1, source, start, end, text, at: before?.at ?? now }, path = at(folder, id);
    if (!choir) return (await save(root, path, one), id);
    if ((await idsIn(root, choirFolder, ID)).length >= room.choir) throw refusal("FULL");
    // Its own file says so first, so words never reach the choir without a way back to take them down.
    const shared = randomBytes(16).toString("hex");
    await save(root, path, { ...one, sharing: shared });
    try {
      await save(root, at(choirFolder, shared), { v: 1, text, at: now });
    } catch (error) {
      await (before ? save(root, path, one) : drop(path));
      throw error;
    }
    await save(root, path, { ...one, shared });
    return id;
  }

  async function remove(session, id) {
    const path = at(ownFolder(session), id);
    const { shared } = (await read(session)).own.find((one) => one.id === id) ?? {};
    if (shared) await drop(at(choirFolder, shared));
    await drop(path);
  }

  const takeDown = (id) => drop(at(choirFolder, id));

  let last = Promise.resolve();
  const inTurn = (work) => (...args) => (last = last.then(() => work(...args), () => work(...args)));
  return { read, keep: inTurn(keep), remove: inTurn(remove), takeDown: inTurn(takeDown) };
}
