import { createHash } from "node:crypto";
import { homedir } from "node:os";
import {
  agentSource,
  identify,
  juneSource,
  changed,
} from "../phone-source.js";
import { faced, singer } from "./seats.js";
import { answers, permitted } from "./agents.js";
import { answerable } from "./requests.js";
import { interruptible, interruptibleApps } from "./interrupt.js";
import { validPerson, resumeCommand } from "../../shared/choir/people.js";
import { storyOf, termsOf } from "../../shared/choir/terms.js";

const core = homedir() + "/.local/bin/herdr-core";

/** June's record: the person the pinned conversation belongs to. */
function recordOf(saved, session) {
  if (!session || !saved?.people || !saved.seats) return null;
  const [id, person] =
    Object.entries(saved.people).find(
      ([, p]) =>
        validPerson(p) &&
        Array.isArray(p.sessions) &&
        p.sessions.includes(session),
    ) ?? [];
  return person ? { id, person } : null;
}

const seatsOf = (saved, id) =>
  Object.entries(saved.seats)
    .filter(([, seat]) => seat?.person === id)
    .sort(([, a], [, b]) => (b.since ?? 0) - (a.since ?? 0));

// The draft belongs to her conversation, whichever terminal it is in.
const draftKeyFor = (session) =>
  createHash("sha256")
    .update(JSON.stringify(["june", session]))
    .digest("hex")
    .slice(0, 32);

/**
 * June's conversation wherever she is seated, or the pinned terminal while
 * there is no people record to follow.
 */
