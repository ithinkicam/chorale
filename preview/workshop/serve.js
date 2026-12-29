import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { grantGate } from "../../scripts/phone/grant.js";

const pin = await readFile(homedir() + "/.config/chorale/pin.json", "utf8");
const allowed = grantGate("1", JSON.parse(pin));
const page = new URL("../../artifacts/socks.html", import.meta.url);

createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy",
    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; " +
    "style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  if (!allowed(req.headers, true)) return res.writeHead(403).end();
  if (req.method !== "GET" || !["/", "/workshop", "/workshop/"].includes(req.url.split("?")[0])) {
    return res.writeHead(404).end();
  }
  try {
    const html = await readFile(page);
    res.writeHead(200, {"Content-Type": "text/html; charset=utf-8"}).end(html);
  } catch {
    res.writeHead(503).end("Workshop unavailable");
  }
}).listen(46328, "127.0.0.1");
