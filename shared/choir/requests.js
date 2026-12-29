import { revise, reword } from "./people.js";

// The roster mod runs this. It can read files here but not change them.
export const requestsIn = (room) => room + "/profiles";
const named = /^(\d{13})-[0-9a-f]{12}\.json$/;
const patience = 24 * 3600000;

async function waiting(folder, fs) {
  const names = await fs.readdir(folder).catch(() => []);
  const found = [];
  for (const name of names.filter((n) => named.test(n)).sort()) {
    const path = folder + "/" + name;
    const text = await fs.readFile(path, "utf8").catch(() => null);
    if (text === null) continue;
    let request = null;
    try {
      request = JSON.parse(text);
    } catch {}
    found.push({ path, at: Number(named.exec(name)[1]), request });
  }
  return found;
}

const ownerOf = (saved, session) =>
  Object.entries(saved?.people ?? {}).find(
    ([, p]) => Array.isArray(p?.sessions) && p.sessions.includes(session),
  )?.[0];

/** One singer as they will be once the requests already waiting are saved. */
export async function ahead(folder, fs, person) {
  let next = person;
  for (const { request } of await waiting(folder, fs))
    if (person.sessions.includes(request?.session) && request.changes)
      next = revise(next, request.changes) ?? next;
  return next;
}

/**
 * Gives each singer the words and story they asked for. A request can only reach the
 * singer whose conversation left it, and waits a day for one not yet known.
 */
export async function answerRequests({ folder, fs, read, write, discard, now = Date.now }) {
  const requests = await waiting(folder, fs);
  if (!requests.length) return;
  // Nothing may wait between this read and the write below.
  const saved = read();
  let next = saved;
  const finished = [];
  for (const { path, at, request } of requests) {
    const { session, changes } = request ?? {};
    const valid = typeof session === "string" && !!changes && typeof changes === "object";
    const id = valid ? ownerOf(next, session) : null;
    if (id) next = reword(next, id, changes) ?? next;
    if (id || !valid || now() - at > patience) finished.push(path);
  }
  if (next !== saved) write(next);
  // Left in place, an old request would undo a newer choice.
  if (finished.length) await discard(finished);
}
