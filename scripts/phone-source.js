import { imageId, pathsOf, picture, withPhotos } from "./phone-images.js";
import { sent } from "../native/composer/attachments.js";
import { landedOf, refusalOf } from "../native/composer/delivery.js";
import { writesOf } from "../shared/choir/room/records/links/writes.js";
import { around } from "../shared/choir/room/bookmarks/earlier.js";
import { homedir } from "node:os";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { codexConversation } from "../shared/choir/match.js";
import { codexTail, parseCodex } from "../shared/choir/codex.js";
import { noteName, readNotes } from "../shared/choir/notes.js";
import { progress } from "../shared/choir/room/left-note.js";
import { readLeft } from "../shared/choir/room/left.js";
import {
  held,
  lastStop,
  readStop,
  stopped,
  stopText,
} from "../shared/choir/stops.js";
import { agyConversations, agyWords, parseAgyConversation } from "../shared/antigravity.js";
import { openCodeConversation, openCodeTail } from "../shared/conversation/programs/opencode-records.js";
import { parseOpenCode } from "../shared/conversation/programs/opencode.js";
import { claudeKinds, readTail } from "../shared/session.js";
import { parseConversation } from "../shared/conversation/conversation.js";
import { conversationEvents } from "../shared/conversation/events.js";
import { nameItems } from "../shared/conversation/origin.js";

const core = homedir() + "/.local/bin/herdr-core";
const sessions = homedir() + "/.codex/sessions";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const readText = (path) => readFile(path, "utf8");

/** Programs the phone can read and never sends to. Take one out to let it follow the usual sending rules. */
export const readOnlyApps = ["antigravity"];

export const changed = (message) => Object.assign(Error(message), { status: 409 });

export const draftKeyOf = ({ address, created, pid, session }) =>
  createHash("sha256")
    .update(JSON.stringify([address, created, pid, session]))
    .digest("hex")
    .slice(0, 32);

async function attempt(run, file, args) {
  try {
    const result = await run(file, args);
    return result.code === 0 ? result.stdout : null;
  } catch {
    return null;
  }
}

const tidy = (text) => text.trim().replace(/\s+/g, " ");

async function claudeSession(pid, read, run) {
  let info;
  try {
    info = JSON.parse(await read(`${homedir()}/.claude/sessions/${pid}.json`));
  } catch {
    return null;
  }
  if (
    !uuid.test(info?.sessionId) ||
    typeof info.cwd !== "string" ||
    !info.cwd.startsWith("/") ||
    (info.pid !== undefined && info.pid !== pid) ||
    typeof info.procStart !== "string"
  )
    return null;
  const start = await attempt(run, "/usr/bin/env", [
    "TZ=UTC",
    "/bin/ps",
    "-o",
    "lstart=",
    "-p",
    String(pid),
  ]);
  if (start === null || !tidy(start) || tidy(start) !== tidy(info.procStart))
    return null;
  const folder = info.cwd.replace(/[^A-Za-z0-9]/g, "-");
  return {
    session: info.sessionId,
    folder: info.cwd,
    path: `${homedir()}/.claude/projects/${folder}/${info.sessionId}.jsonl`,
  };
}

// Two at once leaves no way to tell which one the terminal is showing.
async function agyConversation(pid, run) {
  const files = await attempt(run, "/usr/sbin/lsof", ["-n", "-P", "-p", String(pid), "-Fn"]);
  const held = agyConversations(files ?? "", homedir());
  return held.length === 1 ? held[0] : null;
}

const exists = async (path, run) =>
  (await attempt(run, "/usr/bin/stat", ["-f", "%z", path])) !== null;

