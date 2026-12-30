import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { cardHeading, readOpenCodePrompt, readPrompt } from "../../shared/permission.js";
import { changed } from "../phone-source.js";

const core = homedir() + "/.local/bin/herdr-core";
const rule = /^\s*[─━]{20,}\s*$/;
const asks = /^\s*Would you like to /;
const dots = /^\s*╌{20,}\s*$/;

function between(rows, top) {
  let start = top;
  while (start > 0 && !rule.test(rows[start - 1]) && !asks.test(rows[start]))
    start--;
  const lines = rows.slice(start, top).filter((row) => !dots.test(row));
  const indents = lines.filter((l) => l.trim()).map((l) => l.search(/\S/));
  const text = lines
    .map((line) => line.slice(Math.min(...indents)).trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
  // With no line above it, the request may have begun off the screen.
  return { text: text.slice(-4000), cut: start === 0 || text.length > 4000 };
}

// Each part between dots or wide gaps must be a whole hint. A line that only mentions one may be another prompt.
const HINT = /^(?:↑\/↓\s*(?:to\s+)?navigate|(?:tab|esc|enter|ctrl\+[a-z])\s+(?:to\s+)?(?:amend|cancel|confirm|expand|explain)|accept-edits|(?:manual|auto|plan)\s+mode|bypass\s+permissions|(?:Gemini|Claude|GPT)[ -][\w .-]{1,24})$/i;
const isFooter = (row) => row.trim().split(/\s*·\s*|\s{2,}/).filter(Boolean).every((part) => HINT.test(part));

// The numbers must run from 1, or part of the list is off the screen. Anything
// much below the list means it isn't the prompt that is waiting for a key, unless
// every extra line is known terminal footer chrome wrapped in a narrow pane.
function unanswerableReason(kind, prompt, rows) {
  if (kind === "question") return "question";
  if (kind === "auth") return "auth";
  if (kind !== null && kind !== "permission") return "unsupported-kind";
  if (!prompt) return "unreadable";
  const numbered = prompt.choices.some(({ keys }) => /^\d+$/.test(keys[0]));
  const whole =
    !numbered || prompt.choices.every(({ keys }, i) => keys[0] === String(i + 1));
  if (!whole) return "partial-list";
  // Words straight under the list are the rest of a choice that wrapped.
  if (rows[prompt.bottom + 1]?.trim()) return "wrapped-choice";
  if (prompt.choices.length >= 10) return "too-many-choices";
  const below = rows.slice(prompt.bottom + 1).filter((row) => row.trim());
  const footerOnly = below.length <= 8 && below.every(isFooter);
  if (below.length > 3 && !footerOnly) return "text-below";
  return null;
}

/** What a blocked agent's screen asks, and the keys that would answer it. */
export function readRequest(record, screen) {
  const { kind = null, msg } = record.status;
  const rows = screen.split("\n").map((row) => row.trimEnd());
  // Its chat can hold a list that looks like choices, so nothing else reads its screen.
  if (record.status.app === "opencode") {
    const known = kind === "permission" ? readOpenCodePrompt(rows) : null;
    return { heading: cardHeading(msg), ...(known ?? { text: rows.filter(Boolean).slice(-12).join("\n"), cut: true, choices: [] }) };
  }
  const prompt = readPrompt(rows);
  const reason = unanswerableReason(kind, prompt, rows);
  const usable = !reason;
  // Without buttons, the choices are still worth reading.
  const { text, cut } = prompt
    ? between(rows, usable ? prompt.top : prompt.bottom + 1)
    : { text: rows.filter(Boolean).slice(-12).join("\n"), cut: true };
  return {
    heading: cardHeading(msg),
    text,
    cut,
    choices: usable ? prompt.choices : [],
    ...(reason ? { reason } : {}),
  };
}

// Shared by every phone and route, because a source lasts for one visit. A
// program can ask the same thing again without Herdr reporting any change, so
// a second press could answer something Cami hasn't read.
const pressed = new Set();

const stampOf = ({ created_ms, foreground, status, status_ms, turn }) =>
  JSON.stringify([created_ms, foreground?.pid, status, status_ms, turn]);

/**
 * Lets a source show and answer the request its agent is stopped on. Herdr gives
 * a request no ID, so its ID here covers everything known about it: the process,
 * when it stopped, and the words on screen. Any difference is another request.
 */
export function answerable(source, { address, record, run, enabled, wait = pause, spent = pressed }) {
  if (!enabled) return source;
  const ask = async (args) => {
    const result = await run(core, args);
    if (result.code !== 0) throw Error("Cannot reach " + address);
    return JSON.parse(result.stdout);
  };

  async function status() {
    const now = await ask(["get", address, "--json"]);
    if (
      now.state !== "live" ||
      !Number.isSafeInteger(record.created_ms) ||
      now.created_ms !== record.created_ms ||
      !Number.isSafeInteger(record.foreground?.pid) ||
      now.foreground?.pid !== record.foreground.pid
    )
      throw changed("The session changed");
    return now;
  }

  async function look() {
    const before = await status();
    if (before.status?.state !== "blocked") return null;
    const { text } = await ask(["read", address, "--json"]);
    const stamp = stampOf(before);
    // A screen that belongs to the next request must not get this one's ID.
    if (typeof text !== "string" || stampOf(await status()) !== stamp)
      return null;
    const request = readRequest(before, text);
    const id = createHash("sha256")
      .update(JSON.stringify([address, stamp, request]))
      .digest("hex")
      .slice(0, 32);
    return { ...request, id, stamp };
  }

  async function after(stamp) {
    for (let tries = 0; tries < 8; tries++) {
      await wait(400);
      const now = await status().catch(() => null);
      if (!now) return "unknown";
      if (now.status?.state !== "blocked") return "moved";
      if (stampOf(now) !== stamp) return "next";
    }
    return "waiting";
  }

  return {
    ...source,
    async read() {
      const snapshot = await source.read();
      if (snapshot.status !== "blocked") return snapshot;
      const found = await look().catch(() => null);
      if (!found) return snapshot;
      const { id, heading, text, cut, choices, reason } = found;
      const request = { id, heading, text, cut };
      return {
        ...snapshot,
        request: spent.has(id)
          ? { ...request, choices: [], answered: true }
          : { ...request, choices: choices.map((c) => c.label), ...(reason ? { reason } : {}) },
      };
    },
    /** Presses the choice once, if this is still the request Cami saw. */
    async answer(id, choice) {
      if (spent.has(id)) return "spent";
      const found = await look().catch(() => null);
      const keys = found?.id === id ? found.choices[choice]?.keys : null;
      if (!keys) throw changed("The request changed");
      // Another phone can get this far at the same moment. The first one presses.
      if (spent.has(id)) return "spent";
      spent.add(id);
      if (spent.size > 500) spent.delete(spent.values().next().value);
      await ask(["keys", "--json", address, ...keys]);
      return after(found.stamp);
    },
  };
}
