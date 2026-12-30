import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { liveApis, pushApi } from "./phone-api.js";
import { camiApi, camiStore } from "./phone/cami.js";
import { diagramApi } from "./phone/diagram.js";
import { grantGate } from "./phone/grant.js";
import { hearTerminal } from "./phone/answers/changes.js";
import { reactRoute } from "./phone/answers/react.js";
import { connectSeat } from "./phone/lyra/terminal/bridge.js";
import { lyraApi, lyraTransport } from "./phone/lyra/api.js";
import { lyraHistory } from "./phone/lyra/history.js";
import { lyraMemory } from "./phone/lyra/memory.js";
import { rememberApi } from "./phone/lyra/remember.js";
import { bookmarkStore } from "../shared/choir/room/bookmarks/store.js";
import { hashMarkedPrivate, inPrivateFolder, markedPrivate } from "../shared/choir/room/left.js";
import { linkStore } from "../shared/choir/room/records/links/store.js";
import { linksApi } from "./phone/answers/links/api.js";
import { linkCollector } from "./phone/answers/links/collect.js";
import { marginStore } from "../return/margins/store.js";
import { projectsApi } from "../return/index/api.js";
import { ownApi } from "../return/own/api.js";
import { homeApi } from "./phone/answers/home/api.js";
import { absent } from "./phone/answers/home/away.js";
import { homecoming } from "./phone/answers/home/home.js";
import { bookmarksApi } from "./phone/answers/bookmarks.js";
import { marginsApi } from "./phone/answers/margins.js";
import { readApart, readerApi } from "./phone/answers/reader.js";
import { usageApi } from "./phone/answers/usage.js";
import { usageReader } from "../shared/choir/room/usage/reader.js";
import { showings } from "./phone/alerts/showing.js";
const exec = promisify(execFile);
async function run(file, args, { timeout = 6000 } = {}) {
  const { stdout } = await exec(file, args, { timeout, maxBuffer: 2000000 });
  return { code: 0, stdout };
}
// When Cami last sent each singer something from a phone.
const fromPhone = new Map();
// What each phone has on its screen.
const screens = showings();
// Whether the phone's list still holds a message for a singer.
let holds = () => false;
async function live(config) {
  const { agentDirectory } = await import("./phone/agents.js");
  const { followJune } = await import("./phone/june.js");
  const { savedSingers } = await import("./phone/seats.js");
  const { coreWith, phoneQueue, queueFolder } = await import("./phone/queue.js");
  const { pictureAt, withPhotos } = await import("./phone-images.js");
  const {
    host,
    login,
    agents: pinned = {},
    ...pin
  } = JSON.parse(await readFile(config, "utf8"));
  const agents = process.env.CHORALE_AGENTS
    ? JSON.parse(await readFile(process.env.CHORALE_AGENTS, "utf8"))
    : pinned;
  const june = followJune({
    pin,
    singers: savedSingers,
    run,
    allow: agents.allow,
    approvals: agents.approvals,
  });
  const directory = agentDirectory({
    run,
    pinned: june.where,
    sendEnabled: agents.sendEnabled,
    allow: agents.allow,
    sendWhileWorking: agents.sendWhileWorking,
    approvals: agents.approvals,
    singers: savedSingers,
  });
  const queue = phoneQueue({
    folder: queueFolder(),
    hc: coreWith(run),
    resolve: (target) =>
      target.june ? june.source.current() : directory.open(target.address),
    photos: (text, images) => withPhotos(text, images, run),
    sent: (address) => fromPhone.set(address, Date.now()),
  });
  holds = queue.holds;
  // Phones pause a page in the background, so the waiting is done here.
  setInterval(
    () => queue.tick().catch((e) => console.error("Phone queue:", e.message)),
    1000,
  );
  const home = homecoming({ run, singers: savedSingers, queue, june: pin.session, callBack: agents.callBack });
  const granted = grantGate("1", { host, login });
  const open = (address) => (address ? directory.open(address) : june.source.current());
  async function isPrivate(session, folders) {
    if (await markedPrivate(process.env, session)) return true;
    return (await Promise.all(folders.map(inPrivateFolder))).includes(true);
  }
  const links = linkStore({ closed: async (hash, path) => (await hashMarkedPrivate(process.env, hash)) || inPrivateFolder(path) });
  const collect = linkCollector({ resting: directory.resting, open, store: links, isPrivate, isClosed: inPrivateFolder, ours: [host] });
  setInterval(() => collect().catch(() => console.error("Links couldn’t be collected.")), 30000);
  return {
    links: linksApi({ host, login, granted, store: links, read: readApart, draw: (path, signal) => pictureAt(path, run, "large", signal), isPrivate: inPrivateFolder }),
    ...liveApis({ host, login, granted, source: june.source, directory, queue, screens }),
    directory,
    isPrivate,
    bookmarks: bookmarksApi({
      host,
      login,
      granted,
      store: bookmarkStore(),
      open,
      isPrivate,
    }),
    // Only for a singer the phone lists, and as the terminal itself says.
    async folderOf(address) {
      const one = (await directory.list()).find((agent) => agent.address === address);
      if (!one || one.remote) return null;
      return JSON.parse((await run(homedir() + "/.local/bin/herdr-core", ["get", address, "--json"])).stdout).cwd;
    },
    home: homeApi({ host, login, granted, home }),
    away: homeApi({ host, login, granted, home: absent({ home, june: june.where }) }),
  };
}
async function alerts(config, dir, contact) {
  const { pushStore } = await import("./phone/alerts/push.js");
  const { watchHerdr } = await import("./phone/alerts/watch.js");
  const { savedSingers } = await import("./phone/seats.js");
  const { followJune } = await import("./phone/june.js");
  const { alerting } = await import("./phone/alerts/alerting.js");
  const { singerTurns } = await import("./phone/alerts/turns.js");
  const { agentSource, identify } = await import("./phone-source.js");
  const { host, login, agents, ...pin } = JSON.parse(
    await readFile(config, "utf8"),
  );
  const june = followJune({ pin, singers: savedSingers, run });
  if (!/^(mailto:\S+@\S+|https:\/\/\S+)$/.test(contact))
    throw Error("CHORALE_PUSH_CONTACT must be a mailto: address or https: URL");
  const store = await pushStore(dir);
  const core = homedir() + "/.local/bin/herdr-core";
  const alerter = alerting({
    store,
    contact,
    words: (alert) => june.alert(alert),
    fromPhone: (address) => fromPhone.get(address),
    shows: screens.shows,
    async get(address) {
      try {
        return JSON.parse((await run(core, ["get", address, "--json"])).stdout);
      } catch (error) {
        if (error.code === 3) return null;
        throw error;
      }
    },
    async began(record, since) {
      const found = await identify(record, { address: record.address, run });
      if (!found?.path) return { asked: false, cut: false };
      return agentSource({ ...found, run }).since(since);
    },
  });
  const turns = singerTurns({ finished: alerter.finished, holds });
  watchHerdr(core, {}, alerter.needs, undefined, undefined, (alert) => alert, (line) => { hearTerminal(line); turns.take(line); }, 0);
  setInterval(() => alerter.tick(turns), 5000);
  return pushApi({ host, login, store });
}
const api = process.env.CHORALE_PIN
  ? await live(process.env.CHORALE_PIN)
  : null;
