// How a plan's limits read on the phone and in a terminal. The page is built
// from this file too, so it imports nothing.
const minute = 60000;
const hour = 60 * minute;
const day = 24 * hour;

/** From here on a limit is worth seeing without asking. */
export const near = 80;

const clockTime = (date) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
/** A time in words: today's has no day, and one a week off or more has its date. */
export function timeWords(time, now) {
  const date = new Date(time);
  if (date.toDateString() === new Date(now).toDateString()) return clockTime(date);
  const far = Math.abs(time - now) > 6 * day;
  return date.toLocaleDateString("en-US", far ? { month: "short", day: "numeric" } : { weekday: "short" }) + " " + clockTime(date);
}

/** A reading says nothing about a limit that has started again since. */
export const over = ({ resetsAt }, now) => resetsAt !== null && resetsAt <= now;

/**
 * When a limit would run out if work went on as it has since the window began,
 * or null. Early in a window, or with little used, that says nothing yet.
 */
export function runsOut({ used, resetsAt, minutes, at }) {
  if (resetsAt === null || minutes === null || used < 20 || used >= 100) return null;
  const began = resetsAt - minutes * minute, gone = at - began;
  if (gone < (minutes * minute) / 10) return null;
  const out = began + (gone * 100) / used;
  return out < resetsAt ? out : null;
}

/** Said as what is left, as Codex's own status line does. */
export const leftWords = ({ used }) => (used >= 100 ? "used up" : 100 - Math.floor(used) + "% left");
export function limitWords(limit, now) {
  const { resetsAt } = limit;
  if (over(limit, now)) return "started again since the last look";
  return leftWords(limit) + (resetsAt === null ? "" : ", resets " + timeWords(resetsAt, now));
}
export function paceWords(limit, now) {
  const out = over(limit, now) ? null : runsOut(limit);
  return out === null || out <= now ? "" : "At this pace it runs out about " + timeWords(out, now) + ".";
}
export function ageWords(at, now) {
  const minutes = Math.floor((now - at) / minute);
  if (minutes < 1) return "just now";
  return minutes < 60 ? minutes + " min ago" : timeWords(at, now);
}

/** The limit closest to running out, of those still current. */
export function tightest(plans, now) {
  const all = plans.flatMap((plan) => plan.limits.filter((l) => !over(l, now)).map((limit) => ({ plan, limit })));
  return all.sort((a, b) => b.limit.used - a.limit.used)[0] ?? null;
}
