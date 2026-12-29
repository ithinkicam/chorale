import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const statement = /^(?:import|export)\s[\w\s{},*$]*?\bfrom\s*["']([^"'\n]+)["'];?[ \t]*$/gm;
const shared = fileURLToPath(new URL("../../../shared/", import.meta.url));

/**
 * The event layer and everything it imports, as paths inside shared/. It reads
 * only the plain import style these files use, and refuses a file that loads or
 * fetches in any other way, even if the word is only in a comment.
 */
export function eventFiles(entry = "conversation/events.js") {
  const found = new Set();
  const visit = (file) => {
    if (found.has(file)) return;
    found.add(file);
    const source = readFileSync(join(shared, file), "utf8");
    const other = /\b(?:import|require|fetch|globalThis)\b|\bprocess\s*[.[]|\bfrom\s*["']/.exec(source.replace(statement, ""));
    if (other) throw Error(file + " has an import this can't follow: " + other[0]);
    for (const [, from] of source.matchAll(statement)) {
      const next = relative(shared, join(shared, dirname(file), from));
      if (!from.startsWith(".") || next.startsWith("..")) throw Error(file + " reaches outside shared: " + from);
      visit(next);
    }
  };
  visit(entry);
  return [...found].sort();
}

/** Copies the layer under `folder`, keeping its folders so its imports still work. */
export function stageEvents(folder) {
  const files = eventFiles();
  for (const file of files) {
    mkdirSync(join(folder, dirname(file)), { recursive: true });
    copyFileSync(join(shared, file), join(folder, file));
  }
  return files;
}
