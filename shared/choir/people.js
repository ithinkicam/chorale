import { cast, isLyra } from "./cast.js";
import { names } from "./names.js";
import { drawTerms, kinds, retell, storyOf, termsOf, wording } from "./terms.js";

export const peopleKey = "chorale-dev.people";
export const seatsKey = "chorale-dev.singers";
export const legacyKey = "chorale-dev.seats";

const hour = 3600000;
const resting = 90 * 24 * hour;
const reserve = 100;
const parts = { skin: 6, hair: 6, style: 4 };
const extras = { glasses: 1 / 3, beard: 1 / 10, moustache: 1 / 10 };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const own = (map, key) =>
  object(map) && Object.hasOwn(map, key) ? map[key] : null;
const isSession = (value) => typeof value === "string" && uuid.test(value);
const orNull = (value, valid) => (valid(value) ? value : null);
const text = (value) => typeof value === "string";
const storyPart = (person) => {
  const story = storyOf(person);
  return story ? { story } : {};
};
const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const faceOf = (source) =>
  Object.fromEntries(
    [...Object.keys(parts), ...Object.keys(extras)].map((k) => [k, source[k]]),
  );

const validFace = (face) =>
  object(face) &&
  Object.entries(parts).every(
    ([k, n]) => Number.isInteger(face[k]) && face[k] >= 0 && face[k] < n,
  ) &&
  Object.keys(extras).every((k) => typeof face[k] === "boolean");

// Saved state is shared with other processes, so nothing in it is trusted.
export const validPerson = (p) =>
  object(p) &&
  text(p.name) &&
  /^[^\p{Cc}\p{Cf}]{1,40}$/u.test(p.name) &&
  p.name !== "Cami" &&
  validFace(p.face);

/** Who sits at an address, read from the new saved state or the old one. */
export function seatOf(saved, address) {
  const seat = own(saved?.seats, address);
  if (!object(saved?.people)) return seat;
  if (seat?.unsure) return null;
  const person = own(saved.people, seat?.person);
  if (!person) return null;
  return {
    person: seat.person,
    name: person.name,
    face: person.face,
    ...termsOf(person),
    ...storyPart(person),
    app: person.app,
    sessions: Array.isArray(person.sessions)
      ? person.sessions.filter(isSession)
      : [],
    session: orNull(seat.session, isSession),
    since: seat.since,
  };
}

function load(saved) {
  if (!object(saved?.people)) return null;
  if (!object(saved.seats) && !Object.keys(saved.people).length) return null;
  // Seats can be rebuilt from the next lookup. People can't.
  let dropped = !object(saved.seats);
  const people = new Map();
  for (const [id, p] of Object.entries(saved.people)) {
    if (!/^p\d+$/.test(id) || !validPerson(p)) {
      dropped = true;
      continue;
    }
    const all = Array.isArray(p.sessions) ? p.sessions : [];
    const sessions = all.filter(isSession);
    dropped ||= sessions.length !== all.length;
    // Someone from before these were kept has neither, and nothing is guessed.
    const terms = {};
    for (const kind of kinds) {
      if (!Object.hasOwn(p, kind)) continue;
      const kept = wording(p[kind]);
      if (kept !== undefined) terms[kind] = kept;
      dropped ||= kept !== p[kind];
    }
    const story = storyPart(p);
    dropped ||= !alike(story.story, p.story);
    people.set(id, {
      name: p.name,
      face: faceOf(p.face),
      ...terms,
      ...story,
      app: orNull(p.app, text),
      sessions,
      first: Number.isFinite(p.first) ? p.first : 0,
      last: Number.isFinite(p.last) ? p.last : 0,
    });
  }
  const seats = new Map();
  for (const [address, s] of Object.entries(object(saved.seats) ? saved.seats : {})) {
    if (!object(s) || !people.has(s.person)) {
      dropped = true;
      continue;
    }
    seats.set(address, {
      person: s.person,
      session: orNull(s.session, isSession),
      pid: orNull(s.pid, Number.isSafeInteger),
      ...(Number.isFinite(s.since) ? { since: s.since } : {}),
      ...(s.unsure === true ? { unsure: true } : {}),
    });
  }
  const all = Array.isArray(saved.past) ? saved.past : [];
  const past = all.filter(text);
  dropped ||= past.length !== all.length;
  return { people, seats, past, changed: dropped };
}

