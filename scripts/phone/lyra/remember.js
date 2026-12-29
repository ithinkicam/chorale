import { readJson, trusted, trustedWrite } from "../../phone-api.js";
import { isUuid } from "./history.js";
import { memoryRoom } from "./memory.js";

/** The most bytes on the whole list. All of it goes with every message, so it has to leave room for the conversation. */
export const mostBytes = 2400;

const tidy = (text) => text.normalize("NFC").replace(/\s+/g, " ").trim();
const size = (list) => list.reduce((sum, { text }) => sum + Buffer.byteLength(text), 0);

/** The list Cami keeps for Lyra. Nothing gets onto it except from here, by her. */
export function rememberApi({ host, login, granted, store }) {
  let last = Promise.resolve();
  // One change at a time, so two can't both take the last of the room.
  const inTurn = (work) => (last = last.then(work, work));

  async function remember(words) {
    const text = tidy(words);
    if (Buffer.byteLength(text) > memoryRoom.bytes) throw 413;
    if (!text || /\p{Cc}/u.test(text) || !text.isWellFormed()) throw 400;
    const list = await store.list();
    if (list.some((one) => one.text === text)) return list;
    if (list.length >= memoryRoom.records || size(list) + Buffer.byteLength(text) > mostBytes) throw 409;
    await store.remember(text);
    return store.list();
  }
  async function forget(id) {
    await store.forget(id);
    return store.list();
  }

  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    const answer = (list) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ remembered: list.map(({ id, text }) => ({ id, text })) }));
    };
    try {
      if (req.method === "GET") return answer(await inTurn(() => store.list()));
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      const input = await readJson(req, memoryRoom.bytes * 6 + 100);
      const [[act, value] = [], more] = input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input) : [];
      if (more) return fail(400);
      if (act === "remember" && typeof value === "string") return answer(await inTurn(() => remember(value)));
      if (act === "forget" && isUuid(value)) return answer(await inTurn(() => forget(value)));
      fail(400);
    } catch (code) {
      // What went wrong could quote the list, so only a number leaves.
      fail(typeof code === "number" ? code : 503);
    }
  };
}
