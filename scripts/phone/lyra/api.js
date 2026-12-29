import { randomUUID } from "node:crypto";
import { readJson, trusted, trustedWrite } from "../../phone-api.js";
import { isUuid, isWords, longest } from "./history.js";

/** Escaped, every byte of the longest message can take six characters. */
const largest = longest.user * 6 + 400;

/**
 * Lyra's conversation. `reply` is given everything kept so far with the new
 * message, and the list Cami keeps for her, and answers with her words.
 * `granted` is asked every time, even where the rest of the server isn't gated.
 */
export function lyraApi({ host, login, granted, store, memory, reply }) {
  let busy = false;

  // A list that can't be read doesn't stop the conversation. She is told, so she can say so.
  const remembered = async () => {
    try {
      return (await memory.list()).map(({ text }) => text);
    } catch {
      return null;
    }
  };

  // Whatever she throws, even a number, is only ever "not now".
  const answerTo = async (messages) => {
    try {
      return await reply(messages.map(({ role, text }) => ({ role, text })), await remembered());
    } catch {
      throw 503;
    }
  };

  /** The conversation once it holds this message and her answer to it. */
  async function talk({ text, id, after }) {
    if (busy) throw 409;
    // Taken before anything is waited for, so two messages can't both pass.
    busy = true;
    try {
      const messages = await store.read();
      const known = messages.find((m) => m.id === id);
      if (known) {
        // The answer was lost on its way to the page, so it is given again.
        if (known.role === "user" && known.text === text) return messages;
        throw 409;
      }
      if ((messages.at(-1)?.id ?? null) !== after) throw 409;
      const asked = { role: "user", text, id };
      const words = await answerTo([...messages, asked]);
      const kept = await store.add([asked, { role: "assistant", text: words, id: randomUUID() }], after);
      if (!kept) throw 409;
      return kept;
    } finally {
      busy = false;
    }
  }

  return lyraTransport({host, login, granted}, async input => {
    if (input) return {messages:await talk(input), busy:false};
    const thinking = busy;
    return {messages:await store.read(), busy:thinking};
  });
}

export function lyraTransport({host, login, granted}, exchange) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    const answer = ({messages, busy}) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ messages, busy }));
    };
    try {
      if (req.method === "GET") return answer(await exchange());
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      const input = await readJson(req, largest);
      if (!input || typeof input !== "object" || Object.keys(input).sort().join() !== "after,id,text") return fail(400);
      const { text, id, after } = input;
      if (!isUuid(id) || (after !== null && !isUuid(after))) return fail(400);
      if (typeof text === "string" && Buffer.byteLength(text) > longest.user) return fail(413);
      if (!isWords("user", text)) return fail(400);
      answer(await exchange(input));
    } catch (code) {
      // What went wrong could quote the conversation, so only a number leaves.
      fail(typeof code === "number" ? code : 503);
    }
  };
}