function founding(legacy) {
  const founders = cast();
  return Object.fromEntries(
    Object.entries(object(legacy) ? legacy : {})
      .filter(([, id]) => Number.isSafeInteger(id) && id >= 0)
      .map(([address, id]) => {
        const founder = founders[id % founders.length];
        const suffix = Math.floor(id / founders.length);
        const name = founder.name + (suffix ? " " + (suffix + 1) : "");
        return [address, { name, face: faceOf(founder), app: null }];
      }),
  );
}

// The old state tied a name to an address. Everyone in it becomes a person.
function move(singers, legacy, now) {
  const old = object(singers?.seats) ? singers : null;
  const people = new Map(),
    seats = new Map();
  const past = Array.isArray(old?.past) ? old.past.filter(text) : [];
  for (const [address, s] of Object.entries(old?.seats ?? founding(legacy))) {
    if (!validPerson(s)) continue;
    const id = "p" + (people.size + 1);
    people.set(id, {
      name: s.name,
      face: faceOf(s.face),
      app: orNull(s.app, text),
      sessions: [],
      first: now,
      last: now,
    });
    if (s.gone === undefined || now - s.gone <= 600000)
      seats.set(address, { person: id, session: null, pid: null });
  }
  return { people, seats, past, changed: people.size > 0 };
}

const allFaces = () => {
  let faces = [{}];
  for (const [k, n] of Object.entries(parts))
    faces = faces.flatMap((f) =>
      Array.from({ length: n }, (_, v) => ({ ...f, [k]: v })),
    );
  for (const k of Object.keys(extras))
    faces = faces.flatMap((f) => [false, true].map((v) => ({ ...f, [k]: v })));
  return faces;
};

function pickFace(taken, random) {
  const free = (face) => !taken.has(JSON.stringify(faceOf(face)));
  for (let i = 0; i < 8; i++) {
    const face = {};
    for (const [k, n] of Object.entries(parts))
      face[k] = Math.floor(random() * n);
    for (const [k, odds] of Object.entries(extras)) face[k] = random() < odds;
    if (free(face)) return face;
  }
  const rest = allFaces().filter(free);
  return rest[Math.floor(random() * rest.length)];
}

// Names on record stay taken, because their conversations can still be resumed.
function pickName({ people, past }, seated, now, random) {
  const seen = new Map(past.map((name, i) => [name, i - past.length]));
  for (const [id, p] of people)
    seen.set(
      p.name,
      Math.max(seen.get(p.name) ?? -Infinity, seated.has(id) ? now : p.last),
    );
  const free = names.filter((name) => !seen.has(name));
  const any = () => free[Math.floor(random() * free.length)];
  if (free.length >= reserve) return any();
  const known = new Set(names);
  const here = new Set([...seated].map((id) => people.get(id)?.name));
  const [oldest] = [...seen]
    .filter(([name]) => known.has(name) && !here.has(name))
    .sort((a, b) => a[1] - b[1]);
  const rested = oldest && now - oldest[1] > resting;
  return rested || !free.length ? oldest?.[0] : any();
}

/**
 * The next saved state, or `saved` itself when nothing changed. `found` gives
 * what was looked up for an address, and nothing while that is still unknown.
 */
