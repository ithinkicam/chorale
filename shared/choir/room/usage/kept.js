import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fromClaude, merge } from "./limits.js";
import { leftWords, near, over } from "./words.js";

export const usageFolder = (env = process.env) => env.CHORALE_USAGE || join(homedir(), ".local/share/chorale/usage");
const whole = (l) =>
  typeof l?.name === "string" && l.used >= 0 && Number.isFinite(l.used) && Number.isFinite(l.at) &&
  [l.resetsAt, l.minutes].every((n) => n === null || Number.isFinite(n));

/** The limits kept for a program, or none. */
export function keptLimits(folder, app) {
  try {
    const { limits } = JSON.parse(readFileSync(join(folder, app + ".json"), "utf8"));
    return Array.isArray(limits) && limits.every(whole) ? limits : [];
  } catch {
    return [];
  }
}
export function keep(folder, app, limits) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, app + ".json"), next = file + "." + process.pid;
  writeFileSync(next, JSON.stringify({ limits }) + "\n", { mode: 0o600 });
  renameSync(next, file);
}

const short = { 300: "5h", 10080: "wk" };
function shortTime(time, now) {
  const date = new Date(time);
  if (time - now > 20 * 3600000) return date.toLocaleDateString("en-US", { weekday: "short" });
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M$/, (_, half) => half.toLowerCase());
}
/**
 * Keeps what Claude Code tells its status line, and gives the few words the line
 * needs when a limit is near: "5h 15% left · 4:20p". Empty the rest of the time.
 */
export function statusNote(input, { folder = usageFolder(), now = Date.now() } = {}) {
  const claude = !!input?.rate_limits || /claude/i.test(input?.model?.id ?? ""), app = claude ? "claude" : "antigravity";
  if (!input?.model) return "";
  let limits = keptLimits(folder, app);
  if (input.rate_limits) {
    const merged = merge(limits, fromClaude(input.rate_limits, now));
    // The line is drawn many times a minute.
    if (merged !== limits) keep(folder, app, merged);
    limits = merged;
  }
  const [worst] = limits.filter((l) => !over(l, now) && l.used >= near).sort((a, b) => b.used - a.used);
  if (!worst) return "";
  const end = worst.resetsAt === null ? "" : " · " + shortTime(worst.resetsAt, now);
  return (short[worst.minutes] ?? "limit") + " " + leftWords(worst) + end;
}
