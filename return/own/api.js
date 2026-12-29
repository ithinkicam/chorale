import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const reader = fileURLToPath(new URL("read.js", import.meta.url));

// Git is asked about every note, so a process of its own keeps conversations moving.
export const readApart = async () =>
  (await promisify(execFile)(process.execPath, [reader, "--json"], { timeout: 15000, maxBuffer: 2000000 })).stdout;

/**
 * The projects Cami keeps outside this repository. A request says nothing but
 * who is asking, and `granted` checks its host, login and grant every time.
 */
export function ownApi({ granted, read = readApart }) {
  let reading;
  return async (req, res) => {
    if (!granted(req.headers) || req.method !== "GET") return res.writeHead(403).end();
    try {
      reading ??= read().finally(() => (reading = undefined));
      const answer = await reading;
      res.setHeader("Content-Type", "application/json");
      res.end(answer);
    } catch {
      // The reason names private files, so only a number leaves, and the log says how to see it.
      console.error("Projects kept elsewhere couldn’t be read. To see why, run: node return/own/read.js");
      res.writeHead(503).end();
    }
  };
}
