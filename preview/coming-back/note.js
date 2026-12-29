// What a returning reader is told. The singer's words come only from the note.
// Everything else is what the program and Herdr already know.
const minute = 60000, hour = 60 * minute;
const clock = (ms) =>
  new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?([AP])M/, (_, half) => " " + half.toLowerCase() + "m");
const some = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;

export function when(at, now) {
  const age = now - at;
  if (!Number.isFinite(at) || !(age >= 0)) return "at an unknown time";
  if (age < minute) return "less than a minute ago";
  const midnight = (ms) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / (24 * hour));
  if (days === 1) return clock(at) + " yesterday";
  if (days > 1) {
    const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
    return new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year }) + `, ${days} days ago`;
  }
  return `${clock(at)}, ${age < hour ? some(Math.floor(age / minute), "minute") : some(Math.floor(age / hour), "hour")} ago`;
}

function until(at, now) {
  const midnight = (ms) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(at) - midnight(now)) / (24 * hour));
  const date = new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return " until " + clock(at) + (days === 1 ? " tomorrow" : days ? " on " + date : "");
}

// Herdr's number goes up when a turn ends or pauses for a person. A note is
// written during a turn, so one step on is only that turn ending.
function progress(note, { turn, state, since }, now) {
  if (!Number.isSafeInteger(turn) || !Number.isSafeInteger(note.turn)) return "unknown";
  const steps = turn - note.turn, working = state === "working";
  if (steps < 0 || (steps === 0 && !working)) return "unknown";
  if (steps === 0) return "writing";
  if (steps > 1 || working) return "more";
  const known = [note.at, since].every(Number.isFinite) && note.at <= since && since <= now;
  return known ? "ended" : "unknown";
}

/** What must be said first, whatever the note says. */
function news({ name, state, stop }, now) {
  if (state === "blocked") return `${name} is waiting for your answer`;
  if (state === "working") return null;
  if (stop?.until === null) return `${name} is out of usage`;
  if (stop) return stop.until > now ? `${name} is out of usage${until(stop.until, now)}` : `${name} can carry on again`;
  return state === "error" ? `${name} stopped with an error` : null;
}

function standing({ state, stop, since }, now) {
  if (state === "working") return "Working now.";
  if (state === "blocked") return `Waiting since ${when(since, now).replace(/^at /, "")}.`;
  if (!stop) return `Last worked ${when(since, now)}.`;
  if (stop.until !== null && stop.until <= now) return "Usage has reset. Nothing has started again.";
  return `Stopped ${when(stop.at, now)}.`;
}

export function back(singer, now) {
  const { name, state, stop = null, note = null } = singer;
  const alert = news(singer, now), status = standing(singer, now);
  const blocked = state === "blocked";
  const waiting = "Herdr says a permission or a question is waiting for you in Terminal.";
  const unsure = "This page can’t say whether anything needs you now.";
  if (!note)
    return { title: alert ?? `${name} left no note`, alert, status, note, later: null,
      question: blocked ? `${waiting} There is no note.` : `There is no note, so this page can’t say whether anything ${alert ? "else " : ""}needs you.` };

  const then = progress(note, singer, now);
  const longer = Math.floor((singer.since - note.at) / minute);
  const later = {
    unknown: "This page can’t tell whether more has happened since the note.",
    writing: `${name} has not stopped since writing this. It may be out of date.`,
    more: `${name} has worked since the note. It may be out of date.`,
    ended: longer >= 5
      ? `${name} last worked ${longer < 60 ? some(longer, "minute") : some(Math.floor(longer / 60), "hour")} after writing this. It may be out of date.`
      : stop ? `${name} wrote this before the stop.` : null,
  }[then];
  const asked = then === "ended" ? `${name} had no answer yet when this was written.` : "This question may already be settled.";
  const question = blocked
    ? waiting
    : note.needs ? asked : `The note has no question for you.${later ? " " + unsure : ""}`;
  const left = `${name} left a ${note.needs ? "question" : "note"} for you`;
  const title = blocked || !note.needs || then !== "ended"
    ? alert ?? (then === "more" ? `${left}, and has worked since` : left)
    : left;
  // A question takes the title, so the stop it displaced moves down.
  return { title, alert, status: alert && title !== alert ? `${status} ${alert}.` : status, note, later, question };
}
