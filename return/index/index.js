// Turns an explicit selection of project records into the shelf's index.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { passage, plain, section, shorten } from "./notes.js";
import { checkout, commits, read, vouched } from "./source.js";
import { states } from "../page/shelf.js";

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const RECORD = ["id", "title", "state", "returnLabel", "stopped", "changed", "ideas", "back"];
const MOST_IDEAS = 8, MOST_COMMITS = 3;

export function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("is not valid JSON");
  }
}

function load(path, committed) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    throw Error("is missing or unreadable");
  }
  if (committed) vouched(path, bytes);
  const value = json(bytes.toString("utf8"));
  if (value?.version !== 1) throw Error("is not a version 1 file");
  return value;
}

function words(record, field, limit) {
  const text = typeof record[field] === "string" ? plain(record[field]) : "";
  if (!text) throw Error(`needs words for "${field}"`);
  return shorten(text, limit);
}

/** A behaviour list offers what is not built yet. */
function behaviourIdeas(note, anchor) {
  const list = json(note.text).behaviours;
  if (anchor || !Array.isArray(list)) throw Error("is not a behaviour list, linked without a heading");
  return list.filter((one) => one?.status === "planned" || one?.status === "later").map((one) => plain(typeof one.name === "string" ? one.name : ""));
}

function paragraph(note, anchor) {
  if (note.kind !== ".md") throw Error("needs to be a Markdown note");
  const [first] = section(note.text, anchor);
  const text = plain(first?.items?.[0] ?? first?.text ?? "");
  if (!text) throw Error("has nothing written there");
  return shorten(text, 400);
}

/** The whole of one linked part, to read where the shelf is. */
function excerpt(path, note, anchor) {
  if (note.kind !== ".md") throw Error("needs to be a Markdown note");
  const { title, heading, blocks } = passage(note.text, anchor);
  const kept = blocks
    .map(({ text, items }) => (items ? { items: items.map(plain).filter(Boolean) } : { text: plain(text) }))
    .filter(({ text, items }) => text || items?.length);
  if (!kept.length) throw Error("has nothing written there");
  return { note: title || path, heading, path, blocks: kept };
}

/**
 * What was done lately, in a note's own words when it has some, and dated by
 * the project's commits. A commit's first line stands in for missing words.
 */
function done(log, { note, commits: paths, ...rest }, follow) {
  if ((!note && !paths) || Object.keys(rest).length) throw Error('needs "changed" to be a link, or to hold a "note" link, "commits" or both');
  if (paths && !Array.isArray(paths)) throw Error('needs "commits" to be a list of paths');
  const text = note && follow(note, paragraph);
  // The note's own date says when it was edited, not when the project moved.
  if (!paths) return { text, date: "", from: note };
  const found = log(paths, note ? 1 : MOST_COMMITS);
  const from = `${found.map(({ id }) => id).join(", ")} to ${paths.join(", ")}`;
  return {
    text: text || found.map(({ subject }) => plain(subject).replace(/([^.!?…])$/, "$1.")).join(" "),
    date: found[0].date,
    from: note ? `${note}, dated by commit ${from}` : `commits ${from}`,
  };
}

function ideas(note, anchor) {
  let found;
  if (note.kind === ".json") found = behaviourIdeas(note, anchor);
  else {
    const under = section(note.text, anchor);
    const listed = under.flatMap((block) => block.items ?? []);
    found = (listed.length ? listed : under.slice(0, 1).map((block) => block.text)).map(plain);
    if (!found.some(Boolean)) throw Error("has nothing written there");
  }
  return found.filter(Boolean).map((text) => shorten(text, 200));
}

/** Refuses a field that would do nothing, which is most likely a slip. */
export function onlyHas(value, known) {
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length) throw Error(`has fields nothing reads: ${unknown.join(", ")}`);
}

/** What one record says, read with the notes it links to. */
export function project(recordPath, committed) {
  const { version: _, root: from, ...record } = load(recordPath, committed);
  if (from !== undefined && from !== "checkout") throw Error('can only set "root" to "checkout"');
  const folder = dirname(recordPath), root = from ? checkout(folder) : folder;
  return tell(record, { open: (path) => read(root, path, committed), log: (paths, most) => commits(root, paths, most) });
}

/** What the shelf says of one project. `open` reads a linked note, and `log` finds commits. */
export function tell(record, { open, log }) {
  onlyHas(record, RECORD);
  if (typeof record.id !== "string" || !ID.test(record.id)) throw Error('needs an "id" of small letters, digits and hyphens');
  if (record.state !== undefined && !states.includes(record.state)) throw Error(`needs "state" to be one of ${states.join(", ")}`);
  const used = new Map();

  const follow = (link, take) => {
    if (typeof link !== "string" || !link) throw Error('needs "stopped" and "changed" links');
    const [path, anchor] = link.split("#");
    try {
      const note = used.get(path) ?? open(path);
      used.set(path, note);
      return take(note, anchor);
    } catch (error) {
      throw Error(`link ${link}: ${error.message}`);
    }
  };

  const links = record.ideas ?? [], back = record.back ?? [record.stopped];
  if (!Array.isArray(links)) throw Error('needs "ideas" to be a list of links');
  if (!Array.isArray(back) || !back.length) throw Error('needs "back" to be a list of links');
  const stopped = follow(record.stopped, paragraph);
  const recent = record.changed && typeof record.changed === "object" ? done(log, record.changed, follow) : null;
  const changed = recent?.text ?? follow(record.changed, paragraph);
  const thoughts = [...new Set(links.flatMap((link) => follow(link, ideas)))].slice(0, MOST_IDEAS);
  const from = [`Stopped: ${record.stopped}`, `Changed: ${recent?.from ?? record.changed}`, links.length && `Ideas: ${links.join(", ")}`];
  const passages = back.map((link) => follow(link, (note, anchor) => excerpt(link.split("#")[0], note, anchor)));
  const revisions = [...used].map(([path, note]) => `${path} ${note.words}`);

  return {
    id: record.id,
    ...(record.state && { state: record.state }),
    title: words(record, "title", 100),
    stopped,
    changed,
    returnLabel: words(record, "returnLabel", 80),
    // Paths and anchors stay as written, so their underscores are not read as emphasis.
    source: `${from.filter(Boolean).join(". ")}. Revisions: ${revisions.join("; ")}.`.replace(/[<>\p{Cc}]/gu, ""),
    ideas: thoughts,
    // A note can hold many projects, so its own date says less than the project's commits.
    updated: recent?.date ?? [...used.values()].map((note) => note.date).sort().at(-1),
    passages,
  };
}

/**
 * The index for every record the selection names, in its order. Any failure
 * fails the whole build, and the error lists each one. With `committed`, the
 * selection, its records and their notes must be just as they were last committed.
 */
export function buildIndex(selectionPath, { committed = false } = {}) {
  const failures = [], projects = [], ids = new Set();
  let records;
  try {
    records = load(selectionPath, committed).records;
    if (!Array.isArray(records) || !records.length || !records.every((path) => typeof path === "string"))
      throw Error('needs a "records" list of record paths');
  } catch (error) {
    throw Error(`${selectionPath}: ${error.message}`);
  }
  for (const path of records) {
    try {
      const one = project(resolve(dirname(selectionPath), path), committed);
      if (ids.has(one.id)) throw Error(`repeats the id ${one.id}`);
      ids.add(one.id);
      projects.push(one);
    } catch (error) {
      failures.push(`${path}: ${error.message}`);
    }
  }
  if (failures.length) throw Error(failures.join("\n"));
  return { version: 1, projects };
}
