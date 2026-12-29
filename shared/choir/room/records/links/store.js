// Links that singers wrote to Cami, kept so she can find them again. docs/architecture/links.md says what is kept.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { records } from "../file.js";

export const ID = /^[a-f0-9]{64}$/;
const hash = (words) => createHash("sha256").update(words).digest("hex");
const plain = (words) => words.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** The same for each way of writing one address: a heading in it, a last slash, and in a file name, its capitals. */
const spelled = (target) => hash(isAbsolute(target) ? target.replace(/^\/private(?=\/)/, "").toLowerCase() : target.replace(/#(?!!?\/).*$/, "").replace(/\/$/, ""));
const isText = (value) => typeof value === "string" && value !== "";

/**
 * One owner's links. `closed(session, path)` says whether a conversation, known by its hash, is private now, or
 * that path is or leads somewhere private. It is asked at every look, of the folder a link was written in and of the
 * file it names, before anything is searched or counted.
 */
export function linkStore({ root, owner = "cami", closed }) {
  if (typeof closed !== "function") throw Error("Who may see links isn’t known");
  const kept = records(root);
  const read = (work, otherwise) => kept.read(work, otherwise, 2);

  /** Those of `links` that aren't private now, asking about each place once. A file that can't be followed is hidden. */
  async function allowed(links) {
    const answers = new Map();
    const ask = (session, path) => {
      const where = JSON.stringify([session, path]);
      if (!answers.has(where)) answers.set(where, closed(session, path));
      return answers.get(where);
    };
    const hidden = await Promise.all(
      links.map(async ({ session, folder, target }) => (await ask(session, folder)) || (isAbsolute(target) && (await ask(session, target).catch(() => true)))),
    );
    return links.filter((_, i) => !hidden[i]);
  }

  const collects = (db) => db.prepare("SELECT value FROM settings WHERE owner = ? AND name = 'collect links'").get(owner)?.value !== "off";
  const collecting = () => read(collects, true);
  const collect = (on) =>
    kept.write((db) => void db.prepare("INSERT INTO settings VALUES (?, 'collect links', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(owner, on ? "on" : "off"));

  /** Keeps the links from one message, unless collecting is off, or its conversation is private. */
  async function add({ session, folder, singer, project = null, at }, links) {
    if (![session, folder, singer].every(isText) || !Number.isSafeInteger(at)) throw Error("Where a link came from isn’t known");
    const here = hash(session);
    const wanted = await allowed(links.map((one) => ({ ...one, session: here, folder })));
    if (!wanted.length) return;
    await kept.write((db) => {
      if (!collects(db)) return;
      const gone = db.prepare("SELECT 1 FROM forgotten_links WHERE owner = ? AND target = ?");
      const save = db.prepare(`INSERT INTO links VALUES (?, ?, ?, ?, ?, ?, 'reference', ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET
        first_at = min(first_at, excluded.first_at), last_at = max(last_at, excluded.last_at), words = CASE words WHEN '' THEN excluded.words ELSE words END`);
      for (const { target, words, made } of wanted)
        if (!gone.get(owner, spelled(target))) save.run(owner, hash(JSON.stringify([here, target])), here, folder, singer, project, made ? 1 : 0, target, words, at, at);
    });
  }

  /** Every link she may see now, newest first. */
  const open = async () => allowed(await read((db) => db.prepare("SELECT * FROM links WHERE owner = ? ORDER BY last_at DESC, id").all(owner), []));
  const shown = ({ id, singer, project, kind, made, target, words, first_at: first, last_at: last }) => ({ id, singer, project, kind, made: !!made, target, words, first, last });

  /** Those with every word asked for, in their own words, target, singer or project. */
  async function find({ words = "", singer, project, all = false } = {}) {
    const wanted = plain(words).split(/\s+/).filter(Boolean);
    return (await open())
      .filter((one) => (all || one.made) && (!singer || one.singer === singer) && (!project || one.project === project))
      .filter((one) => {
        const text = plain([one.words, one.target, one.singer, one.project ?? ""].join("\n"));
        return wanted.every((word) => text.includes(word));
      })
      .map(shown);
  }
  /** One link, if she may see it now, with the folder its singer was in, which no page is told. */
  async function get(id) {
    const one = (await open()).find((other) => other.id === id);
    return one ? { ...shown(one), folder: one.folder } : null;
  }

  /** Takes a link off the list for good, wherever it was written, even if it has just become private. What it points to is never touched. */
  const forget = (id) =>
    kept.erase((db) => {
      const one = db.prepare("SELECT target FROM links WHERE owner = ? AND id = ?").get(owner, id);
      if (!one) return;
      const same = spelled(one.target), drop = db.prepare("DELETE FROM links WHERE owner = ? AND id = ?");
      db.prepare("INSERT OR IGNORE INTO forgotten_links VALUES (?, ?)").run(owner, same);
      for (const { id, target } of db.prepare("SELECT id, target FROM links WHERE owner = ?").all(owner)) if (spelled(target) === same) drop.run(owner, id);
    });
  /** Everything collected so far, hidden links included. */
  const forgetAll = () =>
    kept.erase((db) => {
      const gone = db.prepare("INSERT OR IGNORE INTO forgotten_links VALUES (?, ?)");
      for (const { target } of db.prepare("SELECT DISTINCT target FROM links WHERE owner = ?").all(owner)) gone.run(owner, spelled(target));
      db.prepare("DELETE FROM links WHERE owner = ?").run(owner);
    });

  return { collecting, collect, add, find, get, forget, forgetAll };
}
