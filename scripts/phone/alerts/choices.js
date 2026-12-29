// Which alerts one phone gets, and its quiet hours.

/** What a phone got before it could choose, and gets until it does. */
export const asBefore = { needs: true, finishes: false, quiet: null };

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));

function local(zone, at) {
  return minutes(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(at));
}

function validQuiet(quiet) {
  if (!quiet || typeof quiet !== "object") return null;
  const { from, to, zone } = quiet;
  if (![from, to].every((text) => typeof text === "string" && time.test(text)) || from === to || typeof zone !== "string") return null;
  try {
    local(zone, 0);
  } catch {
    return null;
  }
  return { from, to, zone };
}

/** The choices alone, or null if any is missing or makes no sense. */
export function validChoices(choices) {
  const { needs, finishes, quiet } = choices ?? {};
  if (typeof needs !== "boolean" || typeof finishes !== "boolean") return null;
  const hours = quiet === null ? null : validQuiet(quiet);
  return quiet === null || hours ? { needs, finishes, quiet: hours } : null;
}

export function isQuiet(quiet, at) {
  if (!quiet) return false;
  const minute = local(quiet.zone, at), from = minutes(quiet.from), to = minutes(quiet.to);
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** How long quiet hours have been going, by the clock on the wall. */
export function quietFor({ from, zone }, at) {
  return ((local(zone, at) - minutes(from) + 1440) % 1440) * 60000;
}
