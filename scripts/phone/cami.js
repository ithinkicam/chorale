import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { camiPictures } from "../../shared/choir/portraits.js";
import { checkStory, wording } from "../../shared/choir/terms.js";
import { readJson, trusted, trustedWrite } from "../phone-api.js";

const parts = ["picture", "pronouns", "story"];
const known = (picture) => typeof picture === "string" && Object.hasOwn(camiPictures, picture);

/** Cami's profile as it can be kept, or undefined if any of it can't be. */
export function checkProfile(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  if (Object.keys(value).some((key) => !parts.includes(key))) return;
  const { picture } = value;
  const pronouns = wording(value.pronouns ?? null);
  const story = checkStory(value.story ?? {});
  if (pronouns === undefined || !story) return;
  if (picture !== undefined && !known(picture)) return;
  return {
    ...(picture ? { picture } : {}),
    ...(pronouns ? { pronouns } : {}),
    ...(Object.keys(story).length ? { story } : {}),
  };
}
// A picture from a later version is the usual one here.
function pictureIn(text) {
  try {
    const { picture } = JSON.parse(text);
    return known(picture) ? picture : "usual";
  } catch {
    return "usual";
  }
}

/**
 * Cami's own profile, in a private folder of its own. She has no address and no
 * place in the choir's records, so no agent can be taken for her.
 */
export function camiStore(
  folder = process.env.CHORALE_PROFILE ||
    join(homedir(), ".local/share/chorale/cami"),
) {
  const file = join(folder, "profile.json");
  // By itself, so a version from before there were pictures still reads her words.
  const pictureFile = join(folder, "picture.json");
  const textOf = (path) =>
    readFile(path, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
  // A file that can't be read stops here, so it is never written over.
  async function read() {
    const [text, chosen] = await Promise.all([textOf(file), textOf(pictureFile)]);
    const words = text === null ? {} : checkProfile(JSON.parse(text));
    if (!words || words.picture) throw Error("Cami's profile is damaged");
    const picture = pictureIn(chosen);
    const all = [text, chosen].filter((part) => part !== null).join("\0");
    return {
      profile: { ...words, ...(picture === "usual" ? {} : { picture }) },
      version: all ? createHash("sha256").update(all).digest("hex") : "new",
    };
  }
  async function write(path, value) {
    await writeFile(path + ".next", JSON.stringify(value, null, 2) + "\n", {
      mode: 0o600,
      flush: true,
    });
    await rename(path + ".next", path);
  }
  let last = Promise.resolve();
  /**
   * What is kept now, or null when `version` is no longer the latest. A page
   * from before there were pictures sends none, which leaves hers alone.
   */
  function save({ picture, ...words }, version) {
    const next = last.then(async () => {
      const kept = await read();
      if (kept.version !== version) return null;
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await write(file, words);
      if (picture && picture !== (kept.profile.picture ?? "usual"))
        await write(pictureFile, { picture });
      return read();
    });
    last = next.catch(() => {});
    return next;
  }
  return { read, save };
}

/** `granted` is asked every time, even where the rest of the server isn't gated. */
export function camiApi({ host, login, granted, store }) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    const reply = (kept) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(kept));
    };
    try {
      if (req.method === "GET") return reply(await store.read());
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      const input = await readJson(req, 20000);
      const profile = checkProfile(input?.profile);
      if (!profile || typeof input.version !== "string") return fail(400);
      const kept = await store.save(profile, input.version);
      return kept ? reply(kept) : fail(409);
    } catch (code) {
      fail(typeof code === "number" ? code : 503);
    }
  };
}
