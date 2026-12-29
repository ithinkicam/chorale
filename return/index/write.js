// Saves an index over an earlier one, or checks that an earlier one still matches.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

function current(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Only an earlier index is ever replaced. */
function isIndex(text) {
  try {
    const value = JSON.parse(text);
    return value.version === 1 && Array.isArray(value.projects);
  } catch {
    return false;
  }
}

/** Writes the index, or with `check` only compares it. Returns what happened, in words. */
export function writeIndex(index, out, check) {
  const text = JSON.stringify(index, null, 2) + "\n";
  const before = current(out);
  if (before !== null && !isIndex(before)) throw Error(`${out} is not a project index, so it was left alone`);
  if (check) {
    if (before !== text) throw Error(`${out} is out of date with its notes`);
    return `${out} matches its notes`;
  }
  mkdirSync(dirname(out), { recursive: true });
  const part = `${out}.${process.pid}.part`;
  try {
    writeFileSync(part, text);
    renameSync(part, out);
  } finally {
    rmSync(part, { force: true });
  }
  return `Wrote ${index.projects.length} projects to ${out}`;
}
