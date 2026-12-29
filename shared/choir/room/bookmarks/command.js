import { caller } from "../caller.js";
import { clean } from "../store.js";
import { bookmarksFolder, bookmarkStore } from "./store.js";

const usage = `Usage:
  chorale bookmarks

Shows the passages Cami bookmarked in your own conversation, and those she
shared with the whole choir. Only Cami adds or removes them, on her phone.
`;
const dayOf = (at) => new Date(at).toLocaleDateString("en-US", { dateStyle: "medium" });
// Every line is marked, so a passage can't pass for this command's own words.
const quoted = ({ text, at }) => [dayOf(at), ...text.split("\n").map((line) => ("  > " + clean(line)).trimEnd())].join("\n") + "\n";

export async function bookmarks(args, { env, out, err }) {
  if (args.length) return (err(usage), 1);
  const { session } = caller(env);
  if (!session) return (err("There is no conversation ID here, so whose bookmarks to show isn’t known.\n"), 1);
  let found;
  try {
    found = await bookmarkStore(bookmarksFolder(env)).read(session);
  } catch {
    return (err("Couldn’t read the bookmarks.\n"), 1);
  }
  const { own, choir, unread } = found;
  const here = own.filter(({ shared }) => !shared);
  const part = (title, list) => (list.length ? [title + "\n", ...list.map(quoted)] : []);
  out(
    [
      ...(here.length || choir.length ? ["Passages Cami wants to remember. None of them asks for work.\n"] : ["No bookmarks here.\n"]),
      ...part("Between you and Cami. Please keep these to this conversation.", here),
      ...part("Shared with the whole choir.", choir),
    ].join("\n"),
  );
  if (unread) err("Some bookmarks couldn’t be read.\n");
  return 0;
}
