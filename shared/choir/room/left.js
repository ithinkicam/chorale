// The note a singer leaves for Cami before stopping: one private file for each
// conversation. docs/architecture/coming-back.md says who may see it.
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, readFile, readlink, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseArgs, promisify } from "node:util";
import { longest, mostBytes, savedNote } from "./left-note.js";
import { wording } from "../terms.js";
import { caller } from "./caller.js";
import { credential } from "./credential.js";
import { roomFolder } from "./store.js";

const usage = `Usage:
  chorale left "Where the work stands." [--next "words"]
               [--needs "A question for Cami?" --suggests "What you would do."]
  chorale left --clear      removes this conversation's note
  chorale left --private    removes it, and keeps none for this conversation again

Cami sees the note in your conversation only, on her phone and her Mac. Leave
none about private matters. Each part is one line of plain words, up to 160
characters.
`;
/** A conversation working in one of these folders is taken to be private. */
const sensitive = /^(therapy|medical)$/i;

const folderOf = (env) => join(roomFolder(env), "left");
const named = (session) => createHash("sha256").update(session).digest("hex");
const noteAt = (env, session) => join(folderOf(env), named(session) + ".json");
const markAt = (env, session) => join(folderOf(env), named(session) + ".private");
const exists = (path) =>
  lstat(path).then(() => true, (error) => {
    if (error.code === "ENOENT") return false;
    throw error;
  });

/** Whether its singer has said that nothing here may be kept. */
export const markedPrivate = (env, session) => exists(markAt(env, session));
/** The same, for a record that knows its conversation only by the hash of its session. */
export const hashMarkedPrivate = (env, hash) => exists(join(folderOf(env), hash + ".private"));

async function privateFolder(env) {
  const folder = folderOf(env);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await lstat(folder)).isDirectory()) throw Error("Not a folder");
  await chmod(folder, 0o700);
}

async function save(path, body) {
  const draft = path + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    await writeFile(draft, body, { mode: 0o600, flag: "wx" });
    await rename(draft, path);
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * The conversation's note, or null: for none, a private conversation, or a file
 * that others could have read or written.
 */
export async function readLeft(env, session) {
  if (typeof session !== "string" || !session) return null;
  try {
    if (await markedPrivate(env, session)) return null;
    const path = noteAt(env, session), found = await lstat(path);
    if (!found.isFile() || found.mode & 0o077 || found.size > mostBytes) return null;
    return savedNote(await readFile(path, "utf8"), wording);
  } catch {
    return null;
  }
}

/** The terminal this command runs in, as Herdr sees it. Null when it can't say. */
async function terminal(env) {
  const address = env.HC_TERMINAL_ID;
  if (!address) return null;
  try {
    const core = join(env.HOME, ".local/bin/herdr-core");
    const { stdout } = await promisify(execFile)(core, ["get", address, "--json"], { env, timeout: 5000 });
    const { created_ms: created, turn } = JSON.parse(stdout);
    return Number.isSafeInteger(created) && Number.isSafeInteger(turn) ? { address, created, turn } : null;
  } catch {
    return null;
  }
}

/** Whether a path, as written, goes through such a folder. */
export const namesPrivateFolder = (path) => path.split(sep).some((name) => sensitive.test(name));

/** Where a path leads, as far as anything there exists. Throws when that can't be told. */
async function leadsTo(path, links = 0) {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error.code !== "ENOENT" && error.code !== "ENOTDIR") || links > 40) throw error;
  }
  if (dirname(path) === path) return path;
  const folder = await leadsTo(dirname(path), links), here = join(folder, basename(path));
  const link = await readlink(here).catch(() => null);
  return link === null ? here : leadsTo(resolve(folder, link), links + 1);
}
/** Whether a folder or file is in such a folder, or leads to one. */
export const inPrivateFolder = async (path) => namesPrivateFolder(path) || namesPrivateFolder(await leadsTo(path));

class Refusal extends Error {}
const refuse = (message) => {
  throw new Refusal(message + "\n");
};

async function markPrivate(env, session) {
  await privateFolder(env);
  // The mark goes first, so a note can't be read once this has been asked.
  await save(markAt(env, session), "");
  await rm(noteAt(env, session), { force: true });
}

function noteFrom(line, values) {
  const given = { line, ...values };
  const note = {};
  for (const [part, value] of Object.entries(given)) {
    const kept = wording(value, longest);
    if (!kept) refuse(`Not left: each part is one line of plain words, up to ${longest} characters.`);
    if (credential.some((pattern) => pattern.test(kept))) refuse("Not left: this looks like a password or key.");
    note[part] = kept;
  }
  if (!note.needs !== !note.suggests) refuse("Not left: a question and what you suggest come together.");
  return note;
}

export async function left(args, { env, cwd, now, out, err, locate = terminal }) {
  try {
    const flag = { type: "boolean" }, text = { type: "string" };
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { clear: flag, private: flag, next: text, needs: text, suggests: text },
    });
    const { clear, private: hide, ...said } = values;
    const alone = clear || hide;
    if (positionals.length !== (alone ? 0 : 1) || (alone && (Object.keys(said).length || (clear && hide))))
      refuse(usage.trimEnd());
    const { session } = caller(env);
    if (!session) refuse("Not left: there is no conversation ID to keep a note under.");
    if (hide) {
      await markPrivate(env, session);
      out("This conversation is private: no note is kept for it, now or later.\n");
    } else if (clear) {
      await rm(noteAt(env, session), { force: true });
      out("Cleared.\n");
    } else {
      if (await markedPrivate(env, session)) refuse("Not left: this conversation is private.");
      if (await inPrivateFolder(cwd)) refuse("Not left: this folder is for private matters, so no note is kept.");
      const note = noteFrom(positionals[0], said);
      const here = await locate(env);
      await privateFolder(env);
      await save(noteAt(env, session), JSON.stringify({ ...note, at: now(), ...here }));
      out(here ? "Left.\n" : "Left. Herdr didn’t say which turn this is, so the bookmark can’t tell whether more happens later.\n");
    }
    return 0;
  } catch (error) {
    // The parser's own messages repeat what was typed, which may be private.
    err(
      error instanceof Refusal
        ? error.message
        : error.code?.startsWith?.("ERR_PARSE_ARGS")
          ? usage
          : "Nothing confirmed: couldn’t use Chorale’s folder, which a sandbox may not allow.\n",
    );
    return 1;
  }
}
