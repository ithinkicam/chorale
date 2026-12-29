import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const apps = {
  codex: "A Codex agent",
  "claude-code": "A Claude Code agent",
  antigravity: "An Antigravity agent",
  opencode: "An OpenCode agent",
};

const asks = {
  permission: " needs your approval",
  question: " has a question",
  auth: " needs you to sign in",
};

const brief = (msg) => {
  if (typeof msg !== "string") return "";
  const line = msg
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > 80 ? line.slice(0, 79).trimEnd() + "…" : line;
};

export const unnamed = (name, app) => name || apps[app] || "An agent";

/** What follows the singer's name when it is waiting for Cami. */
export function asking({ kind, msg }) {
  const what = brief(msg);
  return (asks[kind] || " needs you") + (what ? ": " + what : "");
}

export function needsYou(
  names = {},
  now = Date.now,
  quiet = 120000,
  seated = () => undefined,
  compose,
) {
  const state = new Map(),
    named = new Map(),
    alerted = new Map();
  const who = (address, app) =>
    names[address] || seated(address, app) || unnamed(named.get(address), app);
  return function take(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return null;
    }
    if (Array.isArray(message.terminals)) {
      for (const t of message.terminals) {
        state.set(t.address, t.status?.state);
        if (t.name) named.set(t.address, t.name);
      }
      return null;
    }
    const event = message.params;
    if (message.method !== "event" || event?.type !== "status") return null;
    const next = event.data?.status?.state,
      app = event.data?.status?.app;
    const was = state.get(event.terminal);
    state.set(event.terminal, next);
    if (next !== "blocked" || was === "blocked" || !app) return null;
    if (now() - (alerted.get(event.terminal) ?? -Infinity) < quiet) return null;
    alerted.set(event.terminal, now());
    const rest = asking(event.data.status);
    // A caller that has to look first names the agent itself.
    if (compose)
      return compose({
        terminal: event.terminal,
        app,
        rest,
        at: event.data.status_ms,
        unnamed: unnamed(named.get(event.terminal), app),
      });
    return { terminal: event.terminal, text: who(event.terminal, app) + rest };
  };
}

export function watchHerdr(
  core,
  names,
  onAlert,
  later = setTimeout,
  seated,
  compose,
  hear = () => {},
  gap,
) {
  let stopped = false,
    child;
  const start = () => {
    const take = needsYou(names, Date.now, gap, seated, compose);
    child = spawn(core, ["events", "--json"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      hear(line);
      const alert = take(line);
      if (alert) onAlert(alert);
    });
    const again = () => {
      if (stopped || child.restarting) return;
      child.restarting = true;
      later(start, 5000);
    };
    child.on("error", (error) => {
      console.error("Herdr events unavailable:", error.message);
      again();
    });
    child.on("exit", again);
  };
  start();
  return () => {
    stopped = true;
    child?.kill();
  };
}
