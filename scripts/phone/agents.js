import { homedir } from "node:os";
import { agentSource, identify } from "../phone-source.js";
import { chosen, faced, singer } from "./seats.js";
import { stopped } from "../../shared/choir/stops.js";
import { answerable } from "./requests.js";
import { interruptible, interruptibleApps } from "./interrupt.js";

const core = homedir() + "/.local/bin/herdr-core";
const apps = {
  codex: "Codex",
  "claude-code": "Claude Code",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};

const label = (t) => {
  const name =
    typeof t.name === "string"
      ? t.name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 40)
      : "";
  return name && name !== "Cami"
    ? name
    : apps[t.agent] || "Agent";
};

const closed = (agent, status, extra) => ({
  async read() {
    return {
      name: agent.name,
      app: agent.app,
      address: agent.address,
      turns: [],
      status,
      draftKey: null,
      canSend: false,
      transcript: false,
      ...extra,
    };
  },
  async send() {
    throw Object.assign(Error(agent.name + " is Terminal-only here"), {
      status: 403,
    });
  },
});

export const permitted = (allow, agent) =>
  allow === undefined ||
  (Array.isArray(allow) &&
    (allow.includes(agent.app) || allow.includes(agent.address)));

// Off unless it is true for everyone, or a list with this agent in it.
export const answers = (approvals, agent) =>
  approvals === true ||
  (Array.isArray(approvals) && permitted(approvals, agent));

// A stale seat at June's old address must not lend its name to a newcomer.
const unseat = (saved, strangers) =>
  strangers?.size && saved?.seats
    ? {
        ...saved,
        seats: Object.fromEntries(
          Object.entries(saved.seats).filter(([a]) => !strangers.has(a)),
        ),
      }
    : saved;

export function agentDirectory({
  run,
  readText,
  pinned,
  sendEnabled,
  allow,
  sendWhileWorking = false,
  approvals = false,
  singers = () => undefined,
  now = Date.now,
  patience = 3000,
}) {
  const stops = new Map();
  const allowed = (agent) => sendEnabled === true && permitted(allow, agent);
  // June can move, so where she is gets asked each time.
  const june = async () =>
    typeof pinned === "function" ? await pinned() : pinned;

  async function listing(here, words = false) {
    const result = await run(core, ["ls", "--json"]);
    if (result.code !== 0) throw Error("Cannot list agents");
    const terminals = JSON.parse(result.stdout).terminals;
    const saved = unseat(singers(), here?.strangers);
    return (Array.isArray(terminals) ? terminals : [])
      .filter(
        (t) =>
          t?.state === "live" &&
          typeof t.address === "string" &&
          /^(?:[\w.-]+\/)?t[0-9a-z]+$/.test(t.address) &&
          typeof t.status === "string" &&
          typeof t.agent === "string",
      )
      .map((t) => {
        const isJune = t.address === here?.address;
        const seated = singer(saved, {
          address: t.address,
          app: t.agent,
          status: t.status,
          name: t.name,
        });
        return {
          address: t.address,
          name: isJune
            ? (here.name ?? "June")
            : (seated?.name ?? label(t)),
          face: seated?.face ?? null,
          app: t.agent,
          status: t.status,
          turn: t.turn,
          where: typeof t.where === "string" ? t.where.slice(0, 60) : "",
          pinned: isJune,
          remote: t.address.includes("/"),
          ...(words && { chosen: chosen(saved, { address: t.address, app: t.agent, status: t.status, name: t.name }) }),
        };
      });
  }

  // Reading a transcript is slow, so one read serves until the turn changes.
  async function lastStop({ address, status, turn }) {
    try {
      const result = await run(core, ["get", address, "--json"]);
      if (result.code !== 0) return null;
      const record = JSON.parse(result.stdout);
      const key = JSON.stringify([
        record.created_ms,
        record.foreground?.pid,
        status,
        turn,
      ]);
      const cached = stops.get(address);
      const looks = cached?.key === key ? cached.looks : 0;
      // The stop can reach the file just after the status changes.
      if (looks && (cached.stop || looks > 1)) return cached.stop;
      const found = await identify(record, { address, run, read: readText });
      const entry = { key, stop: null, looks: looks + 1 };
      stops.set(address, entry);
      if (!found?.path) return null;
      const stop = await agentSource({
        ...found,
        run,
        read: readText,
      }).lastStop();
      entry.stop = stop;
      return stop;
    } catch {
      return null;
    }
  }

  const soon = (work) => {
    let timer;
    const late = new Promise((done) => {
      timer = setTimeout(done, patience, null);
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  };

  async function withStop({ turn, ...agent }) {
    if (agent.remote || !["error", "done", "idle"].includes(agent.status))
      return agent;
    const stop = await soon(lastStop({ ...agent, turn }));
    return stop && stopped([stop], now()) ? { ...agent, stopped: true } : agent;
  }

  /** Everyone running. Their own words come only when asked for, and the phone's list never asks. */
  async function list({ words = false } = {}) {
    const agents = await listing(await june(), words);
    const present = new Set(agents.map((agent) => agent.address));
    for (const address of stops.keys())
      if (!present.has(address)) stops.delete(address);
    return Promise.all(agents.map(withStop));
  }

  /** One agent as the list has it, with the words they chose, or null when nobody is there. */
  async function about(address) {
    const agent = (await listing(await june(), true)).find((a) => a.address === address);
    return agent ? withStop(agent) : null;
  }

  /** Which conversation is open in a terminal here, checked just now, or null when that isn't certain. */
  async function conversation(address) {
    const here = await june();
    // With no record of June, only the pin says who is there, and nothing has checked it.
    if (here?.pinOnly && here.address === address) return null;
    return (await open(address))?.conversation?.() ?? null;
  }

  async function open(address) {
    const here = await june();
    const agent = (await listing(here)).find((a) => a.address === address);
    if (!agent) return null;
    if (agent.address === here?.address) return here.source;
    const seats = () => unseat(singers(), here?.strangers);
    const terminal = (status, extra) =>
      faced(closed(agent, status, extra), seats);
    if (agent.remote) return terminal(agent.status, { terminalOnly: true });
    const result = await run(core, ["get", address, "--json"]);
    if (result.code !== 0) throw Error("Cannot reach " + agent.name);
    const record = JSON.parse(result.stdout);
    const found = await identify(record, { address, run, read: readText });
    // A prompt can come before there is any transcript, as when a folder is new.
    const target = { app: record.status?.app, address };
    const answering = (source) =>
      answerable(source, {
        address,
        record,
        run,
        enabled: answers(approvals, target) && allowed(target),
      });
    if (!found?.path)
      return answering(terminal(record.status?.state ?? agent.status));
    const source = agentSource({
      ...found,
      name: agent.name,
      sendEnabled: allowed(found),
      sendWhileWorking: sendWhileWorking === true,
      singers: seats,
      run,
      read: readText,
      now,
    });
    const stopping = (one) =>
      interruptible(one, {
        address,
        record,
        run,
        readText,
        identify,
        enabled: interruptibleApps.has(found.app) && allowed(found),
      });
    return stopping(answering(faced(source, seats)));
  }

  /** The singers on this Mac, with the turn each is on. */
  const resting = async () => (await listing(await june())).filter(({ remote }) => !remote);

  return { list, about, conversation, open, resting };
}
