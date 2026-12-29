import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const files = { context: "context.txt", play: "play-context.txt" };
const isId = (id) => typeof id === "string" && /^[0-9a-f]{12}$/.test(id);

export const wordsFolder = () => process.env.CHORALE_LYRA_WORDS || join(homedir(), "Library/Application Support/Chorale/understudy");

export const noPlay = () => Error("Her words for playing are missing");

/** A version is named by its words, so the same name is always the same words. */
export const nameOf = ({ context, play }) =>
  createHash("sha256").update(JSON.stringify([context, play])).digest("hex").slice(0, 12);

/**
 * The words that tell Lyra who she is. They are private, so they stay out of the
 * repository. Every version is kept, and `version.json` says which one she uses.
 */
export function lyraWords(folder = wordsFolder()) {
  const versions = join(folder, "versions"), choice = join(folder, "version.json");
  async function from(place) {
    const [context, play] = await Promise.all(Object.values(files).map((name) => readFile(join(place, name), "utf8")));
    if (!context.trim()) throw Error("Her words are empty");
    return { id: nameOf({ context, play }), context, play };
  }
  async function version(id) {
    if (!isId(id)) throw Error("That isn't a version");
    const found = await from(join(versions, id));
    if (found.id !== id) throw Error("That version was changed after it was kept");
    return found;
  }
  /** Which version is used, and which came before. Null until one has been chosen. */
  async function chosen() {
    let kept;
    try {
      kept = await readFile(choice, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const { current, previous } = JSON.parse(kept);
    if (!isId(current) || !isId(previous)) throw Error("The choice of version is damaged");
    return { current, previous };
  }
  async function read() {
    const choice = await chosen();
    if (choice) return version(choice.current);
    // Only playing needs the second file, so she can still talk without it.
    return from(folder).catch(async (error) => {
      if (error.code !== "ENOENT" || !error.path?.endsWith(files.play)) throw error;
      const context = await readFile(join(folder, files.context), "utf8");
      if (!context.trim()) throw Error("Her words are empty");
      return { id: "", context, play: null };
    });
  }
  async function save({ id, context, play }) {
    if (play === null) throw noPlay();
    const place = join(versions, id);
    await mkdir(place, { recursive: true, mode: 0o700 });
    for (const [name, words] of [[files.context, context], [files.play, play]])
      await writeFile(join(place, name), words, { mode: 0o600, flag: "wx" }).catch((error) => {
        if (error.code !== "EEXIST") throw error;
      });
    await version(id);
    return id;
  }
  /** Keeps a copy of the two files in `place`, without using them yet. */
  const keep = async (place) => save(await from(place));
  async function choose(current, previous) {
    const next = choice + "." + randomUUID();
    await writeFile(next, JSON.stringify({ current, previous }) + "\n", { mode: 0o600, flag: "wx", flush: true });
    await rename(next, choice);
    return { current, previous };
  }
  /** Uses a kept version from her next answer on. */
  async function use(id) {
    await version(id);
    const now = await read();
    if (now.id === id) throw Error("She already uses that version");
    await save(now);
    return choose(id, now.id);
  }
  /** Goes back to the version before. Going back twice returns to this one. */
  async function back() {
    const now = await chosen();
    if (!now) throw Error("There is no earlier version");
    await version(now.previous);
    return choose(now.previous, now.current);
  }
  return { read, version, keep, use, back };
}
export const readWords = () => lyraWords().read();
