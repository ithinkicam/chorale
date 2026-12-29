// The passages Cami keeps. docs/architecture/music-stand.md says who may see them.
import { createHash, randomBytes } from "node:crypto";
import { credential } from "../credential.js";
import { records } from "../records/file.js";

/** The most characters in one passage, and passages in one place. */
export const room = { text: 4000, own: 200, choir: 500 };
export const ID = /^[a-f0-9]{32}$/;

const refusal = (code) => Object.assign(Error("That can’t be kept"), { code });
const named = (words) => createHash("sha256").update(words).digest("hex");
const isTime = Number.isSafeInteger;
/** A conversation is kept by a hash, so the file never names a session. */
function conversation(session) {
  if (typeof session !== "string" || !session) throw Error("Whose conversation isn’t known");
  return named(session);
}
function checkedId(id) {
  if (!ID.test(id)) throw refusal("WORDS");
  return id;
}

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

/**
 * Cami's bookmarks, each with its owner. Those in one conversation are found only by its session. A shared one also has
 * an ID of its own that says nothing about where it came from, and only its words and time are ever read by that.
 */
export function bookmarkStore(root, owner = "cami") {
  const kept = records(root);

  /** One conversation's bookmarks and everyone's, oldest first. */
  async function read(session) {
    const here = conversation(session);
    return kept.read(
      (db) => ({
        own: db
          .prepare("SELECT id, source, first AS start, last AS end, text, at, shared_id AS shared FROM bookmarks WHERE owner = ? AND session = ? ORDER BY at, id")
          .all(owner, here)
          .map(({ shared, ...one }) => ({ ...one, shared: shared ?? undefined })),
        choir: db
          .prepare("SELECT shared_id AS id, text, shared_at AS at FROM bookmarks WHERE owner = ? AND shared_id IS NOT NULL ORDER BY shared_at, shared_id")
          .all(owner)
          .map((one) => ({ ...one })),
      }),
      { own: [], choir: [] },
    );
  }

  async function keep(session, { source, start, end, text, choir = false }, now = Date.now()) {
    checkSource({ source, start, end });
    checkText(text);
    const here = conversation(session), id = named(JSON.stringify([source, start, end])).slice(0, 32);
    return kept.write((db) => {
      const before = db.prepare("SELECT shared_id FROM bookmarks WHERE owner = ? AND session = ? AND id = ?").get(owner, here, id);
      // The same passage sent twice is kept once, and never goes back to private by itself.
      if (before?.shared_id || (before && !choir)) return id;
      const { own, everyone } = db.prepare("SELECT count(*) FILTER (WHERE session = ?) AS own, count(shared_id) AS everyone FROM bookmarks WHERE owner = ?").get(here, owner);
      if ((!before && own >= room.own) || (choir && everyone >= room.choir)) throw refusal("FULL");
      const shared = choir ? [randomBytes(16).toString("hex"), now] : [null, null];
      if (before) db.prepare("UPDATE bookmarks SET text = ?, shared_id = ?, shared_at = ? WHERE owner = ? AND session = ? AND id = ?").run(text, ...shared, owner, here, id);
      else db.prepare("INSERT INTO bookmarks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(owner, here, id, source, start, end, text, now, ...shared);
      return id;
    });
  }

  const forget = (where, ...values) => kept.erase((db) => void db.prepare("DELETE FROM bookmarks WHERE owner = ? AND " + where).run(owner, ...values));
  const remove = async (session, id) => forget("session = ? AND id = ?", conversation(session), checkedId(id));
  /** Off every stand, the one it came from included. */
  const takeDown = async (id) => forget("shared_id = ?", checkedId(id));

  let last = Promise.resolve();
  const inTurn = (work) => (...args) => (last = last.then(() => work(...args), () => work(...args)));
  return { read: inTurn(read), keep: inTurn(keep), remove: inTurn(remove), takeDown: inTurn(takeDown) };
}
