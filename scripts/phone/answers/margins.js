import { shelf } from "../../../return/margins/projects.js";
import { ID, room, tooLong, wordsOf } from "../../../return/margins/store.js";
import { readApart } from "../../../return/own/api.js";
import { readJson, trusted, trustedWrite } from "../../phone-api.js";

const asked = /^(?:\/chorale)?\/api\/margins\?id=([^&#]*)$/;
const plain = /^(?:\/chorale)?\/api\/margins$/;

/**
 * Notes in a project's margin. A request can only pick a project the server
 * already knows. Keeping a note does nothing else: no singer is told or started.
 */
export function marginsApi({ host, login, granted, store }) {
  async function known(id) {
    if (shelf().has(id)) return true;
    return JSON.parse(await readApart()).projects.some((project) => project.id === id);
  }

  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    const answer = async (id) => {
      const { notes, unread } = await store.read(id);
      if (unread) console.error(`Margins: ${unread} of the notes on ${id} can’t be read.`);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ notes }));
    };
    try {
      if (req.method === "GET") {
        const id = asked.exec(req.url)?.[1];
        if (!id || !ID.test(id)) return fail(400);
        return (await known(id)) ? await answer(id) : fail(404);
      }
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      if (!plain.test(req.url)) return fail(400);
      const input = await readJson(req, room.text * 12 + 200);
      if (!input || typeof input !== "object" || Object.keys(input).sort().join() !== "id,text") return fail(400);
      const { id } = input, text = wordsOf(input.text);
      if (typeof id !== "string" || !ID.test(id) || !text) return fail(400);
      if (tooLong(text)) return fail(413);
      if (!(await known(id))) return fail(404);
      await store.addOnce(id, "Cami", text);
      await answer(id);
    } catch (error) {
      // What went wrong could name private files, so only a number leaves.
      fail(typeof error === "number" ? error : error?.code === "FULL" ? 409 : 503);
    }
  };
}
