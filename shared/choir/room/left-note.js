// What a saved note may hold and when it was written. Both the phone's server and
// the Mac's Conversation use this. Staging copies it out of this folder, so it
// needs no other file, and is given `wording` from terms.js.

export const longest = 160, parts = ["next", "needs", "suggests"];
export const mostBytes = 4000;

/** The note in a file's text, or null when it can't be shown. */
export function savedNote(text, wording) {
  const words = (value) => (typeof value === "string" && wording(value, longest) === value ? value : null);
  try {
    const { line, at, address, created, turn, ...rest } = JSON.parse(text);
    if (!words(line) || !Number.isSafeInteger(at)) return null;
    const note = { line, at, address, created, turn };
    for (const part of parts) note[part] = words(rest[part]) ?? "";
    return note;
  } catch {
    return null;
  }
}

/**
 * Whether more has happened since the note. Herdr's number goes up when a turn
 * ends or pauses, and a note is written during a turn. `heard` says whether
 * anyone wrote to the singer since, or null when that can't be told.
 */
export function progress(note, { address, created, turn, state }, heard, now) {
  const same = note.address === address && note.created === created;
  if (!same || !Number.isSafeInteger(turn) || !Number.isSafeInteger(note.turn) || note.at > now) return "unknown";
  const steps = turn - note.turn, working = state === "working";
  if (steps < 0) return "unknown";
  if (heard === true || steps > 1 || (steps === 1 && working)) return "more";
  if (heard === null || (steps === 0 && !working)) return "unknown";
  return steps === 0 ? "writing" : "ended";
}
