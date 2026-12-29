import { createServer, request } from "node:http";
import { createConnection } from "node:net";
import { chmod, lstat, mkdir, rename, unlink } from "node:fs/promises";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { readJson } from "../../../phone-api.js";
import { isWords, isUuid, longest } from "../history.js";
import { cleanText } from "./seat.js";

export const defaultRehearsalFolder = join(homedir(), ".local/share/chorale/lyra-rehearsal");
const resolveFolder = (dir) => dir ?? (process.env.CHORALE_LYRA_REHEARSAL || defaultRehearsalFolder);
export const rehearsalFolder = resolveFolder();
const socketPath = (dir) => join(dir, "seat.sock");
const largest = longest.user * 6 + 400;

async function checkDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw Error("Unsafe rehearsal folder");
  }
}

async function inspectSocket(file) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!info.isSocket() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw Error("Unsafe rehearsal socket");
  }
  return info;
}

function probeLive(file) {
  return new Promise((resolve) => {
    const client = createConnection({ path: file });
    const done = (live) => {
      client.destroy();
      resolve(live);
    };
    client.setTimeout(500, () => done(true));
    client.once("connect", () => done(true));
    client.once("error", (error) => {
      if (error.code === "ECONNREFUSED" || error.code === "ENOENT") return done(false);
      done(true);
    });
  });
}

async function clearStaleSocket(file) {
  const info = await inspectSocket(file);
  if (!info) return;
  if (await probeLive(file)) throw Error("Rehearsal seat is already running");
  const moved = `${file}.stale-${randomUUID()}`;
  try {
    await rename(file, moved);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const movedInfo = await lstat(moved);
  if (!movedInfo.isSocket() || movedInfo.dev !== info.dev || movedInfo.ino !== info.ino) {
    await rename(moved, file).catch(() => {});
    throw Error("Rehearsal seat is already running");
  }
  try {
    await unlink(moved);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function removeSocketIfPresent(file) {
  try {
    const info = await lstat(file);
    if (info.isSocket() && info.uid === process.getuid()) await unlink(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

// One writer owns the notebook and the in-memory conversation for both screens.
export async function openSeat(dir, ask) {
  const folder = resolveFolder(dir);
  await checkDir(folder);
  const file = socketPath(folder);
  await clearStaleSocket(file);

  let messages = [], answered = [], busy = false;
  const snapshot = () => ({ messages, busy });

  async function turn(input, phone) {
    if (!input || typeof input !== "object" || Object.keys(input).sort().join() !== "after,id,text") throw 400;
    const { text, id, after } = input;
    if (!isUuid(id) || (after !== null && !isUuid(after))) throw 400;
    if (typeof text === "string" && Buffer.byteLength(text) > longest.user) throw 413;
    if (!isWords("user", text)) throw 400;
    const command = cleanText(text).trim();
    if (phone && command.startsWith("/") && !["/keep", "/pages"].includes(command)) throw 400;
    if (busy) throw 409;
    const seen = messages.find((m) => m.id === id) ?? answered.find((m) => m.id === id);
    if (seen && seen.text === text && (!seen.role || seen.role === "user")) return snapshot();
    if (seen || after !== (messages.at(-1)?.id ?? null)) throw 409;
    busy = true;
    try {
      const words = await ask(text, phone);
      const answer = words.replace(/^Lyra · /, "");
      answered = [...answered.slice(-39), { id, text }];
      messages = command === "/fresh" ? [] : [
        ...messages.slice(-38),
        { role: "user", text, id },
        { role: "assistant", text: answer, id: randomUUID() },
      ];
    } finally {
      busy = false;
    }
    return snapshot();
  }

  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (req.url !== "/") throw 404;
      if (req.method !== "GET" && req.method !== "POST") throw 405;
      const result = req.method === "GET" ? snapshot() : await turn(await readJson(req, largest), true);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(result));
    } catch (code) {
      res.writeHead(typeof code === "number" ? code : 503).end();
    }
  });

  try {
    server.listen(file);
    await once(server, "listening");
    await chmod(file, 0o600);
  } catch (error) {
    if (error.code === "EADDRINUSE") throw Error("Rehearsal seat is already running");
    throw error;
  }

  let closed = false;
  return {
    type: (text) => turn({ text, id: randomUUID(), after: messages.at(-1)?.id ?? null }, false),
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
      await removeSocketIfPresent(file).catch(() => {});
    },
  };
}

// No TCP port, terminal keystrokes, shell commands or phone transcript.
export function connectSeat(dir) {
  return async (input) => {
    const folder = resolveFolder(dir);
    await checkDir(folder).catch(() => { throw 503; });
    const file = socketPath(folder);
    const info = await inspectSocket(file).catch(() => { throw 503; });
    if (!info) throw 503;
    return new Promise((resolve, reject) => {
      const req = request({
        socketPath: file,
        path: "/",
        method: input ? "POST" : "GET",
        agent: false,
        ...(input && { headers: { "Content-Type": "application/json" } }),
      }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (part) => { body += part; });
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode !== 200) return reject(res.statusCode);
          try { resolve(JSON.parse(body)); } catch { reject(503); }
        });
      });
      req.on("error", () => reject(503));
      req.setTimeout(160000, () => req.destroy());
      req.end(input && JSON.stringify(input));
    });
  };
}
