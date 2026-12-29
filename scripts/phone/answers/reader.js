import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ID } from "../../../return/margins/store.js";
import { trusted } from "../../phone-api.js";

const reader = fileURLToPath(new URL("../../../return/reader/read.js", import.meta.url));
const asked = /^(?:\/chorale)?\/api\/reader\?id=([^&#]*)(?:&document=([a-f0-9]{16}))?$/;
const meant = /^(?:\/chorale)?\/api\/reader\?(agent=[^#]*)$/;

export const readApart = async (args) =>
  (await promisify(execFile)(process.execPath, [reader, ...args], { timeout: 15000, maxBuffer: 8000000 })).stdout;

/** What a request asks for: a project, one of its notes, or the note a path written in a conversation means. */
function wanted(url) {
  const [, id, key] = asked.exec(url) ?? [];
  if (id && ID.test(id)) return { id, key };
  const query = meant.exec(url)?.[1];
  if (!query) return null;
  const fields = [...new URLSearchParams(query)];
  if (fields.map(([name]) => name).join() !== "agent,path") return null;
  const [[, agent], [, path]] = fields;
  return agent && agent.length <= 200 && path && path.length <= 1000 && !/\p{Cc}/u.test(path) ? { agent, path } : null;
}

/**
 * Whole notes that projects offer, to read and never to change. What is read
 * comes from a project and a key the server made. A path is only ever compared
 * with those notes. `folderOf` gives the folder of a singer the phone lists.
 */
export function readerApi({ host, login, granted, folderOf = async () => null, read = readApart }) {
  const reading = new Map();
  function once(...args) {
    const name = JSON.stringify(args);
    if (!reading.has(name)) reading.set(name, read(args).finally(() => reading.delete(name)));
    return reading.get(name);
  }
  async function find({ id, key, agent, path }) {
    if (id) return key ? once(id, key) : once(id);
    const folder = await folderOf(agent);
    return folder ? once("--meant", path, folder) : "null";
  }
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login) || !granted(req.headers) || req.method !== "GET") return fail(403);
    const wish = wanted(req.url);
    if (!wish) return fail(400);
    try {
      const answer = await find(wish);
      if (answer === "null") return fail(404);
      res.setHeader("Content-Type", "application/json");
      res.end(answer);
    } catch {
      // The reason could name private files, so only a number leaves.
      console.error("A project’s notes couldn’t be read. To see why, run: node return/reader/read.js ID --check");
      fail(503);
    }
  };
}