export function seat(
  agents,
  saved,
  {
    found = () => undefined,
    hidden = () => false,
    singers,
    legacy,
    random = Math.random,
    now = Date.now(),
  } = {},
) {
  const state = load(saved) ?? move(singers, legacy, now);
  const { people, seats } = state;
  let { changed } = state;

  const owners = new Map();
  for (const [id, p] of people)
    for (const session of p.sessions)
      if (!owners.has(session)) owners.set(session, id);
  const join = (id, sessions) => {
    for (const session of sessions) {
      if (owners.has(session)) continue;
      people.get(id).sessions.push(session);
      owners.set(session, id);
      changed = true;
    }
  };
  const sit = (address, person, session, pid) => {
    const held = seats.get(address);
    const same = held?.person === person;
    const next = {
      person,
      session: session ?? (same ? held.session : null),
      pid: pid ?? (same ? held.pid : null),
      ...(same
        ? held.since === undefined
          ? {}
          : { since: held.since }
        : { since: now }),
    };
    if (same && !held.unsure && held.session === next.session && held.pid === next.pid)
      return;
    seats.set(address, next);
    changed = true;
  };
  const seatedNow = () =>
    new Set(agents.map((a) => seats.get(a.address)?.person).filter(Boolean));
  const arrive = (app) => {
    const seated = seatedNow();
    const name = pickName(state, seated, now, random);
    if (!name) return null;
    const faces = new Set(
      [...seated].map((id) => JSON.stringify(faceOf(people.get(id).face))),
    );
    let number = people.size + 1;
    while (people.has("p" + number)) number++;
    const id = "p" + number;
    people.set(id, {
      name,
      face: pickFace(faces, random),
      ...drawTerms(random),
      app: app ?? null,
      sessions: [],
      first: now,
      last: now,
    });
    changed = true;
    return id;
  };

  function settle({ address, app }, look) {
    const held = seats.get(address);
    const person = held && people.get(held.person);
    const stayed =
      !!person &&
      (!person.app || !app || person.app === app) &&
      (look.pid == null || held.pid == null || held.pid === look.pid);
    const session = orNull(look.session, isSession);
    const before = (look.follows ?? []).filter(isSession);
    // Without the hook's entry, a cleared agent looks like someone new.
    if (
      (look.unread || look.unlogged) &&
      stayed &&
      person.sessions.length &&
      !owners.has(session)
    )
      return;
    let id = session ? owners.get(session) : stayed ? held.person : null;
    let joining = [];
    if (session && !id) {
      const known = before.findIndex((s) => owners.has(s));
      if (known >= 0) {
        id = owners.get(before[known]);
        joining = [...before.slice(0, known).reverse(), session];
      } else {
        joining = [...before].reverse().concat(session);
        if (stayed && !person.sessions.length) id = held.person;
      }
    }
    id ??= arrive(app);
    if (!id) {
      changed = seats.delete(address) || changed;
      return;
    }
    join(id, joining);
    const who = people.get(id);
    if (app && who.app !== app) {
      who.app = app;
      changed = true;
    }
    sit(address, id, session, look.pid);
  }

  for (const agent of agents) {
    if (isLyra({ app: agent.app, name: agent.name ?? agent.pane_name })) {
      changed = seats.delete(agent.address) || changed;
      continue;
    }
    const look = found(agent.address);
    const waiting = seats.get(agent.address);
    if (look && !look.clearing) settle(agent, look);
    else if (waiting && !waiting.unsure && hidden(agent.address)) {
      seats.set(agent.address, { ...waiting, unsure: true });
      changed = true;
    }
    const person = people.get(seats.get(agent.address)?.person);
    if (person && now - person.last >= hour) {
      person.last = now;
      changed = true;
    }
  }
  return changed
    ? {
        people: Object.fromEntries(people),
        seats: Object.fromEntries(seats),
        past: state.past,
      }
    : saved;
}

/**
 * One singer after changing their own words or story, `person` itself when
 * nothing is different, or null when any of it can't be kept.
 */
export function revise(person, changes) {
  const terms = {};
  for (const kind of kinds) {
    if (!Object.hasOwn(changes, kind)) continue;
    const kept = wording(changes[kind]);
    if (kept === undefined) return null;
    if (kept !== person[kind]) terms[kind] = kept;
  }
  const before = storyOf(person) ?? {};
  const story = retell(before, changes);
  if (!story) return null;
  if (alike(story, before))
    return Object.keys(terms).length ? { ...person, ...terms } : person;
  const { story: _old, ...rest } = { ...person, ...terms };
  return Object.keys(story).length ? { ...rest, story } : rest;
}