async function contact(dir) {
  if (process.env.CHORALE_PUSH_CONTACT) return process.env.CHORALE_PUSH_CONTACT;
  try {
    return (await readFile(dir + "/contact", "utf8")).trim();
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const sender =
  process.env.CHORALE_PIN && process.env.CHORALE_PUSH
    ? await contact(process.env.CHORALE_PUSH)
    : null;
const push = sender
  ? await alerts(process.env.CHORALE_PIN, process.env.CHORALE_PUSH, sender)
  : null;
const identity = process.env.CHORALE_PIN
  ? JSON.parse(await readFile(process.env.CHORALE_PIN, "utf8"))
  : {};
const allowed = grantGate(process.env.CHORALE_REQUIRE_GRANT, identity);
const checkGrant = grantGate("1", identity);
const cami = camiApi({ ...identity, granted: checkGrant, store: camiStore() });
const rehearsal = lyraTransport({ ...identity, granted: checkGrant }, connectSeat());
const lyraList = lyraMemory();
const remember = rememberApi({ ...identity, granted: checkGrant, store: lyraList });
const lyra = lyraApi({
  ...identity,
  granted: checkGrant,
  store: lyraHistory(),
  memory: lyraList,
  // Loaded when she is first spoken to, so the phone works without her.
  reply: async (messages, remembered) => (await import("./phone/lyra/run.js")).lyraReply(messages, remembered),
});
const shelf = ownApi({ granted: checkGrant });
const projects = projectsApi({ granted: checkGrant });
const margins = marginsApi({ ...identity, granted: checkGrant, store: marginStore() });
const reader = readerApi({ ...identity, granted: checkGrant, folderOf: api?.folderOf });
// One reader for both pages, so each program is still asked at most every five minutes.
const readUsage = usageReader();
const plans = usageApi({ ...identity, granted: checkGrant, read: readUsage });
const diagram = diagramApi(identity);
// Always behind the grant, whether or not the rest of the server is yet.
const react = reactRoute({ env: process.env, host: identity.host, granted: checkGrant, singers: api?.directory, talk: api && { ...api.talk, reader, bookmarks: api.bookmarks, links: api.links, away: api.away, isPrivate: api.isPrivate, push, projects, shelf, margins, room: api.room, roomReact: api.roomReact, cami }, usage: readUsage });
const dir = new URL("../artifacts/phone/", import.meta.url);
const files = {
  "": ["index.html", "text/html; charset=utf-8"],
  "version.txt": ["version.txt", "text/plain; charset=utf-8"],
  "sw.js": ["sw.js", "text/javascript; charset=utf-8"],
  ...Object.fromEntries(
    [48, 180, 192, 512].map((size) => [
      `icon-${size}.png`,
      [`icon-${size}.png`, "image/png"],
    ]),
  ),
  "manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
};
const previews = /^(?:\/chorale)?\/previews\/([a-z][a-z-]*)?$/;
const framed = /^(?:\/chorale)?\/previews\/([a-z][a-z-]*)\/page$/;
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  );
  if (react(req, res)) return;
  // The probe always enforces the grant, even before rollout. It returns no session data.
  if (
    req.method === "GET" &&
    ["/check-access", "/chorale/check-access"].includes(req.url)
  ) {
    const pass = checkGrant(req.headers, true);
    res
      .writeHead(pass ? 200 : 403, {
        "Content-Type": "text/plain; charset=utf-8",
      })
      .end(pass ? "Chorale access verified" : "Chorale access not verified");
    return;
  }
  const entry =
    req.method === "GET" &&
    (["/", "/chorale", "/chorale/"].includes(req.url.split("?")[0]) ||
      previews.test(req.url.split("?")[0]));
  if (!allowed(req.headers, entry)) {
    res.writeHead(403).end();
    return;
  }
  if (api && /^(?:\/chorale)?\/api\/june(?:\/images\/[a-f0-9]{32}(?:\/small)?)?$/.test(req.url))
    return api.june(req, res);
  if (api && /^(?:\/chorale)?\/api\/agents(?:\/|$)/.test(req.url))
    return api.agents(req, res);
  if (api && /^(?:\/chorale)?\/api\/faces\//.test(req.url))
    return api.faces(req, res);
  if (api && /^(?:\/chorale)?\/api\/room\/react(?:\?|$)/.test(req.url))
    return api.roomReact(req, res);
  if (api && /^(?:\/chorale)?\/api\/room(?:\?|$)/.test(req.url))
    return api.room(req, res);
  if (api && ["/api/home", "/chorale/api/home"].includes(req.url))
    return api.home(req, res);
  if (api && ["/api/cami", "/chorale/api/cami"].includes(req.url))
    return cami(req, res);
  if (api && ["/api/lyra/rehearsal", "/chorale/api/lyra/rehearsal"].includes(req.url))
    return rehearsal(req, res);
  if (api && ["/api/lyra", "/chorale/api/lyra"].includes(req.url))
    return lyra(req, res);
  if (api && ["/api/lyra/memory", "/chorale/api/lyra/memory"].includes(req.url))
    return remember(req, res);
  if (api && ["/api/shelf", "/chorale/api/shelf"].includes(req.url))
    return shelf(req, res);
  if (api && /^(?:\/chorale)?\/api\/margins(?:\?|$)/.test(req.url))
    return margins(req, res);
  if (api && /^(?:\/chorale)?\/api\/bookmarks(?:\/source)?(?:\?|$)/.test(req.url))
    return api.bookmarks(req, res);
  if (api && /^(?:\/chorale)?\/api\/reader(?:\?|$)/.test(req.url))
    return reader(req, res);
  if (api && ["/api/usage", "/chorale/api/usage"].includes(req.url))
    return plans(req, res);
  if (api && /^(?:\/chorale)?\/api\/diagram\?/.test(req.url))
    return diagram(req, res);
  if (push && ["/api/push", "/chorale/api/push"].includes(req.url))
    return push(req, res);
  const inside = req.method === "GET" && framed.exec(req.url.split("?")[0]);
  const outside = req.method === "GET" && previews.exec(req.url.split("?")[0]);
  if (inside || outside) {
    const file = inside ? inside[1] + ".page.html" : (outside[1] ?? "index") + ".html";
    try {
      const page = await readFile(new URL("previews/" + file, dir));
      // The sandbox gives a preview an origin of its own, so it can't read the
      // drafts or settings the real page keeps at this address. Its frame can
      // open nothing else.
      res.setHeader(
        "Content-Security-Policy",
        (inside ? "sandbox allow-scripts allow-forms; frame-ancestors 'self'" : "frame-src 'self'; frame-ancestors 'none'") +
          "; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'",
      );
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
    } catch {
      res.writeHead(404).end();
    }
    return;
  }
  const name = req.url.split("?")[0].replace(/^\/(chorale(\/|$))?/, "");
  if (!["GET", "HEAD"].includes(req.method) || !Object.hasOwn(files, name)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const [file, type] = files[name];
    const body = await readFile(new URL(file, dir));
    res
      .writeHead(200, { "Content-Type": type, "Content-Length": body.length })
      .end(body);
  } catch {
    res.writeHead(503).end();
  }
});
server.listen(Number(process.env.CHORALE_PORT ?? 46327), "127.0.0.1", () =>
  process.send?.(server.address().port),
);
