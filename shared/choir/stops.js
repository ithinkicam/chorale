// An agent that stopped because its usage ran out, and when it can go again.
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const apps = { codex: "Codex", "claude-code": "Claude Code" };
const reset = new RegExp(
  "\\b(?:try again at|resets(?: at)?)[ \\t]+" +
    "(?:(" + months.join("|") + ")[a-z]*\\.?[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?,?[ \\t]+(?:(\\d{4}),?[ \\t]+)?(?:at[ \\t]+)?)?" +
    "(\\d{1,2})(?::(\\d{2}))?[ \\t]*([ap])\\.?m\\.?" +
    "(?:[ \\t]*\\(([^)\\n]{1,60})\\))?",
  "i",
);

// Herdr's mod runtime has no Intl, so its caller passes the zone in.
function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {}
}

export function readStop(message, at, zone = localZone()) {
  const unknown = { when: null, until: null };
  const found = typeof message === "string" && reset.exec(message);
  if (!found) return unknown;
  const [, month, day, year, hour, minute = "00", half, named] = found;
  if (+hour < 1 || +hour > 12 || +minute > 59) return unknown;
  const index =
    month && months.findIndex((m) => m.toLowerCase() === month.toLowerCase());
  const elsewhere = !!named && named !== zone;
  const when =
    (month ? months[index] + " " + +day + ", " : "") +
    +hour + ":" + minute + " " + half.toUpperCase() + "M" +
    (elsewhere ? " (" + named + ")" : "");
  if (elsewhere || !Number.isFinite(at)) return { when, until: null };
  const date = new Date(at);
  if (month) date.setFullYear(+(year ?? date.getFullYear()), index, +day);
  // A day that isn't in its month would turn into one in the next.
  if (month && date.getDate() !== +day) return unknown;
  date.setHours((hour % 12) + (half.toLowerCase() === "p" ? 12 : 0), +minute, 0, 0);
  // A retry right after the reset can still quote it, and that is not tomorrow.
  if (!year && date.getTime() < at - 600000) {
    if (month) date.setFullYear(date.getFullYear() + 1);
    else date.setDate(date.getDate() + 1);
  }
  return { when, until: date.getTime() };
}

/**
 * The stop that ends the conversation, whether or not its reset has passed.
 * Tool steps after it mean the agent worked again and may be asking permission.
 */
export function lastStop(items) {
  const last = (items ?? []).at(-1);
  return last?.role === "stop" ? last : null;
}

const passed = (stop, now) => Number.isFinite(stop.until) && stop.until <= now;

export function stopped(items, now) {
  const stop = lastStop(items);
  return stop && !passed(stop, now) ? stop : null;
}

/** Sending waits only for a reset time that is known and still ahead. */
export const held = (stop, now) =>
  !!stop && Number.isFinite(stop.until) && !passed(stop, now);

export function stopText(name, app, stop, now = Date.now(), current = true) {
  const usage = apps[app] ? apps[app] + " usage" : "usage";
  if (!current) return name + " ran out of " + usage + ".";
  if (passed(stop, now))
    return name + " ran out of " + usage + ". You can send again.";
  return (
    name + " is out of " + usage + "." +
    (stop.when ? " Try again at " + stop.when + "." : "")
  );
}

/**
 * Remembers which agents ended their turn out of usage. Each turn is read once,
 * and once more if the transcript wasn't ready. `since` is when Herdr last saw
 * the status change, and looking at a finished agent leaves it alone. `spawn`
 * starts a task whose context stays valid across waits, as cx.spawn does.
 */
export function stopWatch({ read, now = Date.now }) {
  const seen = new Map();
  async function look(agent, entry, cx) {
    for (let tries = 0; tries < 2 && !entry.stop; tries++) {
      if (tries) await cx.sleep(1500);
      if (seen.get(agent.address) !== entry) return;
      try {
        entry.stop = lastStop(await read(agent));
      } catch {}
    }
    if (!entry.stop || seen.get(agent.address) !== entry) return;
    cx.notify();
    if (held(entry.stop, now())) {
      await cx.sleep(entry.stop.until - now());
      cx.notify();
    }
  }
  return {
    see(agents, spawn) {
      const present = new Set(agents.map((agent) => agent.address));
      for (const address of seen.keys())
        if (!present.has(address)) seen.delete(address);
      for (const agent of agents) {
        const { address, status, app, since } = agent;
        const turn = app + " " + since;
        if (status === "working") seen.delete(address);
        else if (seen.get(address)?.turn !== turn) {
          const entry = { turn, stop: null };
          seen.set(address, entry);
          spawn((cx) => look(agent, entry, cx));
        }
      }
    },
    at: (address) => seen.get(address)?.stop ?? null,
  };
}
