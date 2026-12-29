// Folders for a test or a check to work in. Each goes when the process that
// made it ends, and nothing else in the temporary folder is touched.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Slow to make, and used again by every run, so it stays. Swift needs its real path. */
export const swiftCache = process.env.CHORALE_SWIFT_CACHE || join(tmpdir(), "chorale-swift-cache");

const made = [];
function tidy() {
  for (const folder of made)
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch (error) {
      console.error("Couldn’t remove " + folder + ": " + error.message);
    }
}

/** A new folder whose name starts with `name`. */
export function temporary(name, within = tmpdir()) {
  if (!made.length) process.on("exit", tidy);
  const folder = mkdtempSync(join(within, name + "-"));
  made.push(folder);
  return folder;
}
