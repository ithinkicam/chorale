// node return/own/read.js [--json]
// Reads the projects Cami keeps outside this repository, as her private selection
// names them. The phone server runs it with --json. Without it, it says on this Mac
// which projects will show, and why any won't.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { json, onlyHas, tell } from "../index/index.js";
import { plainlyHeaded } from "../index/notes.js";
import { commits, read } from "../index/source.js";

export const usual = () => process.env.CHORALE_SHELF || join(homedir(), ".local/share/chorale/shelf");
const chorale = new URL("../selection.json", import.meta.url);

/** Whether it is there, and only this Mac account can open it. */
function isPrivate(path, kind) {
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found && (!found[kind]() || found.uid !== process.getuid() || found.mode & 0o077)) throw Error(`${path} isn't private`);
  return !!found;
}

/** The ids on Chorale's own shelf, since a thought is kept under its project's id. */
function takenIds() {
  const { records } = json(readFileSync(chorale, "utf8"));
  return new Set(records.map((path) => json(readFileSync(new URL(path, chorale), "utf8")).id));
}

/** Her private selection, once nobody else could have written it. Null when there is none. */
export function chosen(folder) {
  const file = join(folder, "selection.json");
  if (!isPrivate(folder, "isDirectory") || !isPrivate(file, "isFile")) return null;
  const { version, homes, projects, ...rest } = json(readFileSync(file, "utf8")) ?? {};
  if (version !== 1) throw Error("The selection is not a version 1 file");
  onlyHas(rest, []);
  if (!homes || !Object.entries(homes).every(([name, path]) => /^[a-z][a-z0-9-]*$/.test(name) && typeof path === "string" && isAbsolute(path)))
    throw Error('"homes" needs a small plain name and a whole path for each');
  if (!Array.isArray(projects)) throw Error('The selection needs a "projects" list');
  return { homes: new Map(Object.entries(homes)), projects };
}

/** Reads what a record links to, from the homes and nowhere else. */
function reach(homes) {
  const split = (link) => {
    const [, name, path] = /^([a-z][a-z0-9-]*):(.+)$/.exec(link) ?? [];
    if (!homes.has(name)) throw Error("needs to start with the name of a home");
    return { root: homes.get(name), path };
  };
  return {
    open(link) {
      const { root, path } = split(link);
      const note = read(root, path);
      plainlyHeaded(note.text);
      return note;
    },
    log(links, most) {
      const all = links.map(split);
      if (new Set(all.map(({ root }) => root)).size !== 1) throw Error('needs "commits" from one home');
      return commits(all[0].root, all.map(({ path }) => path), most);
    },
  };
}

function own(record, from) {
  const { stopped, changed, back = [], ideas = [] } = record ?? {};
  // A commit's first line was written for other eyes, so it never stands in for words.
  if (changed?.commits && !changed.note) throw Error('needs a "note" beside "commits"');
  for (const link of [stopped, changed?.note ?? changed, back, ideas].flat())
    if (typeof link === "string" && !/^[^#]+#[^#]+$/.test(link)) throw Error(`link ${link}: needs to name a heading`);
  const { group, lead, read: whole = [], ...fields } = record;
  if (!Array.isArray(whole) || !whole.every((link) => typeof link === "string" && /^[a-z][a-z0-9-]*:[^#]+\.(?:md|txt)$/.test(link)))
    throw Error('needs "read" to list whole Markdown or text notes, each with its home');
  if (group !== undefined && (typeof group !== "string" || !group.trim() || group.length > 60 || /[<>\p{Cc}]/u.test(group)))
    throw Error("needs a short group name");
  if (lead !== undefined && (typeof lead !== "string" || !/^[\p{L}][\p{L} .’-]{0,49}$/u.test(lead)))
    throw Error("needs a singer name");
  const told = tell(fields, from);
  if (lead) told.lead = lead;
  if (group) told.group = group.trim();
  // A note's own title was never chosen, so its place stands in for it.
  const passages = told.passages.map((one) => ({ ...one, note: one.path }));
  return { ...told, passages, mark: createHash("sha256").update(told.changed).digest("hex").slice(0, 16) };
}

/** The projects that can be shown, and what is wrong with the others. A selection that can't be trusted throws. */
export function readOwn(folder = usual()) {
  const selection = chosen(folder), projects = [], problems = [];
  if (!selection) return { projects, problems };
  const from = reach(selection.homes), ids = takenIds();
  for (const [at, record] of selection.projects.entries()) {
    try {
      const one = own(record, from);
      if (ids.has(one.id)) throw Error(`repeats the id ${one.id}`);
      ids.add(one.id);
      projects.push(one);
    } catch (error) {
      problems.push(`${typeof record?.id === "string" ? record.id : "Project " + (at + 1)}: ${error.message}`);
    }
  }
  return { projects, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { projects, problems } = readOwn();
    if (process.argv[2] === "--json") process.stdout.write(JSON.stringify({ projects, unread: problems.length }));
    else {
      console.log(projects.map(({ id }) => "Will show: " + id).join("\n") || "No project will show.");
      for (const problem of problems) console.error("Won't show: " + problem);
      if (problems.length) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
