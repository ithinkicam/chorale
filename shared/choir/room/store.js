import { expressions } from "../portraits.js";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  link,
  mkdir,
  open,
  readdir,
  rename,
  stat,
  lstat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { validPerson } from "../people.js";
import { verifyCamiNote } from "./cami.js";

// Text is measured as a person sees it. The rest, and textPoints, in code points.
export const limits = {
  text: 240,
  textPoints: 480,
  to: 24,
  project: 40,
  name: 40,
  links: 3,
  link: 300,
  allLinks: 480,
  // Stacked marks could otherwise make one character of any length.
  cluster: 16,
  file: 16000,
};
export const apps = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};
export const window = 5 * 60000;
// A note can be linked into place a moment after one stamped later.
export const late = 60000;
const ahead = 10 * 60000;
const abandoned = 3600000;

export const roomFolder = (env = process.env) =>
  resolve(
    env.CHORALE_ROOM || join(env.HOME || homedir(), ".local/share/chorale/room"),
  );

const segmenter = new Intl.Segmenter();
const clusters = (text) => [...segmenter.segment(text)].map((s) => s.segment);
export const length = (text) => clusters(text).length;
export const points = (text) => [...text].length;
export const stacked = (text) =>
  clusters(text).some((c) => points(c) > limits.cluster);

