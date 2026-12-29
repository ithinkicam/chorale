// Chorale's own records, in one private SQLite file on this Mac. A kind of record brings its own tables and rules.
import { constants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export function recordsFolder(env = process.env) {
  const folder = env.CHORALE_RECORDS || join(env.HOME || homedir(), ".local/share/chorale/records");
  if (!isAbsolute(folder)) throw Error("CHORALE_RECORDS needs a whole path");
  return folder;
}

// Each is done once, in order, and never edited after a release. The file remembers how many it has had.
const steps = [
  `CREATE TABLE bookmarks (
    owner TEXT NOT NULL,
    session TEXT NOT NULL,
    id TEXT NOT NULL,
    source TEXT NOT NULL,
    first INTEGER NOT NULL,
    last INTEGER NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    shared_id TEXT UNIQUE,
    shared_at INTEGER,
    PRIMARY KEY (owner, session, id),
    CHECK ((shared_id IS NULL) = (shared_at IS NULL))
  ) STRICT`,
];

// SQLite's own number for it, SQLITE_READONLY_ROLLBACK.
const readOnlyRollback = 776;

/** Whether it is there. Throws unless it is what it should be, and only for this Mac account. */
async function isOurs(path, kind) {
  const found = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (found && (!found[kind]() || found.uid !== process.getuid() || found.mode & 0o077)) throw Error("Chorale's records aren't private");
  return !!found;
}

export function records(folder = recordsFolder()) {
  const path = join(folder, "chorale.sqlite");
  const there = async () => (await isOurs(folder, "isDirectory")) && (await isOurs(path, "isFile"));

  async function connect(readOnly) {
    // Loaded only when there is something to open, because older versions of Node print a warning for it.
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path, { readOnly });
    try {
      db.exec("PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY");
      const done = () => db.prepare("PRAGMA user_version").get().user_version;
      if (done() > steps.length) throw Error("These records are from a newer Chorale");
      return { db, done };
    } catch (error) {
      db.close();
      throw error;
    }
  }

  async function look(readOnly, work, otherwise) {
    const { db, done } = await connect(readOnly);
    try {
      return done() ? work(db) : otherwise;
    } finally {
      db.close();
    }
  }

  /** What `work` finds, or `otherwise` when nothing has been kept yet. It writes nothing, so a sandboxed singer can ask. */
  async function read(work, otherwise) {
    if (!(await there())) return otherwise;
    try {
      return await look(true, work, otherwise);
    } catch (error) {
      // The Mac stopped in the middle of a change. Undoing what was left of it needs to write.
      if (error.errcode !== readOnlyRollback) throw error;
      return look(false, work, otherwise);
    }
  }

  /** Does all of `work` or none of it. `after` is for what can't be part of that. */
  async function write(work, after) {
    if (!(await there())) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await isOurs(folder, "isDirectory");
      const file = await open(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
      await file.close();
      await there();
    }
    const { db, done } = await connect(false);
    try {
      db.exec("BEGIN IMMEDIATE");
      for (const step of steps.slice(done())) db.exec(step);
      db.exec(`PRAGMA user_version = ${steps.length}`);
      const result = work(db);
      db.exec("COMMIT");
      if (after) db.exec(after);
      return result;
    } finally {
      // Closing before COMMIT undoes everything since BEGIN.
      db.close();
    }
  }

  /**
   * A write that takes something away. Moving rows can leave old copies of their words in the file, so it is written
   * afresh from what is left. If that fails, so does this, and doing it again clears them.
   */
  const erase = async (work) => ((await there()) ? write(work, "VACUUM") : undefined);

  return { read, write, erase };
}
