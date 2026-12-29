// Writes the built shell's content policy: its own files, its own inline scripts by hash, and no connections but home.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("dist/client/index.html", import.meta.url);
const page = readFileSync(file, "utf8");
const hashes = [...page.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)]
  .map(([, code]) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`);
const policy = `default-src 'none'; script-src 'self' ${hashes.join(" ")}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'`;
if (!page.includes("<head>")) throw new Error("The shell has no head to seal.");
writeFileSync(file, page.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`));
console.log(`Sealed the shell with ${hashes.length} inline script hashes.`);
