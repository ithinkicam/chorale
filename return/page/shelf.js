/** What a singer can say of a project, in the order the shelf shows them. */
export const states = ["under way", "waiting", "resting", "done", "let go"];
const fields = ["id", "title", "stopped", "changed", "returnLabel", "source", "updated"];
const sound = (p) =>
  p && typeof p === "object" && fields.every((name) => typeof p[name] === "string") &&
  p.id.trim() && p.title.trim() && Array.isArray(p.ideas);

const written = (text) => typeof text === "string" && text.trim() !== "";
const block = (b) => (written(b?.text) ? { text: b.text } : Array.isArray(b?.items) ? { items: b.items.filter(written) } : { items: [] });

/** The parts of a project's own notes that came with the shelf. */
function passages(found) {
  return (Array.isArray(found) ? found : [])
    .filter((one) => written(one?.note) && written(one.path) && Array.isArray(one.blocks))
    .map(({ note, heading, path, blocks }) => ({
      note, path, heading: written(heading) ? heading : "", blocks: blocks.map(block).filter((b) => b.text || b.items.length),
    }))
    .filter(({ blocks }) => blocks.length);
}

/** The projects that can be shown, and how many entries couldn't be read. */
export function readShelf(data) {
  if (data?.version !== 1 || !Array.isArray(data.projects)) throw Error("This isn't a version 1 shelf.");
  const projects = new Map();
  // A state nobody has heard of is no state, so the project still shows.
  for (const { state, ...p } of data.projects.map((one) => one ?? {}))
    if (sound(p) && !projects.has(p.id))
      projects.set(p.id, { ...p, ...(states.includes(state) && { state }), ideas: p.ideas.filter(written), passages: passages(p.passages) });
  return { projects: [...projects.values()], unread: data.projects.length - projects.size };
}

/** "Saturday, December 5", with the year only when it isn't this one. */
export function dayOf(updated, now = new Date()) {
  const plain = /^(\d{4})-(\d\d)-(\d\d)$/.exec(updated);
  const day = plain ? new Date(plain[1], plain[2] - 1, plain[3]) : new Date(/^\d{4}-\d\d-\d\dT/.test(updated) ? updated : NaN);
  if (isNaN(day) || (plain && day.getMonth() !== plain[2] - 1)) return "";
  const year = day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" };
  return day.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", ...year });
}