const escapes =
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[ -/]*[0-~])?/g;
const breaks = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;
const hidden =
  /(?![\u200c\u200d\ufe0f])[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;
const blank = /^[\p{Z}\p{M}\u2800\u200c\u200d]*$/u;
// The scripts that shape letters differently around a joiner.
const joining = new RegExp(
  "[" +
    "Arabic Syriac Nko Mongolian Devanagari Bengali Gurmukhi Gujarati Oriya Tamil Telugu Kannada Malayalam Sinhala Myanmar Khmer"
      .split(" ")
      .map((script) => `\\p{Script_Extensions=${script}}`)
      .join("") +
    "]",
  "u",
);
const pictured = /(?:\p{Extended_Pictographic}\ufe0f?|\p{Emoji_Modifier})$/u;

function useful(mark, before, after = "") {
  if (mark === "\ufe0f") {
    const base = [...before].at(-1) ?? "";
    if (/[0-9#*]/.test(base)) return after === "\u20e3";
    return /\p{Emoji}/u.test(base) && !/\p{Emoji_Presentation}/u.test(base);
  }
  if (joining.test([...before].at(-1) ?? "") && joining.test(after))
    return true;
  return (
    mark === "\u200d" &&
    pictured.test(before) &&
    /\p{Extended_Pictographic}/u.test(after)
  );
}

// Anything unseen could carry words past Cami to a model.
export function clean(text) {
  const all = [...text.replace(escapes, "").replace(breaks, " ").replace(hidden, "")];
  let out = "";
  all.forEach((c, i) => {
    if (!/[\u200c\u200d\ufe0f]/.test(c) || useful(c, out.slice(-4), all[i + 1]))
      out += c;
  });
  out = out.trim();
  return blank.test(out) ? "" : out;
}

const tidy = (value) =>
  typeof value === "string" &&
  value !== "" &&
  value === clean(value) &&
  !stacked(value);

const confusables = {
  "\u0430": "a", "\u0432": "b", "\u0435": "e", "\u043a": "k", "\u043c": "m",
  "\u043d": "h", "\u043e": "o", "\u0440": "p", "\u0441": "c", "\u0442": "t",
  "\u0443": "y", "\u0445": "x", "\u0456": "i", "\u0457": "i", "\u0458": "j",
  "\u0455": "s", "\u04bb": "h", "\u0501": "d", "\u051b": "q", "\u051d": "w",
  "\u03b1": "a", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k", "\u03bc": "m",
  "\u03bd": "v", "\u03bf": "o", "\u03c1": "p", "\u03c2": "c", "\u03c5": "u",
  "\u03c7": "x", "\u03f2": "c", "\u0131": "i", "\u0269": "i",
  "\u0251": "a", "\u1d00": "a", "\u1d04": "c", "\u1d0d": "m", "\u026a": "i",
};
const fold = (value) =>
  [...value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()]
    .map((ch) => confusables[ch] ?? ch)
    .join("");
const mixedScript = (value) =>
  /\p{Script=Latin}/u.test(value) &&
  /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(value);
const namesCami = (value) => fold(value).includes("cami");
// Names and projects sit in bylines, so neither can hold words or speak for her.
export const validTo = (value) =>
  tidy(value) &&
  points(value) <= limits.to &&
  /^[\p{L}\p{M}\p{N}._'-]+$/u.test(value) &&
  !mixedScript(value) &&
  (value === "Cami" || !namesCami(value));
export const validProject = (value) =>
  tidy(value) &&
  points(value) <= limits.project &&
  /^[\p{L}\p{M}\p{N}._-]+$/u.test(value) &&
  !mixedScript(value) &&
  !namesCami(value);
export const validAuthorName = (value) =>
  tidy(value) &&
  points(value) <= limits.name &&
  !/[·•∙⋅・‧|[\]]|(?! )\p{Z}| {2}/u.test(value) &&
  // "Kit, answering June" is a byline's own words.
  !/[,\u060c\u201a\u3001]|answering/iu.test(value.normalize("NFKC")) &&
  !mixedScript(value) &&
  !namesCami(value);
export const validLinks = (links) =>
  Array.isArray(links) &&
  links.length <= limits.links &&
  links.every((l) => tidy(l) && points(l) <= limits.link) &&
  links.reduce((sum, l) => sum + points(l), 0) <= limits.allLinks;

const stem = /^\d{13}-[0-9a-f]{12}$/;
export const isId = (value) => typeof value === "string" && stem.test(value);
export const newId = (at) =>
  String(at).padStart(13, "0") + "-" + randomBytes(6).toString("hex");
export const shortId = (id) => id.slice(14, 20);
export const timeOf = (id) => Number(id.slice(0, 13));

const noFace = {
  skin: 0,
  hair: 0,
  style: 0,
  glasses: false,
  beard: false,
  moustache: false,
};

function readAuthor(a, note, camiPub, hasExpression) {
  if (
    !a ||
    typeof a.verified !== "boolean" ||
    typeof a.name !== "string" ||
    !(a.app === null || Object.hasOwn(apps, a.app)) ||
    !(a.session === null || typeof a.session === "string")
  )
    return null;
  const { name, face, app, session, verified, cami } = a;
  if (cami === true || name === "Cami" || namesCami(name)) {
    if (
      cami === true &&
      name === "Cami" &&
      verified === true &&
      app === null &&
      session === null &&
      face === null &&
      !hasExpression &&
      verifyCamiNote(note, camiPub)
    )
      return {
        name: "Cami",
        face: null,
        app: null,
        session: null,
        verified: true,
        cami: true,
      };
    return {
      name: apps[app] ?? "Agent",
      face: null,
      app,
      session,
      verified: false,
    };
  }
  if (!validAuthorName(name))
    return {
      name: apps[app] ?? "Agent",
      face: null,
      app,
      session,
      verified: false,
    };
  if (face !== null && !validPerson({ name: "Agent", face: face || {} }))
    return null;
  // Without a known program, only a signed Cami note counts as verified.
  return { name, face, app, session, verified: app === null ? false : verified };
}

export function validNote(note, id, camiPub = null) {
  if (note?.v !== 1 || note.id !== id || note.at !== timeOf(id)) return null;
  if (typeof note.text !== "string" || !Array.isArray(note.links)) return null;
  if (!note.links.every((l) => typeof l === "string")) return null;
  const text = clean(note.text);
  const links = note.links.map(clean).filter(Boolean);
  if (
    !tidy(text) ||
    length(text) > limits.text ||
    points(text) > limits.textPoints ||
    !validLinks(links)
  )
    return null;
  const normalized = {
    v: 1,
    id,
    at: note.at,
    ...(expressions.includes(note.expression) && { expression: note.expression }),
    text,
    to: validTo(note.to) ? note.to : null,
    project: validProject(note.project) ? note.project : null,
    ...(isId(note.re) && note.re !== id && { re: note.re }),
    links,
  };
  const author = readAuthor(
    note.author,
    { ...normalized, author: note.author },
    camiPub,
    note.expression !== undefined,
  );
  if (!author) return null;
  return {
    ...normalized,
    ...(author.cami && { expression: undefined }),
    author,
  };
}

/** Every note's ID, oldest first. A room nobody has used is empty. */
export async function noteIds(root) {
  let names;
  try {
    names = await readdir(join(root, "notes"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((n) => n.endsWith(".json") && isId(n.slice(0, -5)))
    .map((n) => n.slice(0, -5))
    .sort();
}

async function readSmall(path, most = limits.file) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const found = await file.stat();
    if (!found.isFile() || found.size > most) return null;
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}

const notePath = (root, id) => join(root, "notes", id + ".json");

// These say nothing about the note itself, so it can be read another time.
const passing = new Set(
  "EAGAIN EBUSY EDEADLK EINTR EIO EMFILE ENFILE ENOMEM ESTALE ETIMEDOUT".split(" "),
);

/** The note, or null if there is none to show. Throws if it may be there later. */
export async function readNote(root, id, camiPub = null) {
  try {
    return validNote(JSON.parse(await readSmall(notePath(root, id))), id, camiPub);
  } catch (error) {
    if (passing.has(error.code)) throw error;
    return null;
  }
}

/**
 * The ID and author of the note this one answers, both null once that note is
 * gone. Undefined if it answers none. Throws if it can't be told yet.
 */
export async function answered(root, { re }, held = [], camiPub = null) {
  if (!re) return undefined;
  const other = held.find((n) => n.id === re) ?? (await readNote(root, re, camiPub));
  if (!other) return { id: null, name: null };
  const { name, app, verified } = other.author;
  return { id: re, name: verified ? name : apps[app] ?? "Agent" };
}

/** The last `most` wanted notes among `ids`, opening no more than that takes. */
export async function newestNotes(root, ids, { most, wanted = () => true, camiPub = null }) {
  const notes = [],
    missed = [];
  for (let i = ids.length - 1; i >= 0 && notes.length < most; i--) {
    try {
      const note = await readNote(root, ids[i], camiPub);
      if (note && wanted(note)) notes.push(note);
    } catch {
      missed.push(ids[i]);
    }
  }
  return { notes: notes.reverse(), missed };
}

// Only ever takes access away, so a folder made read-only stays that way.
async function privateDir(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const { mode } = await stat(path);
  if (mode & 0o077) await chmod(path, mode & 0o700);
}

const scratch = (dir) => join(dir, ".tmp-" + randomBytes(8).toString("hex"));

// A writer that was killed leaves its draft. No live one is this old.
async function sweep(dir, now) {
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.startsWith(".tmp-")) continue;
    const path = join(dir, name);
    const found = await lstat(path).catch(() => null);
    if (found && now - found.mtimeMs > abandoned)
      await unlink(path).catch(() => {});
  }
}

// Linking fails if the name is taken, and never shows half a file.
async function publish(dir, name, body) {
  const draft = scratch(dir);
  try {
    await writeFile(draft, body, { mode: 0o600, flag: "wx" });
    await link(draft, join(dir, name));
  } finally {
    await unlink(draft).catch(() => {});
  }
}

export async function writeNote(root, note) {
  await privateDir(root);
  const dir = join(root, "notes");
  await privateDir(dir);
  for (const folder of ["notes", "posts", "cursors"])
    await sweep(join(root, folder), note.at);
  await publish(dir, note.id + ".json", JSON.stringify(note));
}

/** When to stamp a new note, so it doesn't sort before one already there. */
export function stampFor(ids, now) {
  const newest = ids.length ? timeOf(ids.at(-1)) : 0;
  return newest >= now && newest - now < ahead ? newest + 1 : now;
}

export const removeNote = (root, id) => unlink(notePath(root, id));

const digest = (...parts) =>
  createHash("sha256").update(parts.join("\0")).digest("hex");

const clientPostName = (clientId) => "cami-" + digest(clientId) + ".json";

/** The saved note ID for a clientId, or null if none is recorded. */
export async function findClientPost(root, clientId) {
  try {
    const saved = JSON.parse(
      await readSmall(join(root, "posts", clientPostName(clientId))),
    );
    return isId(saved?.id) ? saved.id : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Reserves a clientId for a Cami post so retries and races return the same note ID. */
export async function claimClientPost(root, clientId, newNoteId) {
  await privateDir(root);
  const dir = join(root, "posts");
  await privateDir(dir);
  const name = clientPostName(clientId);
  try {
    await publish(dir, name, JSON.stringify({ id: newNoteId }));
    return { id: newNoteId, fresh: true };
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const saved = JSON.parse(await readSmall(join(dir, name)));
    if (!isId(saved?.id)) throw Error("Damaged post marker");
    return { id: saved.id, fresh: false };
  }
}

/**
 * Takes the conversation's next turn to post. Each turn is a numbered file, so
 * of two posts at the same moment only one can create the next.
 */
export async function claimPost(root, conversation, clock) {
  await privateDir(root);
  const dir = join(root, "posts");
  await privateDir(dir);
  const prefix = digest(conversation) + ".";
  for (let tries = 0; tries < 3; tries++) {
    const turns = (await readdir(dir))
      .filter((n) => n.startsWith(prefix))
      .map((n) => Number(n.slice(prefix.length)))
      .sort((a, b) => b - a);
    const last = turns.length ? turns[0] : 0;
    if (last) {
      let at;
      try {
        at = Number(await readSmall(join(dir, prefix + last)));
      } catch (error) {
        // Gone means a later turn has been taken.
        if (error.code === "ENOENT") continue;
        throw error;
      }
      // Read after the stamp, so one later than this means the clock moved.
      const now = clock();
      if (at <= now && now - at < window) return { next: at + window, now };
    }
    const mine = prefix + (last + 1);
    try {
      await publish(dir, mine, String(clock()));
    } catch (error) {
      if (error.code === "EEXIST") break;
      throw error;
    }
    await Promise.all(
      turns.map((n) => unlink(join(dir, prefix + n)).catch(() => {})),
    );
    return { release: () => unlink(join(dir, mine)).catch(() => {}) };
  }
  const now = clock();
  return { next: now + window, now };
}

const cursorName = (reader, filter) => digest(reader, filter ?? "") + ".json";

export async function readCursor(root, reader, filter) {
  try {
    const path = join(root, "cursors", cursorName(reader, filter));
    const { floor, seen } = JSON.parse(await readSmall(path, 1000000));
    if (Number.isFinite(floor) && Array.isArray(seen) && seen.every(isId))
      return { floor, seen };
  } catch {}
  return { floor: 0, seen: [] };
}

/** Where a reader stands after being shown, or told about, all but `missed`. */
export function advance(cursor, ids, now, missed = []) {
  if (!ids.length) return cursor;
  const newest = Math.min(timeOf(ids.at(-1)), now);
  const floor = Math.min(
    Math.max(cursor.floor, newest - late),
    ...missed.map((id) => timeOf(id) - 1),
  );
  const unread = new Set(missed);
  return {
    floor,
    seen: ids.filter((id) => timeOf(id) > floor && !unread.has(id)),
  };
}

export async function saveCursor(root, reader, filter, cursor) {
  const dir = join(root, "cursors");
  await privateDir(dir);
  const draft = scratch(dir);
  try {
    await writeFile(draft, JSON.stringify(cursor), { mode: 0o600, flag: "wx" });
    await rename(draft, join(dir, cursorName(reader, filter)));
  } catch (error) {
    await unlink(draft).catch(() => {});
    throw error;
  }
}
