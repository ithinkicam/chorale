import { isId } from "../../../../shared/choir/room/store.js";
import { readJson, trusted, trustedWrite } from "../../../phone-api.js";

/**
 * Who is going home, and the few things Cami can say about it. The phone names
 * a signal this server gave out and one act, never a terminal, path or command.
 */
export function homeApi({ host, login, granted, home }) {
  return async (req, res) => {
    const h = req.headers;
    const reply = (code, body) =>
      res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    try {
      if (req.method === "GET") return reply(200, await home.view());
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      const input = await readJson(req, 1000);
      const known = Object.keys(input ?? {}).every((key) => ["id", "act"].includes(key));
      if (!known || !isId(input?.id) || !home.acts.includes(input.act)) return fail(400);
      return reply(200, await home.act(input.id, input.act));
    } catch (error) {
      if (error?.why) return reply(409, { why: error.why });
      fail(typeof error === "number" ? error : 503);
    }
  };
}
