import { readJson, trusted, trustedWrite } from "../../phone-api.js";
import { ID } from "../../../shared/choir/room/bookmarks/store.js";

const route = /^(?:\/chorale)?\/api\/bookmarks(\/source)?(?:\?|$)/;
const address = /^(?:t[0-9a-z]+)?$/;
const refusals = { WORDS: 400, LONG: 413, SECRET: 422, FULL: 507 };
const refuse = (status) => {
  throw Object.assign(Error("Refused"), { status });
};
const only = (value, names) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === names;

/**
 * The passages Cami keeps from one conversation. The phone names a singer the
 * server already lists and the draft key it last saw there. The session itself
 * comes from the server, so no request can ask for another conversation's.
 */
export function bookmarksApi({ host, login, granted, store, open, isPrivate }) {
  async function conversation(agent, saw) {
    if (typeof agent !== "string" || !address.test(agent) || typeof saw !== "string" || !saw) refuse(400);
    const source = await open(agent);
    const { session, draftKey, folders } = source?.keeping?.() ?? {};
    if (!session) refuse(404);
    if (draftKey !== saw) refuse(409);
    return { source, session, folders, closed: () => isPrivate(session, folders) };
  }

  async function listing({ session, closed }) {
    const { own, choir, unread } = await store.read(session);
    if (unread) console.error(`Bookmarks: ${unread} can’t be read.`);
    const here = new Set(own.map(({ shared }) => shared));
    return {
      bookmarks: own.map(({ shared, ...one }) => ({ ...one, choir: !!shared })),
      elsewhere: choir.filter(({ id }) => !here.has(id)),
      ...((await closed()) ? { private: true } : {}),
      ...(unread ? { unread } : {}),
    };
  }

  async function add({ source, session, folders, closed }, wanted) {
    if (!only(wanted, "choir,end,source,start,text") || typeof wanted.choir !== "boolean") refuse(400);
    // Without its folder, nobody can say that the conversation isn't private.
    if (!folders.length) refuse(503);
    if (await closed()) refuse(423);
    if (!(await source.message(wanted.source))) refuse(404);
    // It can be marked private, or change hands, while the transcript is read.
    if (await closed()) refuse(423);
    await store.keep(session, wanted);
  }

  async function change({ agent, saw, ...act }) {
    const here = await conversation(agent, saw);
    if (only(act, "add")) await add(here, act.add);
    else if (only(act, "remove") && ID.test(act.remove)) await store.remove(here.session, act.remove);
    else if (only(act, "takeDown") && ID.test(act.takeDown)) await store.takeDown(act.takeDown);
    else refuse(400);
    return listing(here);
  }

  async function look(url) {
    const { searchParams: query } = new URL(url, "http://bookmarks");
    const here = await conversation(query.get("agent") ?? "", query.get("saw"));
    if (!route.exec(url)[1]) return listing(here);
    // Only a passage she kept can bring back its message.
    const one = (await store.read(here.session)).own.find(({ id }) => id === query.get("id"));
    return (one && (await here.source.message(one.source))) || refuse(404);
  }

  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || !granted(h)) return fail(403);
    const writing = req.method === "POST";
    if (!writing && req.method !== "GET") return fail(403);
    if (writing && !trustedWrite(h, host)) return fail(403);
    try {
      let input;
      if (writing) {
        input = await readJson(req, 40000);
        if (!input || typeof input !== "object" || Array.isArray(input) || req.url.includes("?") || route.exec(req.url)[1]) refuse(400);
      }
      const answer = writing ? await change(input) : await look(req.url);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(answer));
    } catch (error) {
      // What went wrong could name private files, so only a number leaves.
      fail(typeof error === "number" ? error : (refusals[error?.code] ?? error?.status ?? 503));
    }
  };
}