export async function identify(record, { address, run, read = readText }) {
  const pid = record?.foreground?.pid,
    app = record?.status?.app;
  if (
    record?.state !== "live" ||
    !Number.isSafeInteger(record.created_ms) ||
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    typeof app !== "string"
  )
    return null;
  const base = { address, app, created: record.created_ms, pid, cwd: record.foreground?.cwd ?? record.cwd };
  if (app === "codex") {
    const found = await codexConversation({
      pid,
      argv: record.foreground.argv,
      root: sessions,
      exec: run,
    });
    if (found?.failed) return { ...base, failed: true };
    return found?.path ? { ...base, ...found } : base;
  }
  if (app === "claude-code") {
    const found = await claudeSession(pid, read, run);
    if (!found || !(await exists(found.path, run))) return base;
    return { ...base, how: "claude", ...found };
  }
  if (app === "antigravity") {
    const found = await agyConversation(pid, run);
    return found && (await exists(found.path, run)) ? { ...base, ...found } : base;
  }
  if (app === "opencode")
    return { ...base, ...(await openCodeConversation(pid, (file, args) => attempt(run, file, args))) };
  return base;
}

async function matches(record, want, run, read) {
  if (
    record.state !== "live" ||
    !Number.isSafeInteger(want.created) ||
    record.created_ms !== want.created ||
    !Number.isSafeInteger(want.pid) ||
    record.foreground?.pid !== want.pid ||
    record.status?.app !== want.app ||
    !want.session
  )
    return false;
  if (want.app === "codex") {
    const found = await codexConversation({
      pid: want.pid,
      argv: record.foreground.argv,
      root: sessions,
      exec: run,
    });
    return found?.session === want.session && found.path === want.path;
  }
  if (want.app === "antigravity") {
    const found = await agyConversation(want.pid, run);
    return found?.session === want.session && found.path === want.path;
  }
  if (want.how === "opencode") {
    const found = await openCodeConversation(want.pid, (file, args) => attempt(run, file, args));
    return found?.session === want.session && found.path === want.path;
  }
  if (want.how === "claude") {
    const found = await claudeSession(want.pid, read, run);
    return found?.session === want.session && found.path === want.path;
  }
  return false;
}

