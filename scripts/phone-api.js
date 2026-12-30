import { validImages } from "./phone-images.js";
import { randomUUID } from "node:crypto";
import { faceSvg } from "../shared/choir/faces.js";
import {
  clean,
  isId,
  length,
  limits,
  points,
  stacked,
} from "../shared/choir/room/store.js";
import { credential } from "../shared/choir/room/credential.js";
import { camiMarks } from "../shared/choir/room/reaction-marks.js";
import { roomNotes, roomPost, roomReact } from "./phone/room.js";
import { asBefore } from "./phone/alerts/choices.js";

export const trusted = (h, host, login) =>
  !!login &&
  !!host &&
  h.host === host &&
  h["tailscale-user-login"] === login &&
  (!h.origin || h.origin === "https://" + host) &&
  (!h["sec-fetch-site"] || h["sec-fetch-site"] === "same-origin");

export const trustedWrite = (h, host) =>
  h.origin === "https://" + host &&
  h["x-chorale"] === "1" &&
  h["content-type"] === "application/json";

export async function readJson(req, limit) {
  let body = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw 413;
  }
  try {
    return JSON.parse(body);
  } catch {
    throw 400;
  }
}

export function pushApi({ host, login, store }) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login)) return fail(403);
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET")
      return res.end(JSON.stringify({ publicKey: store.publicKey }));
    if (req.method !== "POST" || !trustedWrite(req.headers, host))
      return fail(403);
    try {
      const { off, choices, ...sub } = await readJson(req, 4000);
      if (off === true) {
        if (typeof sub.endpoint !== "string") return fail(400);
        await store.forget(sub.endpoint);
        return res.end('{"ok":true}');
      }
      await store.add(sub);
      if (choices !== undefined) await store.choose(sub.endpoint, choices);
      res.end(JSON.stringify({ ok: true, choices: store.chosen(sub.endpoint), usual: asBefore }));
    } catch (code) {
      fail(typeof code === "number" ? code : 400);
    }
  };
}

const validId = (id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
const validAnswer = ({ id, answer }) =>
  validId(id) &&
  typeof answer?.request === "string" &&
  /^[a-f0-9]{32}$/.test(answer.request) &&
  Number.isInteger(answer.choice) &&
  answer.choice >= 0;

const plainSend = ["key", "draftKey", "id", "text", "queue", "orQueue", "images"];
const plainAnyway = ["key", "draftKey", "id", "text", "images", "anyway"];
const plainAnswer = ["key", "id", "answer"];

function plainAllowed(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const keys = Object.keys(input);
  if (input.answer !== undefined) return keys.every((name) => plainAnswer.includes(name));
  if (input.anyway !== undefined) return input.anyway === true && keys.every((name) => plainAnyway.includes(name));
  return keys.every((name) => plainSend.includes(name));
}

function chat({ host, login, queue, screens }) {
  const key = randomUUID();
  const used = new Set();
  let busy = false;
  let stopping = false;
  // What a page needs to show a conversation and send to it. The key belongs to this run of the server.
  async function look(asked) {
    const source = (await asked.current?.()) ?? asked;
    const snapshot = await source.read();
    return { source, snapshot, waiting: await queue?.view(source, snapshot), key };
  }
  // A plain request may carry words and validated photos (to send, queue, or send anyway), or one explicit request answer.
  const handle = async (req, res, asked, identified = false, when = screens?.asked(), plain = false) => {
    const fail = (code) => res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login)) return fail(403);
    res.setHeader("Content-Type", "application/json");
    try {
      if (req.method === "GET") {
        const { source, snapshot, waiting } = await look(asked);
        screens?.note(h["x-chorale-showing"], source.identity?.()?.address ?? snapshot.address, when);
        // Only here: a note can carry private detail, so no list ever has it.
        const left = await source.left?.().catch(() => null);
        return res.end(
          JSON.stringify({ ...snapshot, ...waiting, ...(left && { left }), key, photos: true }),
        );
      }
      if (req.method !== "POST" || !trustedWrite(h, host)) return fail(403);
      const source = (await asked.current?.()) ?? asked;
      let input;
      try {
        input = await readJson(req, 10600000);
      } catch (code) {
        return fail(code);
      }
      if (plain && !plainAllowed(input)) return fail(400);
      // The queue knows its own repeats, and confirms them.
      const later = input?.queue === true;
      if (input?.key !== key || (later ? stopping : busy || used.has(input.id)))
        return fail(409);
      if (input.answer !== undefined) {
        if (later || !validAnswer(input)) return fail(400);
        busy = true;
        used.add(input.id);
        try {
          const { request, choice } = input.answer;
          const outcome = await source.answer?.(request, choice);
          if (!outcome) return fail(409);
          return res.end(JSON.stringify({ ok: true, outcome }));
        } finally {
          busy = false;
        }
      }
      const { id, text, images = [], draftKey } = input;
      // June's own route checks a draft key too, when the phone sends one.
      const saw =
        identified || typeof draftKey === "string" ? draftKey : undefined;
      if (
        !validId(id) ||
        typeof text !== "string" ||
        text.length > 16000 ||
        !validImages(images) ||
        ((identified || later) && !(typeof draftKey === "string" && draftKey)) ||
        (!text.trim() && !images.length) ||
        /^[\s]*[\/!]/.test(text) ||
        /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)
      )
        return fail(400);
      if (later) {
        if (!queue) return fail(409);
        await queue.add(source, { id, text, images, draftKey });
        return res.end('{"ok":true,"queued":true}');
      }
      busy = true;
      used.add(id);
      const send = () =>
        source.send(text, images, saw, { anyway: input.anyway === true });
      let reply;
      try {
        reply = await (queue ? queue.direct(source, send, id) : send());
      } catch (error) {
        // The singer began another turn first. Only a page that will say "Queued" asks for this.
        if (!error?.untyped || !queue || input.orQueue !== true || input.anyway === true || typeof draftKey !== "string") throw error;
        await queue.add(source, { id, text, images, draftKey });
        return res.end('{"ok":true,"queued":true}');
      } finally {
        busy = false;
      }
      const landed = ["started", "joined", "none"].includes(reply?.landed)
        ? reply.landed
        : undefined;
      res.end(JSON.stringify({ ok: true, ...(landed ? { landed } : {}) }));
    } catch (error) {
      fail(
        req.method === "POST" && [403, 409, 429].includes(error?.status)
          ? error.status
          : 503,
      );
    }
  };
  const interrupt = async (req, res, asked) => {
    const fail = (code, held = false) =>
      held
        ? res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify({ held: true }))
        : res.writeHead(code).end();
    const h = req.headers;
    if (!trusted(h, host, login) || req.method !== "POST" || !trustedWrite(h, host))
      return fail(403);
    res.setHeader("Content-Type", "application/json");
    try {
      const source = (await asked.current?.()) ?? asked;
      let input;
      try {
        input = await readJson(req, 1024);
      } catch (code) {
        return fail(code);
      }
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        Object.keys(input).sort().join() !== "draftKey,id,key,turn"
      )
        return fail(400);
      const { id, draftKey, turn } = input;
      if (input.key !== key || busy || used.has(id)) return fail(409);
      if (
        !validId(id) ||
        typeof draftKey !== "string" ||
        !draftKey ||
        !Number.isSafeInteger(turn) ||
        turn < 0
      )
        return fail(400);
      if (typeof source.interrupt !== "function") return fail(409);
      busy = true;
      stopping = true;
      used.add(id);
      try {
        const result = await source.interrupt(
          draftKey,
          turn,
          queue ? () => queue.hold(source, "Held after stop") : undefined,
        );
        if (!result) return fail(409);
        return res.end(
          JSON.stringify({
            ok: true,
            key: result.key,
            outcome: result.outcome,
            ...(typeof result.held === "boolean" ? { held: result.held } : {}),
          }),
        );
      } finally {
        stopping = false;
        busy = false;
      }
    } catch (error) {
      fail(
        [403, 409, 429].includes(error?.status) ? error.status : 503,
        error?.held === true,
      );
    }
  };
  return Object.assign(handle, { look, interrupt });
}