/** The saved state after that change, or `saved` itself, or null, likewise. */
export function reword(saved, id, changes) {
  const person = own(saved?.people, id);
  if (!validPerson(person)) return null;
  const next = revise(person, changes);
  if (!next || next === person) return next && saved;
  return { ...saved, people: { ...saved.people, [id]: next } };
}

/** What the session hook's log says about which conversation follows which. */
export function readLinks(log) {
  const follows = new Map(),
    latest = new Map(),
    sessions = new Set();
  for (const line of String(log ?? "").split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!object(entry) || !isSession(entry.session)) continue;
    latest.set(entry.pid, entry);
    sessions.add(entry.session);
    if (isSession(entry.follows) && entry.follows !== entry.session)
      follows.set(entry.session, entry.follows);
  }
  return {
    logged: (session) => sessions.has(session),
    hooked: (pid) => latest.has(pid),
    // Nearest first.
    chain(session) {
      const seen = new Set([session]);
      let next = follows.get(session);
      while (next && !seen.has(next)) {
        seen.add(next);
        next = follows.get(next);
      }
      return [...seen].slice(1);
    },
    // The hook marks the old conversation as cleared before it links the new one.
    clearing(pid, session, now) {
      const entry = latest.get(pid);
      return (
        !!entry &&
        entry.source === "clear" &&
        !entry.follows &&
        entry.session !== session &&
        !follows.has(session) &&
        now - entry.at * 1000 < 60000
      );
    },
  };
}

const conversation = {
  codex: (source) => source?.id || source?.path?.slice(-42, -6),
  antigravity: (source) => /\/brain\/([^/]+)\//.exec(source?.path ?? "")?.[1],
  "claude-code": (source) => source?.sessionId,
};

const appOf = (agent) =>
  agent.app === "agy"
    ? "antigravity"
    : agent.program?.key === "codex"
      ? "codex"
      : agent.app;

/** The conversation ID in a transcript that was found for an agent, or null. */
export function conversationOf(agent, source) {
  const app = appOf(agent);
  return Object.hasOwn(conversation, app) ? orNull(conversation[app](source), isSession) : null;
}

/**
 * The conversation an agent is in. `resolve` finds its transcript the way the
 * Conversation view does. An agent with none to find is `final`.
 */
export async function findSession(
  agent,
  { hc, exec, home, readTextFile, resolve, now = Date.now },
) {
  const got = await hc(["get", agent.address, "--json"]).catch(() => null);
  let pid = null;
  try {
    pid = orNull(JSON.parse(got.stdout).foreground?.pid, Number.isSafeInteger);
  } catch {}
  const app = appOf(agent);
  if (agent.address.includes("/") || !Object.hasOwn(conversation, app))
    return { pid, session: null, follows: [], final: true };
  const source = await resolve({ ...agent, app }).catch(() => null);
  const session = conversationOf(agent, source);
  if ((app !== "claude-code" && app !== "codex") || !session)
    return { pid, session, follows: [] };
  const log = await exec("/usr/bin/tail", [
    "-c",
    "900000",
    home + "/.local/share/chorale/sessions.jsonl",
  ]).catch(() => null);
  const unread = log?.code !== 0;
  const links = readLinks(unread ? "" : log.stdout);
  const found = {
    pid,
    session,
    follows: links.chain(session),
    ...(unread ? { unread } : {}),
  };
  // Codex logs nothing when a conversation ends, so a clear shows only as a
  // conversation the hook has yet to write.
  if (app === "codex")
    return unread || links.logged(session)
      ? found
      : { ...found, [links.hooked(pid) ? "unlogged" : "unhooked"]: true };
  let folder;
  try {
    const file = `${home}/.claude/sessions/${pid}.json`;
    folder = JSON.parse(await readTextFile(file)).cwd;
  } catch {}
  return {
    ...found,
    ...(links.clearing(pid, session, now()) ? { clearing: true } : {}),
    folder,
  };
}

