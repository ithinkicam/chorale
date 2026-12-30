import { followConversation } from "./events/changes.js";
// The React app's own route, /chorale/react/. The built files are read once, as the server starts, so a
// request can only ever name one of them and never reaches the disk. Off unless CHORALE_REACT_ENABLED is "1".
import { webEntry } from "./entry.js";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isImageId } from "../../../mobile/photos/rules.js";
import { resumeDetails } from "./resume.js";

// From the start of the path, so /chorale/api/room/react is never ours. Serve may drop /chorale.
const route = /^(?:\/chorale)?\/react(?=[/?]|$)/;
const hashed = /-[A-Za-z0-9_-]{8}\.(js|css)$/;
const types = { js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8" };

/** Exact sources for this host and route. Inline scripts are allowed only by the hash of what's in the shell. */
export function policy(host, shell) {
  const own = `https://${host}/chorale/react/assets/`;
  const hashes = [...shell.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(([, code]) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`);
  return [
    "default-src 'none'",
    ["script-src", own, ...hashes].join(" "),
    `style-src ${own}`,
    "style-src-attr 'unsafe-inline'",
    `img-src data: https://${host}/chorale/icon-48.png https://${host}/chorale/icon-180.png https://${host}/chorale/icon-192.png https://${host}/chorale/icon-512.png`,
    `manifest-src https://${host}/chorale/manifest.webmanifest`,
    `worker-src https://${host}/chorale/sw.js`,
    // Not the phone's own API: CSP can't tell a read from a send, so this page has a route of its own.
    `connect-src https://${host}/chorale/check-access https://${host}/chorale/react/api/`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The folder to serve, or null when the route is off. A bad setting leaves it off and the phone page running. */
export function reactRoot(env, warn = console.error) {
  const { CHORALE_REACT_ENABLED: enabled, CHORALE_REACT_ROOT: root } = env;
  if (!enabled || enabled === "0") return null;
  if (enabled !== "1") warn('React route off: CHORALE_REACT_ENABLED must be "1" or "0".');
  else if (!root || !isAbsolute(root)) warn("React route off: CHORALE_REACT_ROOT must be an absolute path.");
  else return root;
  return null;
}

// A link is never followed to a file, so nothing outside the build can be picked up.
const regular = (path) => {
  if (!lstatSync(path).isFile()) throw Error(path + " isn't a plain file");
  return readFileSync(path);
};

/** The page, its policy and its assets, held in memory. The root itself may be a link, to switch releases. */
export function load(root, host) {
  if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host ?? "")) throw Error("No usable host for the content policy");
  const shell = regular(join(root, "index.html"));
  const assets = new Map();
  if (!lstatSync(join(root, "assets")).isDirectory()) throw Error("assets isn't a plain folder");
  for (const entry of readdirSync(join(root, "assets"), { withFileTypes: true })) {
    const kind = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(js|css)$/.exec(entry.name);
    if (kind && entry.isFile())
      assets.set("assets/" + entry.name, { type: types[kind[1]], body: regular(join(root, "assets", entry.name)) });
  }
  // A half-copied build, or one made for another public path, is refused whole.
  const named = [...shell.toString().matchAll(/["']\/chorale\/react\/(assets\/[^"'?#]+)/g)].map(([, name]) => name);
  if (!named.length) throw Error("The page wasn't built for /chorale/react/");
  const missing = named.find((name) => !assets.has(name));
  if (missing) throw Error("The page names a missing file: " + missing);
  const version = /<meta name="chorale-version" content="([a-f0-9]{16})"/.exec(shell.toString())?.[1] ?? null;
  return { shell, assets, version, policy: policy(host, shell.toString()) };
}

// What the live look may see. A conversation also has a key for sending, a queue and a private note
// about where the singer left off, and none of those are passed on.
const listed = ({ address, name, face, status }) => ({ address, name, face, status });
const shown = ({ name, status, transcript, face, turns }) => ({
  name,
  status,
  transcript,
  face: face ?? null,
  turns: turns.map(({ id, by, text, images }) => ({ id, by, text, ...(images?.length && { pictures: images.length }) })),
});

const stopOf = (value) => {
  if (!value || typeof value !== "object") return null;
  const { until } = value;
  return until === null || (typeof until === "number" && Number.isFinite(until)) ? { until } : null;
};

const requestReasons = new Set([
  "question",
  "auth",
  "unsupported-kind",
  "unreadable",
  "partial-list",
  "wrapped-choice",
  "too-many-choices",
  "text-below",
]);

const requestOf = (value) => {
  const { id, heading, text, cut, choices, answered, reason } = value ?? {};
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{32}$/.test(id) ||
    typeof heading !== "string" ||
    typeof text !== "string" ||
    !Array.isArray(choices) ||
    !choices.every((label) => typeof label === "string" && label)
  )
    return null;
  const knownReason = typeof reason === "string" && requestReasons.has(reason) ? reason : null;
  return {
    id,
    heading,
    text,
    cut: cut !== false,
    choices,
    ...(answered === true && { answered: true }),
    ...(knownReason && { reason: knownReason }),
  };
};

// What a page that can send also needs: which session it is, the server's key, what is waiting, any active
// usage stop or permission request, and the singer's note about where they left off, which the read-only look never has.
const talking = ({ snapshot, waiting, key }, left) => {
  const base = shown({
    ...snapshot,
    // A line about a stop or a gap isn't a message, so without an ID nobody can bookmark it.
    turns: snapshot.turns.map((turn) => (turn.stop || turn.gap ? { ...turn, id: undefined } : turn)),
  });
  const open = snapshot.transcript === true && snapshot.readOnly !== true && snapshot.terminalOnly !== true;
  const stop = stopOf(snapshot.stop);
  // Read-only (Antigravity) and no-transcript (folder trust) local agents can still answer permission prompts.
  const canAnswer = snapshot.terminalOnly !== true && !stop && snapshot.status === "blocked";
  const request = canAnswer ? requestOf(snapshot.request) : null;
  const interrupt =
    open &&
    !stop &&
    snapshot.status === "working" &&
    Number.isSafeInteger(snapshot.interrupt?.turn) &&
    snapshot.interrupt.turn >= 0
      ? { turn: snapshot.interrupt.turn }
      : null;
  return {
    ...base,
    ...(open && snapshot.status === "working" && Number.isSafeInteger(snapshot.toolCount) && snapshot.toolCount > 0
      ? { toolCount: snapshot.toolCount } : {}),
    // Validated 32-hex IDs only, and only in talk mode. The read-only look keeps `pictures` count alone.
    turns: base.turns.map((turn, i) => {
      const source = snapshot.turns[i];
      const ids = Array.isArray(source?.images) ? source.images.filter(isImageId) : [];
      return {
        ...turn,
        ...(source?.note === true && { note: true }),
        ...(source?.stop === true && { stop: true }),
        ...(source?.gap === true && { gap: true }),
        ...(ids.length && { images: ids }),
      };
    }),
    key,
    draftKey: snapshot.draftKey ?? null,
    canSend: snapshot.canSend === true,
    canQueue: waiting?.canQueue === true,
    ...(open && stop && snapshot.canSendAnyway === true && { canSendAnyway: true }),
    readOnly: snapshot.readOnly === true,
    terminalOnly: snapshot.terminalOnly === true,
    stopped: !!snapshot.stop,
    ...(stop && { stop }),
    ...(request && { request }),
    ...(interrupt && { interrupt }),
    photos: true,
    queue: waiting?.queue ?? null,
    left: left ?? null,
  };
};

const plain = (value) => (typeof value === "string" && value.trim() ? value : null);
const flags = ({ stopped, remote }) => ({ ...(stopped === true && { stopped: true }), ...(remote === true && { remote: true }) });

// Two who have gone can share a name, so each keeps a list of their own and a message is known only by its ID.
const leftOver = ({ name, items }) => ({
  name,
  items: items.map(({ id, text, photos, sending, why }) => ({ id, text, photos, ...(sending && { sending }), ...(why && { why }) })),
});

/**
 * Everyone, for the page that can send: one answer, with pronouns, how much waits for each, and any messages
 * whose singer has gone.
 */
async function roster(singers, waiting) {
  const agents = await singers.list({ words: true });
  // The list still opens when the queue can't be read. A conversation says what is wrong with it.
  let counts = {}, unsent = [];
  try {
    ({ counts, unsent } = waiting?.(agents) ?? { counts, unsent });
  } catch {}
  return {
    ...(unsent.length && { unsent: unsent.map(leftOver) }),
    agents: agents.map((agent) => {
      const held = counts[agent.address];
      return {
        ...listed(agent),
        pronouns: plain(agent.chosen?.terms?.pronouns),
        ...flags(agent),
        // Anyone can take June's name. Only the Mac knows which conversation is June's.
        ...(agent.pinned === true && { june: true }),
        ...(held && { queued: { waiting: held.waiting, aside: held.aside } }),
      };
    }),
  };
}

/** A running singer's profile, with how to pick up their conversation unless there is a reason not to say. */
async function profile(singers, address, isPrivate) {
  const agent = await singers.about(address);
  if (!agent) return null;
  const { terms, story } = agent.chosen ?? {};
  return {
    ...listed(agent),
    app: agent.app,
    ...flags(agent),
    gender: plain(terms?.gender),
    pronouns: plain(terms?.pronouns),
    story: story ? { about: story.about ?? null, keepsake: story.keepsake ?? null, memories: story.memories ?? [] } : null,
    ...(await resumeDetails(singers, agent, isPrivate)),
  };
}

/** What is left of each plan, and no other part of what a program reported. */
const plans = async (usage) => ({
  plans: (await usage()).map(({ name, limits }) => ({
    name,
    limits: limits.map(({ name, used, resetsAt, minutes, at }) => ({ name, used, resetsAt, minutes, at })),
  })),
});


async function conversation(talk, singer) {
  const found = await talk.look(singer);
  return talking(found, await found.source.left?.().catch(() => null));
}

/** Reads only: the singers running, or one conversation. Answers with null when there is no such singer. */
async function look(singers, address) {
  if (address === undefined) return { agents: (await singers.list()).map(listed) };
  const found = await singers.open(decodeURIComponent(address));
  if (!found) return null;
  return shown(await ((await found.current?.()) ?? found).read());
}

/** True when the request was for this route and has been answered. */
export function reactRoute({ env, host, granted, singers, talk, usage, warn = console.error }) {
  const root = reactRoot(env, warn);
  const { CHORALE_REACT_SEND: send } = env;
  const sending = !!root && !!talk && send === "1";
  if (root && send && !["0", "1"].includes(send)) warn('React sending off: CHORALE_REACT_SEND must be "1" or "0".');
  let build = null;
  if (root)
    try {
      build = load(root, host);
    } catch (error) {
      warn("React route has nothing to serve: " + error.message);
    }
  return (req, res) => {
    if (build && sending && env.CHORALE_WEB_PRIMARY === "1" && req.method === "GET") {
      const location = webEntry(req.url);
      if (location) {
        if (!granted(req.headers, true)) res.writeHead(403).end();
        else res.writeHead(302, { Location: location, "Cache-Control": "no-store" }).end();
        return true;
      }
    }
    const found = root && route.exec(req.url);
    if (!found) return false;
    const path = req.url.slice(found[0].length).split("?")[0].replace(/^\//, "");
    const reading = req.method === "GET" || req.method === "HEAD";
    const answer = (status, headers, body) => (res.writeHead(status, headers).end(req.method === "HEAD" ? undefined : body), true);
    // A page address has no dot in it. Only a page may be opened from the Home Screen or a bookmark.
    const page = !/^(assets|api)(\/|$)/.test(path) && /^[A-Za-z0-9_/-]*$/.test(path);
    // The grant comes first: without it, nothing says whether a file exists.
    if (!granted(req.headers, reading && page)) return answer(403);
    const events = sending && /^api\/talk\/agents\/([^/]+)\/events$/.exec(path);
    if (events) {
      if (req.method !== "GET") return answer(405, { Allow: "GET" });
      (async () => {
        const singer = await singers.open(decodeURIComponent(events[1]));
        if (!singer) return answer(404);
        const { source, snapshot } = await talk.look(singer);
        if (!snapshot.transcript || snapshot.readOnly || snapshot.terminalOnly) return answer(204);
        followConversation(res, source);
      })().catch(() => answer(503));
      return true;
    }
    // Guarded transcript photos, talk mode only. Only 32-hex IDs owned by that singer resolve.
    const imageLine = sending && talk.image && /^api\/talk\/agents\/([^/]+)\/images\/([a-f0-9]{32})(\/small)?$/.exec(path);
    if (imageLine) {
      const [, address, id, small] = imageLine;
      if (req.method !== "GET") return answer(405, { Allow: "GET" });
      (async () => {
        const singer = await singers.open(decodeURIComponent(address));
        if (!singer) return answer(404);
        return talk.image(req, res, singer, id, Boolean(small));
      })().catch(() => answer(503));
      return true;
    }
    // More to read beside a conversation that can be answered. The read-only look has none of it.
    const about = sending && /^api\/talk\/(?:(agents)(?:\/([^/]+)\/profile)?|usage)$/.exec(path);
    if (about) {
      const [, agents, address] = about;
      if (req.method !== "GET") return answer(405, { Allow: "GET" });
      (async () => {
        if (!agents && !usage) return answer(404);
        const found = !agents ? await plans(usage) : address === undefined ? await roster(singers, talk.waiting) : await profile(singers, decodeURIComponent(address), talk.isPrivate);
        return found ? answer(200, { "Content-Type": "application/json" }, JSON.stringify(found)) : answer(404);
      })().catch(() => answer(503));
      return true;
    }
    // Guarded interrupt for verified working singers, behind the same switch and grant.
    const stopLine = sending && talk.interrupt && /^api\/talk\/agents\/([^/]+)\/interrupt$/.exec(path);
    if (stopLine) {
      if (req.method !== "POST") return answer(405, { Allow: "POST" });
      res.setHeader("Cache-Control", "no-store");
      (async () => {
        const singer = await singers.open(decodeURIComponent(stopLine[1]));
        if (!singer) return answer(404);
        return talk.interrupt(req, res, singer);
      })().catch(() => answer(503));
      return true;
    }
    // Sending, at addresses of its own and behind its own switch. The phone's own rules decide what goes.
    const line = sending && /^api\/talk\/(?:agents\/([^/]+)|(queue))$/.exec(path);
    if (line) {
      const [, address, queue] = line;
      if (req.method !== "POST" && (queue || req.method !== "GET")) return answer(405, { Allow: queue ? "POST" : "GET, POST" });
      if (queue) talk.sendBack(req, res);
      else
        (async () => {
          const singer = await singers.open(decodeURIComponent(address));
          if (!singer) return answer(404);
          if (req.method === "POST") return talk.send(req, res, singer);
          return answer(200, { "Content-Type": "application/json" }, JSON.stringify(await conversation(talk, singer)));
        })().catch(() => answer(503));
      return true;
    }
    if (sending && talk.reader && path === "api/reader") {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      res.setHeader("Cache-Control", "no-store");
      talk.reader(req, res);
      return true;
    }
    // Alerts change subscriptions and choices, so they sit behind sending and the grant gate.
    if (sending && talk.push && path === "api/push") {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      res.setHeader("Cache-Control", "no-store");
      talk.push(req, res);
      return true;
    }
    // Bookmarks change something, so they come with sending. The phone's route answers under its own address.
    if (sending && talk.bookmarks && /^api\/bookmarks(\/source)?$/.test(path)) {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      talk.bookmarks(req, res);
      return true;
    }
    // Links to find again change something too, so they come with sending.
    if (sending && talk.links && /^api\/links(?:\/(?:text|picture))?$/.test(path)) {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      talk.links(req, res);
      return true;
    }
    // The Green Room, by the phone's own handlers. The read-only look has none of it.
    const room = sending && /^api\/room(\/react)?$/.exec(path);
    const hall = room && (room[1] ? talk.roomReact : talk.room);
    if (hall) {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      res.setHeader("Cache-Control", "no-store");
      hall(req, res);
      return true;
    }
    // Projects, the ones Cami keeps elsewhere, and notes in their margins. A note changes something, so they come with sending.
    const shelf = sending && /^api\/(projects|shelf|margins)$/.exec(path)?.[1];
    if (shelf && talk[shelf]) {
      req.url = req.url.replace(/^(?:\/chorale)?\/react/, "");
      res.setHeader("Cache-Control", "no-store");
      talk[shelf](req, res);
      return true;
    }
    // Cami's own profile, by the phone's own handler, which checks the grant and the version again.
    if (sending && talk.cami && path === "api/cami") {
      res.setHeader("Cache-Control", "no-store");
      talk.cami(req, res);
      return true;
    }
    // Who has gone home, the way back to them, and calling one of them back. Sending anyone home stays on the phone's page.
    if (sending && talk.away && path === "api/away") {
      res.setHeader("Cache-Control", "no-store");
      talk.away(req, res);
      return true;
    }
    // The live look. There is no way to write here, whatever the page asks.
    const data = /^api\/agents(?:\/([^/]+))?$/.exec(path);
    if (data) {
      if (req.method !== "GET") return answer(405, { Allow: "GET" });
      if (!singers) return answer(503);
      look(singers, data[1]).then(
        (found) => (found ? answer(200, { "Content-Type": "application/json" }, JSON.stringify(found)) : answer(404)),
        () => answer(503),
      );
      return true;
    }
    if (!reading) return answer(405, { Allow: "GET, HEAD" });
    if (!build) return answer(503);
    if (path === "api/version") return answer(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }, JSON.stringify(build.version));
    if (page) {
      res.setHeader("Content-Security-Policy", build.policy);
      return answer(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": build.shell.length }, build.shell);
    }
    const file = build.assets.get(path);
    if (!file) return answer(404);
    // A name with its content's hash never changes, so this device may keep it.
    if (hashed.test(path)) res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    return answer(200, { "Content-Type": file.type, "Content-Length": file.body.length }, file.body);
  };
}
