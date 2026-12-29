import { lstat, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute } from "node:path";
import { readJson, trusted, trustedWrite } from "../../../phone-api.js";
import { readable } from "../../../../return/reader/note.js";
import { noteAt } from "../../../../shared/choir/room/records/links/proof.js";
import { ID } from "../../../../shared/choir/room/records/links/store.js";

const route = /^(?:\/chorale)?\/api\/links(?:\/(text|picture))?(?:\?|$)/;
const most = 200;
const opening = { ".md": "text", ".txt": "text", ".png": "picture" };
const isOnly = (value, name) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).join() === name;

/** Whether a file has gone. Only a clear "not there" counts, so a drive that won't answer isn't called empty. */
const gone = async (target) => isAbsolute(target) && lstat(target).then(() => false, ({ code }) => code === "ENOENT" || code === "ENOTDIR");
/** How the page may open one: `web`, `text`, `picture`, or not at all. A web page kept as a file never opens here. */
const opens = (target) => (isAbsolute(target) ? (opening[extname(target).toLowerCase()] ?? null) : "web");

/**
 * The links Cami can find again. Reads never change anything, and every answer is checked for privacy afresh. `read`
 * asks the project reader for a note. One that it doesn't offer opens only if it is proven to be its singer's own work. `draw` makes a picture small enough for a phone.
 * `isPrivate` is asked once more, of where a note or picture really is.
 */
export function linksApi({ host, login, granted, store, read, draw, isPrivate }) {
  function queryOf(url, ...names) {
    const query = new URL(url, "http://links").searchParams;
    if ([...query.keys()].some((name) => !names.includes(name))) throw 400;
    return query;
  }
  async function listing(url) {
    const query = queryOf(url, "words", "singer", "all"), words = query.get("words") ?? "", singer = query.get("singer") ?? "";
    if (words.length > 200 || singer.length > 200) throw 400;
    const found = await store.find({ words, singer, all: query.get("all") === "1" });
    const links = await Promise.all(found.slice(0, most).map(async (one) => ({ ...one, ...((await gone(one.target)) ? { opens: null, missing: true } : { opens: opens(one.target) }) })));
    return { collecting: await store.collecting(), links, more: found.length > most };
  }
  /** One she may see now, that opens this way. Anything else gives the same answer as no link at all. */
  async function wanted(id, way) {
    const one = ID.test(id) ? await store.get(id) : null;
    if (!one || opens(one.target) !== way) throw 404;
    return one;
  }
  /** What `work` makes of one, unless she may no longer see it by the time that's done. */
  async function shown(id, way, work) {
    const answer = await work(await wanted(id, way));
    await wanted(id, way);
    return answer;
  }
  /** A note its singer wrote, only while it is where it was and exactly what they wrote. */
  async function ownWork({ target, proof }) {
    const note = proof && (await noteAt(target, isPrivate));
    if (!note) throw 404;
    if (note.real !== proof.real || note.hash !== proof.hash) throw 409;
    const name = basename(target);
    try {
      return { name, place: name, text: readable(note.text), same: true };
    } catch {
      throw 404;
    }
  }
  async function offered({ target, folder }) {
    const found = JSON.parse(await read(["--meant", target, folder]));
    const note = found && JSON.parse(await read([found.id, found.key]));
    return note && { name: note.name, place: note.place, text: note.text, same: found.same };
  }
  async function text(one) {
    let trouble;
    const note = await offered(one).catch((error) => void (trouble = error));
    if (note) return note;
    // A singer's own work doesn't need the project reader, so trouble there only matters if this isn't any.
    if (trouble && !one.proof) throw trouble;
    return ownWork(one);
  }
  async function picture({ target }, signal) {
    const path = await realpath(target).catch(() => {
      throw 404;
    });
    if (await isPrivate(path)) throw 404;
    const image = await draw(path, signal);
    if (!image) throw 404;
    return image;
  }
  async function change(act) {
    if (isOnly(act, "forget") && ID.test(act.forget)) return store.forget(act.forget);
    if (isOnly(act, "forgetAll") && act.forgetAll === true) return store.forgetAll();
    if (isOnly(act, "collect") && typeof act.collect === "boolean") return store.collect(act.collect);
    throw 400;
  }
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers, writing = req.method === "POST", [asked, part] = route.exec(req.url) ?? [];
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    if ((!writing && req.method !== "GET") || (writing && !trustedWrite(h, host))) return fail(403);
    if (!asked) return fail(404);
    res.setHeader("Cache-Control", "no-store");
    try {
      if (writing && (part || req.url.includes("?"))) throw 400;
      if (writing) await change(await readJson(req, 1000));
      if (part === "picture") {
        const left = new AbortController();
        res.once("close", () => left.abort());
        const image = await shown(queryOf(req.url, "id").get("id"), part, (one) => picture(one, left.signal));
        return res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": image.length }).end(image);
      }
      const answer = part ? await shown(queryOf(req.url, "id").get("id"), part, text) : await listing(writing ? "/" : req.url);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(answer));
    } catch (error) {
      // Too large, too thin or damaged has a number of its own. Anything else could name private files.
      fail(typeof error === "number" ? error : [413, 415, 422].includes(error?.status) ? error.status : 503);
    }
  };
}