/**
 * Looks an agent's conversation up when it appears and when its status changes,
 * never on each render.
 */
export function sessionWatch({
  find,
  now = Date.now,
  again = 2000,
  patience = 5000,
  settle = 30000,
}) {
  const seen = new Map();
  let started = false;
  const current = (address, entry) => seen.get(address) === entry;
  const answer = (entry, found, cx) => {
    entry.ready = true;
    // A half-finished clear says nothing yet, so the seat is left as it is.
    if (found && !found.clearing) {
      entry.found = found;
      entry.folder = found.folder ?? entry.folder;
    }
    cx.notify();
  };
  // How long the hook still has to write about a new conversation.
  const owed = (entry) =>
    !!entry.fresh && now() - entry.fresh.at < settle + again;
  async function look(agent, entry, cx) {
    for (let tries = 1; ; tries++) {
      if (tries > 1) await cx.sleep(again);
      if (!current(agent.address, entry)) return;
      let result = null;
      try {
        result = await find(agent);
      } catch {}
      if (!current(agent.address, entry)) return;
      entry.last = result ?? entry.last;
      // Without a process, nothing says an arrival is who sat here before.
      const known = !entry.unknown || result?.pid != null;
      if (result?.unlogged && result.session) {
        if (entry.fresh?.session !== result.session)
          entry.fresh = { session: result.session, at: now() };
        // Answered as pending, so the seat waits while this keeps looking.
        if (now() - entry.fresh.at < settle) {
          answer(entry, result, cx);
          continue;
        }
        const { unlogged, ...settled } = result;
        return answer(entry, settled, cx);
      }
      const done =
        (result?.final && known) || (result?.session && !result.clearing);
      if (done && !(result.unhooked && tries < 2))
        return answer(entry, result, cx);
      if (tries >= 2 && !owed(entry)) return;
    }
  }
  async function wait(agent, entry, cx) {
    await cx.sleep(patience);
    if (!current(agent.address, entry) || entry.ready) return;
    if (!entry.unknown || entry.last?.pid != null)
      answer(entry, entry.last ?? { session: null, pid: null }, cx);
  }
  return {
    see(agents, spawn) {
      const present = new Set(agents.map((agent) => agent.address));
      for (const address of seen.keys())
        if (!present.has(address)) seen.delete(address);
      for (const agent of agents) {
        const turn = agent.app + " " + agent.since;
        const old = seen.get(agent.address);
        if (old?.turn === turn) continue;
        const entry = {
          turn,
          // Arriving after the first look, it may not be who sat here before.
          unknown: old ? old.unknown && !old.ready : started,
          ready: false,
          folder: old?.folder,
          fresh: old?.fresh,
        };
        seen.set(agent.address, entry);
        spawn((cx) => look(agent, entry, cx));
        spawn((cx) => wait(agent, entry, cx));
      }
      started ||= agents.length > 0;
    },
    /** Look again on the next render, keeping what is known until then. */
    recheck(address) {
      const entry = seen.get(address);
      if (entry?.ready) entry.turn = null;
    },
    found: (address) => seen.get(address)?.found,
    folder: (address) => seen.get(address)?.folder,
    hidden(address) {
      const entry = seen.get(address);
      return !!entry?.unknown && !entry.ready;
    },
  };
}

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

export function resumeCommand(app, session, folder) {
  if (!isSession(session)) return null;
  if (app === "codex") return "codex resume " + session;
  if (app === "antigravity" || app === "agy")
    return "agy --conversation " + session;
  if (app !== "claude-code" && app !== "claude") return null;
  const resume = "claude --resume " + session;
  return text(folder) && folder.startsWith("/") && !/[\p{Cc}\p{Cf}]/u.test(folder)
    ? "cd " + quote(folder) + " && " + resume
    : resume;
}
