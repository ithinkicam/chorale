import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { roster } from "../../shared/choir/roster.js";
import {
  peopleKey,
  seatsKey,
  seatOf,
  resumeCommand,
} from "../../shared/choir/people.js";
import { storyOf, termsOf } from "../../shared/choir/terms.js";
import { faceId } from "../../shared/choir/faces.js";
import { robeColour } from "../../shared/liturgical.js";

const kept = new Map();

// The roster mod writes this file while we read it, and it may not exist yet.
// Null means it is there but unreadable, with nothing good held.
export function savedSingers(
  home = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"),
  now = Date.now(),
) {
  const last = kept.get(home) ?? {};
  try {
    const all = JSON.parse(readFileSync(join(home, "shared.json"), "utf8"));
    const saved = all[peopleKey]?.people ? all[peopleKey] : all[seatsKey];
    kept.set(home, { saved });
    return saved;
  } catch (error) {
    const since = last.since ?? now;
    kept.set(home, { ...last, since });
    if (now - since >= 60000) return undefined;
    return "saved" in last || error.code === "ENOENT" ? last.saved : null;
  }
}

export function singer(saved, { address, app, status }) {
  const [row] = roster([{ address, app, status }], saved).rows;
  if (!row.face) return null;
  return {
    name: row.name,
    face: row.hood
      ? `api/faces/${faceId(row.face, row.hood, row.pose, robeColour())}.svg`
      : null,
  };
}

// Words belong with the name, so they go out only when the name does.
function profileOf(saved, { address, app }, live, named) {
  const held = seatOf(saved, address);
  const session = live?.session ?? held?.session ?? null;
  const story = named ? storyOf(held) : null;
  return {
    command: resumeCommand(app, session, live?.folder),
    session,
    earlier: held?.sessions?.includes(session)
      ? held.sessions.filter((s) => s !== session)
      : [],
    ...(named ? { terms: termsOf(held) } : {}),
    ...(story ? { story } : {}),
  };
}

/** The words a singer chose for themself, or null for an agent whose name isn't a singer's. */
export function chosen(saved, agent) {
  if (!singer(saved, agent)) return null;
  const held = seatOf(saved, agent.address);
  return { terms: termsOf(held), story: storyOf(held) };
}

export const faced = (source, singers) => ({
  ...source,
  async read() {
    const snapshot = await source.read();
    const saved = singers();
    const seated = singer(saved, snapshot);
    return {
      ...snapshot,
      face: seated?.face ?? null,
      profile: profileOf(saved, snapshot, source.resume?.(), !!seated),
    };
  },
});
