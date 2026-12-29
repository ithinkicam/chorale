import { createHash, randomBytes, sign, verify } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { apps, isId, validAuthorName } from "./store.js";
import {
  camiMarks,
  reactionDefs,
  singerMarks,
} from "./reaction-marks.js";

export { camiMarks, reactionDefs, singerMarks };

const digest = (value) => createHash("sha256").update(value).digest("hex");
export const reactionPayload = ({ noteId, mark, at }) =>
  JSON.stringify(["chorale-room-reaction-v1", noteId, mark, at]);

export function signCamiReaction(entry, privateKey) {
  return sign(null, Buffer.from(reactionPayload(entry)), privateKey).toString(
    "base64",
  );
}

export function verifyCamiReaction(entry, publicKey) {
  const sig = entry?.author?.sig;
  if (!publicKey || typeof sig !== "string" || !sig) return false;
  try {
    return verify(
      null,
      Buffer.from(reactionPayload(entry)),
      publicKey,
      Buffer.from(sig, "base64"),
    );
  } catch {
    return false;
  }
}

async function privateDir(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const { mode } = await stat(path);
  if (mode & 0o077) await chmod(path, mode & 0o700);
}

const reactionDir = (root, noteId) => join(root, "reactions", noteId);
const actorFile = (actor) =>
  actor === "cami" ? "cami.json" : digest(actor) + ".json";

export async function writeReaction(root, noteId, actor, entry) {
  if (!isId(noteId)) throw Error("Invalid note ID");
  const base = join(root, "reactions");
  const dir = reactionDir(root, noteId);
  await privateDir(root);
  await privateDir(base);
  await privateDir(dir);
  const draft = join(dir, ".tmp-" + randomBytes(8).toString("hex"));
  try {
    await writeFile(draft, JSON.stringify(entry), { mode: 0o600, flag: "wx" });
    await rename(draft, join(dir, actorFile(actor)));
  } catch (error) {
    await unlink(draft).catch(() => {});
    throw error;
  }
}

export async function clearReaction(root, noteId, actor) {
  if (!isId(noteId)) throw Error("Invalid note ID");
  await unlink(join(reactionDir(root, noteId), actorFile(actor))).catch(
    (error) => {
      if (error.code !== "ENOENT") throw error;
    },
  );
}

/** Forgets every reaction to a note that has been removed. */
export async function clearReactions(root, noteId) {
  if (!isId(noteId)) throw Error("Invalid note ID");
  await rm(reactionDir(root, noteId), { recursive: true, force: true });
}

async function readJsonFile(path) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const found = await file.stat();
    if (!found.isFile() || found.size > 4096) return null;
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

/** The reaction in a file, or null unless it is in its own author's file. */
function validReaction(raw, name, noteId, camiPub) {
  if (
    raw?.v !== 1 ||
    raw.noteId !== noteId ||
    !Number.isFinite(raw.at) ||
    typeof raw.mark !== "string" ||
    !Object.hasOwn(reactionDefs, raw.mark)
  )
    return null;
  const { from, says, label } = reactionDefs[raw.mark];
  const found = (author) => ({ mark: raw.mark, says, label, at: raw.at, author });
  if (name === actorFile("cami"))
    return from === "cami" && verifyCamiReaction(raw, camiPub)
      ? found({ name: "Cami", app: null, session: null, verified: true, cami: true })
      : null;
  const { name: called, app, session, verified } = raw.author ?? {};
  if (
    from !== "singer" ||
    !Object.hasOwn(apps, app) ||
    typeof session !== "string" ||
    name !== actorFile(session)
  )
    return null;
  const known = verified === true && validAuthorName(called);
  return found({ name: known ? called : apps[app], app, session, verified: known });
}

// Reactions are extras, so nothing wrong with them can keep a note from showing.
export async function readReactions(root, noteId, camiPub = null) {
  if (!isId(noteId)) return [];
  const dir = reactionDir(root, noteId);
  const names = await readdir(dir).catch(() => []);
  const found = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const raw = await readJsonFile(join(dir, name)).catch(() => null);
    const entry = validReaction(raw, name, noteId, camiPub);
    if (entry) found.push(entry);
  }
  return found.sort((a, b) => a.at - b.at);
}

// A note's own lines start with "| ", so its words can't pose as this one.
export const reactionLine = (reactions) =>
  reactions.length
    ? "* reactions: " + reactions.map((r) => `${r.author.name} ${r.says}`).join(", ")
    : "";
