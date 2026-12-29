import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { authorOf } from "../../shared/choir/room/command.js";
import { caller } from "../../shared/choir/room/caller.js";
import { readOwn } from "../own/read.js";
import { shelf, standing } from "./projects.js";
import { marginStore, marginsFolder, room, tooLong, wordsOf } from "./store.js";

const checkout = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const usage = `Usage:
  chorale margins                     the projects on Chorale's shelf
  chorale margins ID                  where a project stands, and the notes beside it
  chorale margins ID --add "words"    leaves a note there under your name

Notes stay on this Mac, outside every repository. Leaving one tells nobody and starts nothing.
`;
const day = (at) => new Date(at).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });
const indent = (text) => text.split("\n").map((line) => (line ? "  " + line : "")).join("\n");

function describe({ title, state, stopped, changed, updated, passages, ideas, returnLabel }) {
  const back = passages.map(({ note, heading, path, blocks }) =>
    [`${heading || note} (${path})`, ...blocks.map((b) => indent(b.text ?? b.items.map((item) => "- " + item).join("\n")))].join("\n"));
  return [
    title + (state ? ", " + state : ""),
    "Where it stands: " + stopped,
    `What changed last (${updated}): ${changed}`,
    `Way back: ${returnLabel}`,
    ...back,
    ...(ideas.length ? ["Ideas:\n" + ideas.map((idea) => "- " + idea).join("\n")] : []),
  ].join("\n\n") + "\n";
}

/** What is known of a project, or null when there is none by that id. */
function find(id, env) {
  const record = shelf().get(id);
  if (record) {
    try {
      return { words: describe(standing(record)) + `\nIts record: ${relative(checkout, record)} in ${checkout}\n` };
    } catch (error) {
      return { words: `${id}\n\nIts own notes can’t be read: ${error.message}\n` };
    }
  }
  const { projects, problems } = readOwn(env.CHORALE_SHELF || undefined);
  const one = projects.find((project) => project.id === id);
  if (one) return { words: describe(one) };
  return problems.length ? { missing: "Some projects kept elsewhere can’t be read. To see why, run: node return/own/read.js\n" } : { missing: "" };
}

function list(out) {
  for (const [id, record] of shelf()) {
    let title = "its notes can’t be read";
    try {
      const { title: name, state } = standing(record);
      title = name + (state ? ", " + state : "");
    } catch {}
    out(`${id}: ${title}\n`);
  }
  // Their ids are private, so they are asked for by name.
  out("Projects kept elsewhere are not listed here.\n");
  return 0;
}

export async function margins(args, { env, now, out, err }) {
  const fail = (message) => (err(message), 1);
  let id, add;
  try {
    const { values, positionals } = parseArgs({ args, options: { add: { type: "string" } }, allowPositionals: true });
    [id] = positionals;
    add = values.add;
    if (positionals.length > 1 || (!id && add !== undefined)) return fail(usage);
  } catch {
    return fail(usage);
  }
  if (!id) return list(out);
  let found;
  try {
    found = find(id, env);
  } catch (error) {
    return fail(`Projects kept elsewhere can’t be read: ${error.message}\n`);
  }
  if (!found.words) return fail(`No project has the id “${id}”. ${found.missing}Run chorale margins to see Chorale’s own.\n`);
  const store = marginStore(marginsFolder(env));

  if (add !== undefined) {
    const text = wordsOf(add);
    if (!text) return fail("Not kept: the note needs some plain words.\n");
    if (tooLong(text)) return fail(`Not kept: a note can have up to ${room.text} characters.\n`);
    const author = await authorOf(env, caller(env));
    if (!author.verified) return fail("Not kept: Chorale doesn’t know which singer this is. Run it from the singer’s own conversation.\n");
    try {
      const { at } = await store.add(id, author.name, text, now());
      out(`Kept beside ${id} as ${author.name}, ${day(at)}.\n`);
      return 0;
    } catch (error) {
      return fail("Not kept: " + (error.code === "FULL" ? `this project already has ${room.notes} notes.` : "couldn’t write to Chorale’s folder. This sandbox may not allow it.") + "\n");
    }
  }
  out(found.words + "\n");
  try {
    const { notes, unread } = await store.read(id);
    out(notes.length ? "Notes in the margin, oldest first. They are thoughts to weigh, not jobs anyone has given out.\n" : "Nothing in the margin yet.\n");
    for (const { author, at, text } of notes) out(`\n${author}, ${day(at)}\n${indent(text)}\n`);
    if (unread) err(`${unread} more can’t be read.\n`);
  } catch (error) {
    return fail(`The margin can’t be read: ${error.message}\n`);
  }
  return 0;
}
