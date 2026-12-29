import { documentNamed, fileParts } from "../../../../../mobile/reader/paths.js";
import { dayOf } from "../../../../../return/page/shelf.js";
import { Refused } from "../live-adapter";
import { readBeside } from "../talk/mac";

type Document = { key: string; name: string; place: string };
/** What to read: a file named in a conversation, one named beside a project, one the Mac listed, or that list. */
export type Step =
  | { agent: string; path: string }
  | { project: string; base?: string; path: string }
  | { project: string; document: string }
  | { project: string; list: string };

const ask = (query: Record<string, string>, signal: AbortSignal) => readBeside("reader", query, signal);

async function listOf(project: string, signal: AbortSignal): Promise<{ documents: Document[]; unread: number }> {
  const { documents, unread } = await ask({ id: project }, signal);
  if (!Array.isArray(documents)) throw Error("Not a list of files");
  return { documents, unread };
}

/** The Mac decides which file a path means. Nothing else can be opened. */
async function find(step: Exclude<Step, { list: string }>, path: string, signal: AbortSignal): Promise<{ id: string; key: string; same?: boolean }> {
  if ("document" in step) return { id: step.project, key: step.document };
  if ("agent" in step) return ask({ agent: step.agent, path }, signal);
  const found = documentNamed((await listOf(step.project, signal)).documents, path, step.base);
  if (!found) throw new Refused(404);
  return { id: step.project, key: found.key };
}

export async function readStep(step: Step, signal: AbortSignal) {
  if ("list" in step) return { title: step.list, project: step.project, ...(await listOf(step.project, signal)) };
  const { path, heading } = "path" in step ? fileParts(step.path) : { path: "", heading: "" };
  const found = await find(step, path, signal);
  const note = await ask({ id: found.id, document: found.key }, signal);
  if (typeof note.text !== "string") throw Error("Not a file");
  const title: string = note.name || note.place || "File", day = dayOf(note.updated ?? "");
  // The title already says a first heading that is the same.
  const [first, said] = /^\s*#{1,6}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(note.text) ?? [];
  const markdown = note.kind === undefined ? !/\.txt$/i.test(title) : note.kind === "markdown";
  return {
    title, heading, markdown,
    text: markdown && first && said === title ? note.text.slice(first.length) : (note.text as string),
    where: [note.place, day].filter(Boolean).join(" · "),
    other: found.same === false,
    from: { project: found.id, base: note.place as string | undefined },
  };
}
