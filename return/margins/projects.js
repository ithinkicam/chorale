import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { json, project } from "../index/index.js";

const chorale = fileURLToPath(new URL("../selection.json", import.meta.url));

/** Chorale's own projects, as ids and the records they come from. */
export function shelf(selection = chorale, bytes = readFileSync(selection)) {
  const found = new Map();
  for (const path of json(bytes.toString("utf8")).records) {
    try {
      const record = resolve(dirname(selection), path);
      found.set(json(readFileSync(record, "utf8")).id, record);
    } catch {
      // Its own check says what is wrong with a record. The others still count.
    }
  }
  return found;
}
/** Where a project stands, from its record and notes as they are now. */
export const standing = (record) => project(record);
