import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Git is asked about every note, so a process of its own keeps conversations moving. */
export const apart = async (reader, ...args) =>
  (await run(process.execPath, [fileURLToPath(reader), ...args], { timeout: 15000, maxBuffer: 2000000 })).stdout;

/** Answers with what `read` gives. However many ask at once, it is read once. */
export function answering({ granted, read, trouble }) {
  let reading;
  return async (req, res) => {
    if (!granted(req.headers) || req.method !== "GET") return res.writeHead(403).end();
    try {
      reading ??= read().finally(() => (reading = undefined));
      const answer = await reading;
      res.setHeader("Content-Type", "application/json");
      res.end(answer);
    } catch {
      // The reason can name private files, so only a number leaves, and the log says how to see it.
      console.error(trouble);
      res.writeHead(503).end();
    }
  };
}

/** Chorale's own projects, as the phone page carries them. While a note is being edited, the last shelf that was whole is given. */
export function projectsApi({ granted, read = () => apart(new URL("read.js", import.meta.url)) }) {
  let whole;
  const kept = async () => {
    try {
      return (whole = await read());
    } catch (error) {
      if (whole === undefined) throw error;
      return whole;
    }
  };
  return answering({ granted, read: kept, trouble: "Chorale’s projects couldn’t be read. To see why, run: node return/index/read.js" });
}