const imagePath = /\/images\/([a-f0-9]{32})(\/small)?$/;

// The id only picks among the pictures in that conversation.
async function sendImage(req, res, source, [, id, small]) {
  const fail = (code) => res.writeHead(code).end();
  if (req.method !== "GET") return fail(403);
  try {
    const left = new AbortController();
    res.once("close", () => left.abort());
    if (res.closed) left.abort();
    const image = await source.image?.(id, small ? "small" : "large", left.signal);
    if (!image) return fail(404);
    res
      .writeHead(200, {
        "Content-Type": "image/jpeg",
        "Content-Length": image.length,
        "Cache-Control": "private, max-age=86400, immutable",
      })
      .end(image);
  } catch (error) {
    // Too large, too thin or damaged. The page has words for each.
    fail([413, 415, 422].includes(error?.status) ? error.status : 503);
  }
}

// The id carries the whole drawing, so no file is read and it never changes.
export function facesApi({ host, login }) {
  return (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login) || req.method !== "GET")
      return fail(403);
    const id = /^(?:\/chorale)?\/api\/faces\/([^/]+)\.svg$/.exec(req.url)?.[1];
    const svg = faceSvg(id);
    if (!svg) return fail(404);
    res
      .writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "private, max-age=31536000, immutable",
      })
      .end(svg);
  };
}

const roomClientId = /^[a-f0-9-]{36}$/;