export function agentSource({
  address,
  name = "June",
  app = "codex",
  how,
  created,
  pid,
  session,
  path,
  folder,
  cwd,
  sendEnabled,
  sendWhileWorking = false,
  singers = () => undefined,
  draftKey = draftKeyOf({ address, created, pid, session }),
  run,
  read = readText,
  now = Date.now,
  env = process.env,
}) {
  const want = { app, how, created, pid, session, path };
  const readOnly = readOnlyApps.includes(app);
  const sending = sendEnabled === true && !readOnly;
  const speakers = { agent: name, you: "Cami" };
  const resting = (state) => state === "idle" || state === "done";
  const ready = (state) =>
    resting(state) || (sendWhileWorking === true && state === "working");
  // Core reports error for a session out of usage. No other error takes a message.
  const possible = (state) => ready(state) || state === "error";
  const sendable = (state, items, anyway = false) => {
    const stop = lastStop(items);
    return (
      (anyway || !held(stop, now())) &&
      (state === "error" ? !!stop : ready(state))
    );
  };

  async function look() {
    const result = await run(core, ["get", address, "--json"]);
    if (result.code !== 0) throw Error("Cannot reach " + name);
    const record = JSON.parse(result.stdout);
    if (!(await matches(record, want, run, read)))
      throw changed(name + "'s session changed");
    return record;
  }
  const verify = async () => (await look()).status.state;

  const recent = () =>
    how === "opencode"
      ? openCodeTail(path, session)
      : how === "claude"
      ? readTail({ path, bytes: 900000, exec: run, only: claudeKinds })
      : app === "antigravity"
        ? readTail({ path, bytes: 900000, exec: run, only: agyWords })
        : codexTail(path, run);
  const tail = async () => parse((await recent()).text);
  function parse(text) {
    if (how === "claude") return parseConversation(text, { readNotes, readStop, name: nameItems });
    if (how === "opencode") return parseOpenCode(text, { readNotes, name: nameItems });
    if (app === "antigravity") return parseAgyConversation(text, { readNotes, name: nameItems });
    return parseCodex(text, {
      drawings: homedir() + "/.codex/generated_images/" + session,
      readNotes,
      readStop,
      name: nameItems,
    });
  }

  /** Whether anyone has written here since a time, or null when that can't be told. */
  async function heard(time) {
    const { text, truncated } = await recent();
    const events = conversationEvents({ harness: app, session, truncated });
    const all = [...events.push(text), ...events.end()];
    const before = all.findLastIndex(({ at }) => at !== null && at < time);
    const missing = all.slice(before + 1).some(({ kind }) => kind === "gap");
    const spoken = all.filter(({ kind, by }) => kind === "note" || (["message", "attachment"].includes(kind) && by === "you"));
    if (spoken.some(({ at }) => at !== null && at >= time)) return true;
    return missing || spoken.some(({ at }) => at === null) ? null : false;
  }

  return {
    resume: () => ({ session, folder }),
    /** Which conversation Cami's bookmarks here belong to, and where it works. */
    keeping: () => ({ session, draftKey, folders: [folder, cwd].filter(Boolean) }),
    identity: () => ({ address, name, app, created, pid, path, draftKey, allowed: sending }),
    /** Whether Cami has spoken since a time, and whether the work was cut short. */
    async since(time) {
      const { text, truncated } = await recent();
      const events = conversationEvents({ harness: app, session, truncated });
      const late = [...events.push(text), ...events.end()].filter(({ at }) => at >= time);
      const words = late.findLastIndex(({ kind, by }) => kind === "message" && by === "you");
      return {
        asked: words >= 0,
        cut: late.slice(words + 1).some(({ kind }) => kind === "stop" || kind === "interruption"),
      };
    },
    /** Whether nobody has said anything here since a time. False when that can't be told. */
    async quietSince(time) {
      return (await heard(time)) === false;
    },
    /** The note this conversation's singer left for Cami, or null. */
    async left() {
      const note = await readLeft(env, session);
      if (!note) return null;
      const record = await look();
      const { line, next, needs, suggests, at } = note;
      const seen = { address, created, turn: record.turn, state: record.status.state };
      const since = await heard(at).catch(() => null);
      return { line, next, needs, suggests, at, progress: progress(note, seen, since, now()) };
    },
    /** What this singer has written lately, and when. */
    async wrote() {
      const { text, truncated } = await recent();
      const events = conversationEvents({ harness: app, session, truncated });
      return [...events.push(text), ...events.end()].filter(({ kind, by, at }) => kind === "message" && by === "agent" && at !== null).map(({ text, at }) => ({ text, at }));
    },
    /** The files with these names that this singer wrote whole lately. */
    writes: (names) => writesOf({ path, app }, names),
    /** Who said one message and what, however long ago, or null. */
    async message(id) {
      for (const text of how === "opencode" ? [(await recent()).text] : await around(path, app, id)) {
        const found = parse(text).items.find((item) => item.id === id && ["you", "agent", "note"].includes(item.role));
        if (!found) continue;
        const by = found.role === "note" ? noteName(found.from, singers(), found.at) : speakers[found.role];
        return { by, text: pathsOf(found).length ? sent(found.text).text : found.text, ...(found.role === "note" ? { note: true } : {}) };
      }
      return null;
    },
    /**
     * Which of these messages, in order, this singer has taken in since each was typed. One still in the program's own
     * queue isn't in the conversation yet. Several that waited together can come out as one, joined line by line, so a
     * message counts only if it is all of what was said, or if it and its neighbours are. Part of a longer one never does.
     */
    async taken(list) {
      const said = parseConversation((await recent()).text, { readNotes, name: nameItems, timed: true }).items.filter(({ role }) => role === "you");
      const done = list.map(() => false);
      for (const { text, at } of said) {
        const fits = (from, to) => {
          const run = list.slice(from, to);
          return !done.slice(from, to).includes(true) && run.every((one) => at >= one.at - 1000) && run.map((one) => one.text.trim()).join("\n") === text.trim();
        };
        for (let size = 1, found = false; size <= list.length && !found; size++)
          for (let from = 0; from + size <= list.length && !found; from++)
            if ((found = fits(from, from + size))) done.fill(true, from, from + size);
      }
      return done;
    },
    async lastStop() {
      return lastStop((await tail()).items);
    },
    async read() {
      const status = await verify();
      const { items } = await tail();
      const time = now();
      const busy = status === "working" || status === "blocked";
      const stop = busy ? null : stopped(items, time);
      const last = lastStop(items);
      // Only the current run of tools. Arguments, paths, results and raw tool names stay here.
      const latest = items.at(-1);
      const toolCount = status === "working" && latest?.role === "steps" ? latest.steps.length : 0;
      const turns = items
        .filter(
          ({ role }) => ["note", "stop", "image"].includes(role) || speakers[role],
        )
        .slice(-40)
        .map((item) => {
          const { role, text, from, at } = item;
          const id = item.id ? { id: item.id } : {};
          if (role === "stop")
            return {
              ...id,
              by: name,
              stop: true,
              text: stopText(name, app, item, time, item === last),
            };
          if (role === "note")
            return { ...id, by: noteName(from, singers(), at), note: true, text };
          const images = pathsOf(item).map(imageId);
          if (role === "image")
            return images.length
              ? { ...id, by: name, text: "", images }
              : { ...id, by: name, text: "Image · open Terminal to see it" };
          return images.length
            ? { ...id, by: speakers[role], text: sent(text).text, images }
            : { ...id, by: speakers[role], text };
        });
      return {
        name,
        app,
        address,
        turns,
        ...(toolCount && !readOnly ? { toolCount } : {}),
        status,
        draftKey,
        transcript: true,
        ...(readOnly ? { readOnly } : {}),
        canSend: sending && sendable(status, items),
        ...(sending && stop && held(stop, time) && sendable(status, items, true)
          ? { canSendAnyway: true }
          : {}),
        ...(stop ? { stop: { until: stop.until } } : {}),
      };
    },
    async image(id, size, signal) {
      await verify();
      return picture((await tail()).items, id, run, size, signal);
    },
    async send(text, images = [], expected, { anyway = false } = {}) {
      if (readOnly)
        throw Object.assign(Error(name + " is read-only here"), { status: 403 });
      if (!sending) throw Error("Sending is off");
      if (expected !== undefined && expected !== draftKey)
        throw changed(name + "'s session changed");
      // `untyped` says that no word reached the terminal, and that waiting for the turn to end would help.
      const busy = () => Object.assign(Error("Wait for " + name + " to be idle"), { untyped: true });
      if (images.length) {
        if (!possible(await verify())) throw busy();
        text = await withPhotos(text, images, run);
      }
      if (!text.trim()) throw Error("Nothing to send");
      if (!possible(await verify())) throw busy();
      const { items } = await tail();
      // Checked again, so nothing slow sits between the check and the send.
      const status = await verify();
      if (!sendable(status, items, anyway))
        throw ["working", "blocked"].includes(status) ? busy() : Error("Can't send to " + name + " now");
      // Core has no --if done, so only idle and working turns can be guarded.
      const guard = ["done", "error"].includes(status) ? [] : ["--if", status];
      const result = await run(core, ["send", ...guard, "--", address, text]).catch((error) => {
        if (Number.isInteger(error.code)) return error;
        throw error;
      });
      if (["status_mismatch", "blocked"].includes(refusalOf(result))) throw busy();
      if (result.code !== 0) throw Error("Message was not sent");
      try {
        const reply = JSON.parse(result.stdout);
        const landed = landedOf(reply, status);
        return { turn: reply?.turn, ...(landed ? { landed } : {}) };
      } catch {
        return {};
      }
    },
  };
}

export function juneSource(pin) {
  return agentSource({
    ...pin,
    name: "June",
    app: "codex",
    sendWhileWorking: false,
  });
}
