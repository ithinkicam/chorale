import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { trusted } from "../phone-api.js";

// The Mac's own copy, put there by staging.
const program = () =>
  process.env.CHORALE_DIAGRAM ||
  join(homedir(), ".config/herdr-app/mods/chorale-composer/.diagram/main.js");

const drawWith = (source) =>
  new Promise((resolve) =>
    execFile(
      process.execPath,
      ["--max-old-space-size=256", program(), "svg", source],
      { timeout: 8000, maxBuffer: 2000000 },
      (error, svg) => resolve(error ? null : svg),
    ),
  );

/** Draws one at a time and remembers the latest, so opening a page can't swamp the Mac. */
export function diagramApi({ host, login, drawing = drawWith, clock = Date.now }) {
  const kept = new Map();
  let last = Promise.resolve();
  function drawn(source) {
    // A refusal is kept for a minute only, as a busy Mac can cause one too.
    if (!kept.has(source) || clock() > kept.get(source).until) {
      const one = { until: Infinity };
      one.svg = last.then(() => drawing(source)).catch(() => null);
      last = one.svg.then((svg) => {
        if (!svg) one.until = clock() + 60000;
      });
      kept.delete(source);
      kept.set(source, one);
      if (kept.size > 60) kept.delete(kept.keys().next().value);
    }
    return kept.get(source).svg;
  }
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login) || req.method !== "GET") return fail(403);
    const query = new URL(req.url, "http://diagram").searchParams;
    const source = query.get("source");
    if (!source?.trim() || source.length > 4000 || [...query.keys()].length !== 1) return fail(400);
    const svg = await drawn(source);
    if (!svg) return fail(422);
    res
      .writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "private, max-age=86400",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      })
      .end(svg);
  };
}
