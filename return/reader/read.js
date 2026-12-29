// node return/reader/read.js ID [KEY]
// The whole notes a project offers for reading, or one of them. The phone server
// runs it apart from itself, since git is asked about each of Chorale's own notes.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkout, checkouts, vouched } from "../index/source.js";
import { json } from "../index/index.js";
import { shelf } from "../margins/projects.js";
import { chosen, usual } from "../own/read.js";
import { note, plainPath } from "./note.js";

const chorale = fileURLToPath(new URL("../selection.json", import.meta.url));

/** Chorale's projects, from a list that has to be committed too. */
function committedShelf(selection) {
  const bytes = readFileSync(selection);
  vouched(selection, bytes);
  const records = shelf(selection, bytes), home = (path) => realpathSync(checkout(dirname(resolve(path))));
  for (const record of records.values()) if (home(record) !== home(selection)) throw Error("belongs to another checkout");
  return records;
}
/** Notes a record on Chorale's own shelf links to. The record has to be committed too, so an edit can't add one. */
function linked(path) {
  const bytes = readFileSync(path);
  vouched(path, bytes);
  const { root: from, stopped, changed, back = [], ideas = [] } = json(bytes.toString("utf8"));
  const root = from === "checkout" ? checkout(dirname(path)) : dirname(path);
  const links = [stopped, changed?.note ?? changed, back, ideas].flat().filter((link) => typeof link === "string");
  // An idea can link to a behaviour list, which isn't something to read.
  return [...new Set(links.map((link) => link.split("#")[0]))].filter(plainPath).map((place) => ({ root, path: place, place, committed: true }));
}
/** Notes that Cami's private selection offers whole. A link to one heading offers only that heading, on the shelf. */
function offered(id, folder) {
  const { homes, projects } = chosen(folder) ?? { projects: [] };
  const record = projects.find((one) => one?.id === id);
  if (!record) return null;
  return [...new Set(record.read ?? [])].map((place) => {
    const [name, ...path] = place.split(":");
    return { root: homes.get(name), path: path.join(":"), place, committed: false };
  });
}
const keyOf = (id, place) => createHash("sha256").update(id + "\0" + place).digest("hex").slice(0, 16);

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
/**
 * The offered note that a path written in a conversation means, or null. The
 * path is only compared, and what isn't offered gives the same answer as what
 * isn't there. `same` is false for a path in another checkout of the repository.
 */
export function meant(path, from, { selection = chorale, folder = usual(), home = homedir() } = {}) {
  const wish = path.startsWith("~/") ? join(home, path.slice(2)) : resolve(from, path);
  const records = committedShelf(selection), spots = [];
  for (const [id, record] of records) {
    try {
      spots.push(...linked(record).map((spot) => ({ id, ...spot })));
    } catch {
      // A record with an uncommitted edit offers nothing.
    }
  }
  for (const { id } of chosen(folder)?.projects ?? [])
    if (!records.has(id)) spots.push(...offered(id, folder).filter(({ root }) => root).map((spot) => ({ id, ...spot })));
  const target = real(wish);
  const at = (root, spot) => target !== null && target === join(real(root) ?? root, spot.path);
  let same = true, found = spots.find((spot) => at(spot.root, spot));
  if (!found) {
    same = false;
    const others = new Map();
    const elsewhere = (root) => others.get(root) ?? others.set(root, checkouts(root)).get(root);
    found = spots.find((spot) => spot.committed && elsewhere(spot.root).some((root) => at(root, spot)));
  }
  // June often works from home. Resolve an exact shelf path only when no
  // local file competes with it. Never guess by basename or across private roots.
  if (!found && !target && from === home && path.startsWith("docs/")) {
    const matches = spots.filter(spot => spot.committed && spot.path === path);
    if (matches.length === 1) found = matches[0];
  }
  if (!found) return null;
  const one = answer(found.id, keyOf(found.id, found.place), { selection, folder });
  return one && { id: found.id, key: one.key, name: one.name, place: one.place, same };
}

/** What a project offers, or null when there is no such project. Each problem says why a note is held back. */
export function documents(id, { selection = chorale, folder = usual() } = {}) {
  const record = committedShelf(selection).get(id);
  const places = record ? linked(record) : offered(id, folder);
  if (!places) return null;
  const found = [], problems = [];
  for (const { root, path, place, committed } of places) {
    try {
      if (!root) throw Error("needs to start with the name of a home");
      found.push({ key: keyOf(id, place), place, ...note(root, path, committed) });
    } catch (error) {
      problems.push(`${place}: ${error.code ? "is missing or can't be opened" : error.message}`);
    }
  }
  return { found, problems };
}

/** The answer for the phone: the list without words, or one note with them, or null. */
export function answer(id, key, where) {
  const all = documents(id, where);
  if (!all) return null;
  if (key) return all.found.find((one) => one.key === key) ?? null;
  return { documents: all.found.map(({ text: _, ...one }) => one), unread: all.problems.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [id, key] = process.argv.slice(2);
  if (id === "--meant") {
    const [path, from] = process.argv.slice(3);
    process.stdout.write(JSON.stringify(isAbsolute(from) ? meant(path, from) : null));
  } else if (key === "--check") {
    const all = documents(id);
    for (const { place } of all?.found ?? []) console.log("Can be read: " + place);
    for (const problem of all?.problems ?? []) console.error("Held back: " + problem);
    if (!all) console.error("There is no such project.");
  } else process.stdout.write(JSON.stringify(answer(id, key)));
}
