import { usageReader } from "../../../shared/choir/room/usage/reader.js";
import { trusted } from "../../phone-api.js";

/** How much is left of each plan. A request says nothing but who is asking. */
export function usageApi({ host, login, granted, read = usageReader() }) {
  return async (req, res) => {
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h) || req.method !== "GET") return res.writeHead(403).end();
    try {
      const plans = await read();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ plans }));
    } catch {
      res.writeHead(503).end();
    }
  };
}
