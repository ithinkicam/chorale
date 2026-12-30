import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { personAt, roster } from "../../shared/choir/roster.js";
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

export function singer(saved, { address, app, status, name }) {
  const [row] = roster([{ address, app, status, name }], saved).rows;
  if (!row.face) return null;
  return {
    name: row.name,
    face: row.hood
      ? `api/faces/${faceId(row.face, row.hood, row.pose, robeColour())}.svg`
      : null,
  };
}

// Words belong with the name, so they go out only when the name does.
function profileOf(saved, { address, app, name }, live, named) {
  const held = personAt(saved, { address, app, name });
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
  const held = personAt(saved, agent);
  return { terms: termsOf(held), story: storyOf(held) };
}

/** The seat's own person has another seat that nobody can vouch for, so an older conversation may be open there. */
const elsewhereInDoubt = ({ seats }, address) =>
  Object.entries(seats).some(([at, { person, unsure }]) => at !== address && unsure && person === seats[address]?.person);

export const faced = (source, singers) => ({
  ...source,
  /** The conversation found in this terminal, or null if the roster or the terminal leaves any doubt whose it is. */
  conversation() {
    const saved = singers(), live = source.resume?.(), at = source.identity?.();
    if (!live?.session || !at || !saved?.people || !saved.seats || saved.seats[at.address]?.unsure) return null;
    const held = seatOf(saved, at.address);
    // A new conversation can start here before the roster knows, and it isn't the old singer's.
    if (held && !held.sessions?.includes(live.session)) return null;
    const { command, session, earlier } = profileOf(saved, at, live, false);
    const open = new Set(Object.values(saved.seats).map((seat) => seat?.session));
    return { command, session, earlier: elsewhereInDoubt(saved, at.address) ? [] : earlier.filter((one) => !open.has(one)), folders: source.keeping?.().folders ?? [] };
  },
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