export function followJune({ pin, singers, run, read, allow, approvals = false }) {
  const stopping = (source, address, record, app) =>
    interruptible(source, {
      address,
      record,
      run,
      readText: read,
      identify,
      enabled:
        interruptibleApps.has(app) &&
        pin.sendEnabled === true &&
        permitted(allow, { app, address }),
    });
  const answering = (source, address, record, app) =>
    stopping(
      answerable(source, {
        address,
        record,
        run,
        enabled:
          answers(approvals, { app, address }) &&
          pin.sendEnabled === true &&
          permitted(allow, { app, address }),
      }),
      address,
      record,
      app,
    );

  // A seat can outlast its agent until the roster looks again.
  const without = (addresses) => () => {
    const saved = singers();
    if (!addresses.size) return saved;
    const seats = Object.entries(saved.seats).filter(
      ([address]) => !addresses.has(address),
    );
    return { ...saved, seats: Object.fromEntries(seats) };
  };

  async function ask(args) {
    try {
      const result = await run(core, args);
      return result.code === 0 ? JSON.parse(result.stdout) : null;
    } catch {
      return null;
    }
  }

  // A terminal that has gone and one that wouldn't answer both fail `get`.
  async function living() {
    const list = (await ask(["ls", "--json"]))?.terminals;
    return Array.isArray(list)
      ? new Set(list.filter((t) => t?.state === "live").map((t) => t.address))
      : null;
  }

  const unreachable = (name) => {
    const fail = async () => {
      throw Error("Cannot reach " + name);
    };
    return { read: fail, send: fail };
  };

  const refuse = (message) => async () => {
    throw changed(message);
  };

  /**
   * June in no terminal the Mac can name. If one of her terminals is open and the roster can't say what is in it, she
   * may still be there, so nothing here says which conversation to resume.
   */
  function away(saved, { id, person }, unsure) {
    const { name, sessions } = person;
    const app = person.app ?? "codex";
    const session =
      seatsOf(saved, id).find(([, s]) => sessions.includes(s.session))?.[1]
        .session ?? sessions.at(-1);
    const own = { people: { june: person }, seats: { june: { person: "june" } } };
    return {
      // Her bookmarks can still be read, though nothing new can be kept.
      keeping: () => ({ session, draftKey: draftKeyFor(session), folders: [] }),
      message: async () => null,
      async read() {
        return {
          name,
          app,
          address: null,
          turns: [],
          status: unsure ? "Can’t tell" : "Not running",
          running: unsure ? null : false,
          draftKey: null,
          canSend: false,
          transcript: false,
          face: singer(own, { address: "june", app, status: "idle" })?.face ?? null,
          profile: {
            command: unsure ? null : resumeCommand(app, session),
            session: unsure ? null : session,
            earlier: unsure ? [] : sessions.filter((s) => s !== session),
            terms: termsOf(person),
            ...(storyOf(person) ? { story: storyOf(person) } : {}),
          },
        };
      },
      send: refuse(unsure ? "The Mac can't tell whether " + name + " is running" : name + " isn't running right now"),
    };
  }

  function seated({ name }, { address, found, status }, view) {
    if (!found.path)
      return faced(
        {
          async read() {
            return {
              name,
              app: found.app,
              address,
              turns: [],
              status,
              draftKey: null,
              canSend: false,
              transcript: false,
            };
          },
          send: refuse(name + "'s session changed"),
        },
        view,
      );
    const source = agentSource({
      ...found,
      name,
      draftKey: draftKeyFor(found.session),
      sendEnabled: pin.sendEnabled === true && permitted(allow, found),
      singers: view,
      run,
      read,
    });
    return faced(
      {
        ...source,
        // She may have moved on since the phone looked, so it must say what it saw.
        async send(text, images, expected, options) {
          if (expected === undefined) throw changed(name + "'s session changed");
          return source.send(text, images, expected, options);
        },
      },
      view,
    );
  }

  const hers = (source) => ({
    ...source,
    june: true,
    ...(source.identity
      ? { identity: () => ({ ...source.identity(), june: true }) }
      : {}),
  });

  async function where() {
    const saved = singers();
    const strangers = new Set();
    // Null is a record that can't be read just now, which says nothing about her.
    if (saved === null)
      return { address: null, strangers, source: unreachable("June") };
    const june = recordOf(saved, pin.session);
    if (!june)
      return {
        address: pin.address ?? null,
        pinOnly: true,
        strangers,
        source: answering(
          hers(faced(juneSource({ ...pin, singers, run, read }), singers)),
          pin.address,
          { created_ms: pin.created, foreground: { pid: pin.pid }, status: { app: "codex" } },
          "codex",
        ),
      };
    const { id, person } = june;
    const seats = seatsOf(saved, id).filter(
      ([address, seat]) => !seat.unsure && /^t[0-9a-z]+$/.test(address),
    );
    const live = await living();
    let failed = !live;
    let here;
    const seen = new Set();
    for (const [address, seat] of live ? seats : []) {
      if (!live.has(address)) continue;
      const info = await ask(["get", address, "--json"]);
      const found = info && (await identify(info, { address, run, read }));
      if (!info || found?.failed) failed = true;
      if (!found || found.failed) continue;
      const isHer =
        (!person.app || found.app === person.app) &&
        (found.session
          ? person.sessions.includes(found.session)
          : seat.pid === found.pid);
      if (!isHer) strangers.add(address);
      else {
        seen.add(address);
        // A newer terminal that didn't answer may be where she really is.
        if (!failed) here ??= { address, found, info, status: info.status.state };
      }
    }
    const unsure = seatsOf(saved, id).some(([address, seat]) => seat.unsure && !!live?.has(address));
    return {
      address: here?.address ?? null,
      name: person.name,
      strangers,
      // A terminal of hers is open, and the roster can't say what is in it.
      unsure,
      // Her seats where nobody has just confirmed that it is her.
      doubtful: new Set(seats.map(([a]) => a).filter((a) => !seen.has(a))),
      source: here
        ? answering(
            hers(seated(person, here, without(strangers))),
            here.address,
            here.info,
            here.found.app,
          )
        : failed
          ? unreachable(person.name)
          : hers(away(saved, june, unsure)),
    };
  }

  return {
    where,
    source: {
      /** One look at where she is, for a request that asks more than one thing. */
      current: async () => (await where()).source,
      read: async () => (await where()).source.read(),
      image: async (...args) => (await where()).source.image?.(...args),
      send: async (...args) => (await where()).source.send(...args),
      answer: async (...args) => (await where()).source.answer?.(...args),
      interrupt: async (...args) => (await where()).source.interrupt?.(...args),
    },
    /** The words and link of a notification, once it is known where June is. */
    async alert({ terminal, app, rest, unnamed }) {
      const here = await where();
      const name =
        here.pinOnly && terminal === pin.address
          ? "June"
          : here.doubtful?.has(terminal)
            ? unnamed
            : (singer(singers(), { address: terminal, app })?.name ?? unnamed);
      return {
        text: name + rest,
        url:
          terminal === here.address
            ? "./?view=live"
            : "./?view=live&agent=" + encodeURIComponent(terminal),
      };
    },
  };
}