export function roomApi({
  host,
  login,
  granted = () => true,
  notes = roomNotes(),
  post = roomPost(),
}) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login) || !granted(req.headers))
      return fail(403);
    if (req.method === "GET") {
      const query = new URL(req.url, "http://room").searchParams;
      const before = query.get("before");
      if ([...query.keys()].some((k) => k !== "before")) return fail(400);
      if (before !== null && !isId(before)) return fail(400);
      try {
        const page = await notes(before);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(page));
      } catch {
        fail(503);
      }
      return;
    }
    if (req.method !== "POST" || !trustedWrite(req.headers, host))
      return fail(403);
    if (!/^(?:\/chorale)?\/api\/room$/.test(req.url)) return fail(400);
    try {
      const input = await readJson(req, limits.file);
      if (!input || typeof input !== "object" || Array.isArray(input))
        return fail(400);
      const keys = Object.keys(input).sort().join();
      if (keys !== "clientId,text" && keys !== "clientId,re,text")
        return fail(400);
      const { clientId, re } = input;
      const text = typeof input.text === "string" ? clean(input.text) : "";
      if (
        typeof clientId !== "string" ||
        !roomClientId.test(clientId) ||
        !text ||
        length(text) > limits.text ||
        points(text) > limits.textPoints ||
        stacked(text) ||
        credential.some((c) => c.test(text))
      )
        return fail(400);
      if (re !== undefined && !isId(re)) return fail(400);
      const note = await post({ text, re, clientId });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ note }));
    } catch (error) {
      fail(typeof error === "number" ? error : 503);
    }
  };
}

// Only mount behind Tailscale Serve on loopback. Never accept a client target.
export function juneApi({ host, login, source, screens, handle = chat({ host, login, screens }) }) {
  return (req, res) => {
    const wanted = imagePath.exec(req.url ?? "");
    if (!wanted) return handle(req, res, source);
    if (!trusted(req.headers, host, login)) return res.writeHead(403).end();
    return sendImage(req, res, source, wanted);
  };
}

/** Edit and Remove for a waiting message, by a name this server gave out. */
function sendBackApi({ host, queue }) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (req.method !== "POST" || !trustedWrite(req.headers, host))
      return fail(403);
    if (!queue) return fail(404);
    try {
      const { edit, remove } = (await readJson(req, 1000)) ?? {};
      const id = edit ?? remove;
      if (typeof id !== "string" || !/^[a-f0-9-]{1,16}\.\d{1,9}$/.test(id))
        return fail(400);
      const found =
        edit === undefined ? await queue.remove(id) : await queue.edit(id);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(edit === undefined ? { ok: true } : found));
    } catch (error) {
      fail(typeof error === "number" ? error : (error?.status ?? 503));
    }
  };
}

// Targets come only from Herdr's own list of live agents.
export function agentsApi({
  host,
  login,
  directory,
  queue,
  screens,
  handle = chat({ host, login, screens }),
}) {
  const sendBack = sendBackApi({ host, queue });
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (!trusted(req.headers, host, login)) return fail(403);
    // Finding the singer can be slow, so the time is taken first.
    const when = screens?.asked();
    const rest = req.url
      .split("?")[0]
      .replace(/^(?:\/chorale)?\/api\/agents/, "");
    try {
      if (!rest) {
        if (req.method !== "GET") return fail(403);
        res.setHeader("Content-Type", "application/json");
        const agents = await directory.list();
        return res.end(
          JSON.stringify({
            agents,
            ...(queue ? { queue: queue.list(agents) } : {}),
          }),
        );
      }
      if (rest === "/queue") return await sendBack(req, res);
      const wanted = imagePath.exec(rest);
      const address = rest.slice(1).replace(wanted ? imagePath : "", "");
      const source = await directory.open(decodeURIComponent(address));
      if (!source) return fail(404);
      if (wanted) return sendImage(req, res, source, wanted);
      return handle(req, res, source, true, when);
    } catch {
      fail(503);
    }
  };
}

export function roomReactApi({
  host,
  login,
  granted = () => true,
  react = roomReact(),
}) {
  return async (req, res) => {
    const fail = (code) => res.writeHead(code).end();
    if (
      !trusted(req.headers, host, login) ||
      !granted(req.headers) ||
      req.method !== "POST" ||
      !trustedWrite(req.headers, host)
    )
      return fail(403);
    if (!/^(?:\/chorale)?\/api\/room\/react$/.test(req.url)) return fail(400);
    try {
      const input = await readJson(req, 512);
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        Object.keys(input).sort().join() !== "id,mark"
      )
        return fail(400);
      const { id, mark } = input;
      if (
        !isId(id) ||
        !(mark === null || (typeof mark === "string" && camiMarks.includes(mark)))
      )
        return fail(400);
      const out = await react({ id, mark });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(out));
    } catch (error) {
      fail(typeof error === "number" ? error : 503);
    }
  };
}

export function liveApis({
  host,
  login,
  granted,
  source,
  directory,
  queue,
  screens,
}) {
  const handle = chat({ host, login, queue, screens });
  return {
    june: juneApi({ host, login, source, handle }),
    agents: agentsApi({ host, login, directory, queue, screens, handle }),
    faces: facesApi({ host, login }),
    // For the React page, which has a route of its own and the same guards.
    talk: {
      look: handle.look,
      waiting: (agents) => queue?.list(agents),
      send: (req, res, singer) => handle(req, res, singer, true, undefined, true),
      interrupt: (req, res, singer) => handle.interrupt(req, res, singer),
      sendBack: sendBackApi({ host, queue }),
      image: (req, res, singer, id, small) => sendImage(req, res, singer, [null, id, small ? "/small" : undefined]),
    },
    room: roomApi({ host, login, granted }),
    roomReact: roomReactApi({ host, login, granted }),
  };
}
