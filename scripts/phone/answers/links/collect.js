// Collects the links singers write, each time one of them stops. docs/architecture/links.md has the rules.
import { basename } from "node:path";
import { linksIn } from "../../../../shared/choir/room/records/links/find.js";
import { isOwnWork, noteAt } from "../../../../shared/choir/room/records/links/proof.js";

const isNote = ({ target }) => /^\/.*\.(?:md|txt)$/i.test(target);
const stopped = ["idle", "done", "error", "blocked"];
// The last words can reach the transcript just after the singer stops. A new conversation can take longer to be found.
const looks = { found: 2, nothing: 10 };

/**
 * `resting` lists the singers on this Mac with their turn, and `open` gives one's conversation. `isPrivate` takes a
 * session and its folders, and `isClosed` one path. `ours` are the hosts whose pages are made here. `patience` is how long one singer may take.
 */
export function linkCollector({ resting, open, store, isPrivate, isClosed, ours, warn = console.error, patience = 20000 }) {
  const read = new Map(), waiting = new Set();
  let looking = false;

  /** Keeps what one singer wrote, and says whether there was a conversation to read. */
  async function look({ address, name }) {
    const source = await open(address);
    const { session, folders = [] } = source?.keeping?.() ?? {};
    // Without a session or a folder, nobody can say that the conversation isn't private.
    if (!source?.wrote || !session || !folders.length) return false;
    if (await isPrivate(session, folders)) return true;
    const [folder] = folders;
    const notes = new Set();
    for (const { text, at } of await source.wrote()) {
      const links = linksIn(text, { folder, ours });
      await store.add({ session, folder, singer: name, at }, links);
      for (const link of links) if (isNote(link)) notes.add(link.target);
    }
    if (notes.size) await prove(source, session, [...notes]);
    return true;
  }
  /** Remembers which of these notes the singer wrote itself, as they are now. */
  async function prove(source, session, notes) {
    const writes = await source.writes(notes.map((path) => basename(path)));
    if (!writes.length) return;
    for (const target of notes) {
      const note = await noteAt(target, isClosed);
      if (note && (await isOwnWork(note, target, writes))) await store.prove(session, target, note);
    }
  }
  /** `look`, given up on after a while. `done` still hears when it ends. That singer isn't asked again until the first look has ended. */
  async function inTime(singer, done) {
    waiting.add(singer.address);
    const work = look(singer).then(done).finally(() => waiting.delete(singer.address));
    let timer;
    const late = new Promise((_, stop) => {
      timer = setTimeout(stop, patience, Error("Too slow"));
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  return async function tick() {
    if (looking) return;
    looking = true;
    try {
      if (!(await store.collecting())) return;
      const singers = (await resting()).filter(({ address, app, status }) => app !== "opencode" && stopped.includes(status) && !waiting.has(address));
      for (const singer of singers) {
        const turn = JSON.stringify([singer.turn, singer.status]), last = read.get(singer.address);
        const { found, nothing } = last?.turn === turn ? last : { found: 0, nothing: 0 };
        if (found >= looks.found || nothing >= looks.nothing) continue;
        try {
          await inTime(singer, (there) => read.set(singer.address, there ? { turn, found: found + 1, nothing } : { turn, found, nothing: nothing + 1 }));
        } catch {
          // What went wrong could name private files.
          warn("Links: one conversation couldn’t be read.");
        }
      }
    } finally {
      looking = false;
    }
  };
}
