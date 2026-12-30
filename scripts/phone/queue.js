import { closeSync, constants, mkdirSync, openSync, readFileSync } from "node:fs";
import { readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { deliver, handOver, look, processKey } from "../../native/composer/delivery.js";
import {
  advance,
  carry,
  enqueue,
  newQueue,
  recover,
  setAside,
  settle,
  takeBack,
} from "../../shared/conversation/queue.js";

// Longer than the Mac's own list waits, so that when both hold something for a
// singer, the Mac's goes first and its turn is seen before the phone's follows.
const patience = settle + 3000;
const most = 20;
const remembered = 200;
// Herdr's news of a turn can come a moment after the send that began it.
const newsy = 2000;
const landingTTL = 120000;
const longest = 12 * 3600000;
const week = 7 * 24 * 3600000;
// A held queue is looked at less often, because each look reads the transcript.
const pause = 5000;
// As does each look at a program that may hold messages itself.
const glance = 2000;
// macOS holds this lock for as long as the process lives, however it ends.
const O_EXLOCK = 0x20;

const refuse = (status, message) => Object.assign(Error(message), { status });

/**
 * Keeps how long each message has waited on a stopped singer, so that a night
 * spent on a request isn't held against it. True when there is more to save.
 */
function noteStops(q, { state, since }, now) {
  const at = Number.isFinite(since) ? Math.min(since, now) : now;
  if (state === "blocked") {
    // A request can say more about itself and still be the same one.
    if (Number.isFinite(q.stopped)) return false;
    q.stopped = at;
    return true;
  }
  if (!Number.isFinite(q.stopped)) return false;
  for (const item of q.queue.waiting)
    item.still = (item.still ?? 0) + Math.max(0, at - Math.max(q.stopped, item.at));
  q.stopped = null;
  return true;
}
const waited = (q, item, now) =>
  now - item.at - (item.still ?? 0) -
  (Number.isFinite(q.stopped) ? Math.max(0, now - Math.max(q.stopped, item.at)) : 0);

// Programs that hold a message typed while they work, and show in their conversation when it was taken in. Codex would
// put it into the turn that is running, and the phone can't send to Antigravity.
const canHold = ["claude-code"];

const processOf = ({ created, pid }) =>
  processKey({ created_ms: created, foreground: { pid } });

export const queueFolder = () =>
  process.env.CHORALE_QUEUE ||
  join(homedir(), ".local/share/chorale/phone-queue");

/** Core's command as the shared delivery code wants it, exit codes included. */
export const coreWith = (run) => async (args) => {
  try {
    // A send waits while someone is typing in the terminal.
    return await run(homedir() + "/.local/bin/herdr-core", args, {
      timeout: args[0] === "send" ? 45000 : 6000,
    });
  } catch (error) {
    if (!Number.isInteger(error.code)) throw error;
    return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
};

/**
 * Messages from the phone that wait for a singer's next turn. The rules are the
 * Mac's, in shared/conversation/queue.js. This keeps them in one private file,
 * and saves before anything is typed, so a restart can't send a message twice.
 */
export function phoneQueue({ folder, hc, resolve, photos, native = [], now = Date.now, sent = () => {} }) {
  const file = join(folder, "queue.json");
  const photoFile = (name) => join(folder, name);
  const held = new Set();
  const ready = new WeakMap();
  const later = new WeakMap();
  const went = new Map();
  const landings = new Map();
  const rested = new WeakMap();
  const tending = new WeakSet();
  const glanced = new WeakMap();
  const handedIn = (q) => q.handed ?? [];
  const elsewhere = "Handed to an earlier conversation · check Terminal";
  /** Sets aside what a program was handed, when nobody can say what became of it. */
  function doubtHanded(q, why) {
    q.queue.aside.push(...handedIn(q).map(({ handed, words, ...item }) => ({ ...item, why })));
    q.handed = [];
    return true;
  }
  const holdsIt = (app) => Array.isArray(native) && native.includes(app) && canHold.includes(app);
  const pruneLandings = () => {
    for (const [id, entry] of landings)
      if (now() - entry.at > landingTTL) landings.delete(id);
  };
  let lock = null,
    problem = "",
    queues = [],
    saving = Promise.resolve(),
    turnstile = Promise.resolve();

  function load() {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return [];
    }
    const saved = JSON.parse(text);
    if (saved?.version !== 1 || !Array.isArray(saved.queues)) throw Error("Unknown queue file");
    return saved.queues.map((q) => {
      if (typeof q.key !== "string" || !Array.isArray(q.queue?.waiting) || !Array.isArray(q.queue.aside))
        throw Error("Unknown queue file");
      if (q.handed !== undefined && !Array.isArray(q.handed)) throw Error("Unknown queue file");
      recover(q.queue);
      return q;
    });
  }

  // Two servers with one file could each send the same message.
  function open() {
    if (lock !== null) return !problem;
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      lock = openSync(
        join(folder, "lock"),
        constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK,
        0o600,
      );
    } catch {
      return false;
    }
    try {
      queues = load();
    } catch (error) {
      // Left as it is, so nothing in it is lost or sent.
      problem = "Messages saved from the phone can’t be read. None were sent.";
      console.error("Phone queue:", error.message);
    }
    return !problem;
  }

  async function write() {
    const text = JSON.stringify({ version: 1, queues }, null, 1) + "\n";
    await writeFile(file + ".next", text, { mode: 0o600, flush: true });
    await rename(file + ".next", file);
    const used = new Set(queues.flatMap((q) => [...handedIn(q), ...q.queue.waiting, ...q.queue.aside]).flatMap((i) => i.images));
    for (const name of await readdir(folder))
      if (/^photo-/.test(name) && !used.has(name) && !fresh.has(name))
        await unlink(photoFile(name)).catch(() => {});
  }
  const fresh = new Set();
  function save() {
    // An empty queue stays while its receipts could still answer a repeat.
    queues = queues.filter(
      (q) =>
        q.queue.waiting.length ||
        q.queue.aside.length ||
        handedIn(q).length ||
        (q.received.length && now() - q.at < week),
    );
    const next = saving.then(write);
    saving = next.catch(() => {});
    return next;
  }
  const inTurn = (work) => {
    const next = turnstile.then(work);
    turnstile = next.catch(() => {});
    return next;
  };
  const unsaved = (error) => {
    console.error("Phone queue:", error.message);
    return refuse(503, "Could not save the message");
  };

  const targetOf = (about) => ({
    address: about.address,
    name: about.name,
    app: about.app,
    created: about.created,
    pid: about.pid,
    june: about.june === true,
  });
  const same = (a, b) => a.address === b.address && a.created === b.created && a.pid === b.pid;

  /** This conversation's queue, taking in what earlier ones at the terminal left. */
  function queueFor(about) {
    let mine = queues.find((q) => q.key === about.draftKey), moved = false;
    if (!mine) mine = { key: about.draftKey, target: targetOf(about), queue: newQueue(), received: [] };
    else if (!same(mine.target, about) && !mine.queue.busy) {
      if (mine.queue.waiting.length) setAside(mine.queue, "Terminal changed");
      moved = handedIn(mine).length > 0 && doubtHanded(mine, elsewhere);
      mine.target = targetOf(about);
      mine.stopped = null;
    }
    mine.target.name = about.name;
    for (const other of queues)
      if (other !== mine && belongs(other, about) && carry(other.queue, mine.queue, "From an earlier conversation"))
        moved = true;
    if (moved && !queues.includes(mine)) queues.push(mine);
    return { mine, moved };
  }
  const belongs = ({ target }, about) =>
    about.june ? target.june : !target.june && target.address === about.address;

  const itemId = (q, item) => q.key.slice(0, 16) + "." + item.id;
  const itemView = (q) => (item) => ({
    id: itemId(q, item),
    text: item.text,
    photos: item.images.length,
    ...(item.sending || item.handed ? { sending: true } : {}),
    ...(item.handed ? { handed: true } : {}),
    ...(item.why ? { why: item.why } : {}),
  });
  function find(id) {
    const [key, n] = String(id).split(".");
    for (const q of queues)
      if (q.key.slice(0, 16) === key) {
        const item = [...handedIn(q), ...q.queue.waiting, ...q.queue.aside].find((i) => String(i.id) === n);
        if (item) return { q, item };
      }
    return null;
  }

  /** What a conversation's page needs to know about its waiting messages. */
  async function view(source, snapshot) {
    const usable = open();
    const known = source.identity?.();
    const about = known ?? { address: snapshot.address, june: source.june === true };
    let shown;
    if (known && usable) {
      const { mine, moved } = queueFor(known);
      if (moved) await save().catch(unsaved);
      shown = [mine];
    } else shown = queues.filter((q) => belongs(q, about));
    const all = (list) => shown.flatMap((q) => q.queue[list].map(itemView(q)));
    const waiting = shown.flatMap((q) => [...handedIn(q), ...q.queue.waiting].map(itemView(q)));
    const resting = snapshot.status === "idle" || snapshot.status === "done";
    pruneLandings();
    const landed = {};
    for (const q of shown) {
      const prefix = q.key.slice(0, 16) + ".";
      for (const [id, entry] of landings)
        if (id.startsWith(prefix)) landed[id] = entry.landed;
    }
    return {
      canQueue:
        usable &&
        known?.allowed === true &&
        snapshot.transcript === true &&
        // Nothing is typed at a request. These wait until it is settled and the turn has ended.
        ((snapshot.status === "blocked" && !snapshot.stop) ||
          (snapshot.status === "working" &&
            (snapshot.canSend !== true || waiting.length > 0)) ||
          (resting && waiting.length > 0 && !snapshot.stop)),
      queue: {
        waiting,
        aside: all("aside"),
        note: shown.map((q) => q.queue.note).find(Boolean) ?? "",
        problem,
        received: shown.flatMap((q) => q.received).slice(-30),
        ...(Object.keys(landed).length ? { landed } : {}),
      },
    };
  }

  const add = (source, { id, text, images, draftKey }) =>
    inTurn(async () => {
      const about = source.identity?.();
      if (about && about.allowed !== true) throw refuse(403, "Sending is off");
      if (!about?.path || draftKey !== about.draftKey) throw refuse(409, "The conversation changed");
      if (!open()) throw refuse(503, "The queue isn't available");
      const { mine } = queueFor(about);
      if (mine.received.includes(id)) return;
      if (handedIn(mine).length + mine.queue.waiting.length + mine.queue.aside.length >= most) throw refuse(429, "Too many are waiting");
      const names = [];
      try {
        for (const image of images) {
          const name = "photo-" + randomUUID() + ".jpg";
          names.push(name);
          fresh.add(name);
          await writeFile(photoFile(name), Buffer.from(image.split(",")[1], "base64"), { mode: 0o600, flag: "wx", flush: true });
        }
        enqueue(mine.queue, { text, images: names }, about.path);
        const item = mine.queue.waiting.at(-1);
        item.at = mine.at = now();
        mine.received = [...mine.received, id].slice(-remembered);
        if (!queues.includes(mine)) queues.push(mine);
        try {
          await save();
        } catch (error) {
          // Already gone means a later save worked, so it was accepted after all.
          if (takeBack(mine.queue, item.id)) {
            mine.received = mine.received.filter((other) => other !== id);
            throw error;
          }
        }
      } catch (error) {
        throw unsaved(error);
      } finally {
        for (const name of names) fresh.delete(name);
      }
    });

  const gone = () => refuse(409, "That message has gone, or is on its way");

  /** Gives a message back to the page. It stays here, unsendable, until removed. */
  const edit = (id) =>
    inTurn(async () => {
      const found = open() && find(id);
      const item = found && takeBack(found.q.queue, found.item.id);
      if (!item) throw gone();
      found.q.queue.aside.push({ ...item, why: "Taken back to edit" });
      await save().catch((error) => {
        throw unsaved(error);
      });
      const images = await Promise.all(
        item.images.map(async (name) => "data:image/jpeg;base64," + (await readFile(photoFile(name), "base64"))),
      );
      return { text: item.text, images };
    });

  /** False when it had already gone from the list. */
  const remove = (id) =>
    inTurn(async () => {
      const found = open() && find(id);
      if (!found) return false;
      if (!takeBack(found.q.queue, found.item.id)) throw gone();
      await save().catch((error) => {
        throw unsaved(error);
      });
      return true;
    });

  /** Holds waiting messages without sending them, e.g. after Cami stops a singer. */
  const hold = (source, why = "Held after stop") =>
    inTurn(async () => {
      const about = source.identity?.();
      if (!about) return false;
      if (!open()) {
        if (problem) return false;
        throw refuse(503, "The queue isn't available");
      }
      const { mine, moved } = queueFor(about);
      const paused =
        mine.queue.waiting.some((item) => !item.sending) &&
        setAside(mine.queue, why);
      if (!paused && !moved) return false;
      await save().catch((error) => {
        throw unsaved(error);
      });
      return paused;
    });

  /** Runs Cami's own Send with the follow-ups for that singer held still. Its name is kept, in case the page never hears. */
  async function direct(source, send, id) {
    const about = source.identity?.();
    if (!about || !open()) {
      const result = await send();
      if (about) sent(about.address);
      return result;
    }
    const { mine } = queueFor(about);
    if (held.has(mine.key) || mine.queue.waiting.some((i) => i.sending))
      throw Object.assign(refuse(409, "A follow-up is on its way"), { untyped: true });
    held.add(mine.key);
    try {
      const result = await send();
      sent(about.address);
      if (Number.isInteger(result?.turn)) mine.queue.after = result.turn;
      if (id) {
        mine.at = now();
        mine.received = [...mine.received, id].slice(-remembered);
        if (!queues.includes(mine)) queues.push(mine);
        await save().catch(unsaved);
      }
      return result;
    } finally {
      mine.queue.quiet = null;
      held.delete(mine.key);
    }
  }

  async function composed(item) {
    const known = ready.get(item);
    if (known && now() - known.at < 3600000) return known.text;
    const images = await Promise.all(
      item.images.map(async (name) => "data:image/jpeg;base64," + (await readFile(photoFile(name), "base64"))),
    );
    const text = await photos(item.text, images);
    ready.set(item, { text, at: now() });
    return text;
  }

  /**
   * Looks for what a program was handed. It counts as delivered once it is in the conversation, and is never typed
   * again, whatever is found. True when something changed.
   */
  async function settleHanded(q, core) {
    if (!core) return false;
    const items = handedIn(q);
    if (core.gone) return doubtHanded(q, elsewhere);
    const source = await resolve(q.target), about = source?.identity?.();
    if (!about?.path) return false;
    if (!same(q.target, about) || items.some((item) => item.path !== about.path)) return doubtHanded(q, elsewhere);
    const taken = await source.taken(items.map(({ words, handed }) => ({ text: words, at: handed })));
    q.handed = handedIn(q).filter((item) => !taken[items.indexOf(item)]);
    if (!["idle", "done"].includes(core.state) || !q.handed.length) rested.delete(q);
    else if (!rested.has(q)) rested.set(q, now());
    else if (now() - rested.get(q) >= patience) return doubtHanded(q, "Handed over, but not seen in the conversation · check Terminal");
    return q.handed.length < items.length;
  }

  /** Gives the next message to a working program that keeps a queue of its own. True when something changed. */
  async function handNext(q) {
    const { queue, target, key } = q, item = queue.waiting[0];
    if (!item || queue.busy || held.has(key)) return false;
    queue.busy = true;
    try {
      const source = await resolve(target), about = source?.identity?.();
      // Anything else is for the ordinary look to settle once the turn ends.
      if (!about?.path || about.allowed !== true || !same(target, about) || about.path !== item.path) return false;
      const text = await composed(item).catch(() => null);
      if (text === null) return setAside(queue, "Held", item, "Image unavailable");
      // Cami may have taken it back during those checks.
      if (queue.waiting[0] !== item || held.has(key)) return false;
      item.sending = true;
      try {
        // Saved as on its way before a word is typed.
        await save();
      } catch {
        item.sending = false;
        return false;
      }
      const at = now();
      const seat = { address: target.address, app: target.app, processKey: processOf(target) };
      const result = await handOver(seat, text, hc);
      item.sending = false;
      if (result.unsure) return setAside(queue, "Held", item, "May have been sent · check Terminal");
      if (!result.sent) return true;
      queue.waiting = queue.waiting.filter((other) => other !== item);
      q.handed = [...handedIn(q), { ...item, handed: at, words: text }];
      queue.after = queue.quiet = null;
      ready.delete(item);
      sent(target.address);
      return true;
    } finally {
      queue.busy = false;
    }
  }

  async function pump(q) {
    if (tending.has(q)) return false;
    tending.add(q);
    try {
      if (!handedIn(q).length && !holdsIt(q.target.app)) return await follow(q);
      if (now() - (glanced.get(q) ?? -Infinity) < glance) return false;
      glanced.set(q, now());
      const seat = { address: q.target.address, app: q.target.app, processKey: processOf(q.target) };
      const core = await look(seat, hc);
      const settled = handedIn(q).length > 0 && (await settleHanded(q, core));
      if (core?.state === "working" && holdsIt(q.target.app)) return (await handNext(q)) || settled;
      // The next one waits until it is known what became of those before it.
      return handedIn(q).length ? settled : (await follow(q)) || settled;
    } catch {
      return false;
    } finally {
      tending.delete(q);
    }
  }

  async function follow(q) {
    const { queue, target, key } = q;
    if (!queue.waiting.length) return false;
    if (queue.note && now() < later.get(q)) return false;
    const seat = { address: target.address, tab: "", app: target.app, program: { key: target.app }, processKey: processOf(target) };
    let noted = false;
    const changed = await advance(queue, {
      now,
      settle: patience,
      resting: () => true,
      async look() {
        const core = await look(seat, hc);
        if (!core || core.gone) return core;
        // Seen first, since a request may have begun while the server was off.
        noted = noteStops(q, core, now());
        return queue.waiting.some((i) => waited(q, i, now()) > longest)
          ? { gone: "Waited over 12 hours" }
          : core;
      },
      async read() {
        const source = await resolve(target);
        const about = source?.identity?.();
        if (!about?.path) return null;
        if (about.allowed !== true) return { gone: "Sending is off" };
        if (!same(target, about)) return { gone: "Terminal changed" };
        return { path: about.path, stop: await source.lastStop() };
      },
      stopped: (found) => !!found.stop,
      available: () => composed(queue.waiting[0]).then(() => true, () => false),
      async send(item, turn) {
        const no = { sent: false, unsure: false };
        const { text } = ready.get(item);
        try {
          // Saved as on its way before a word is typed.
          await save();
        } catch {
          return no;
        }
        if (held.has(key)) return no;
        const result = await deliver(
          seat,
          { ...seat, status: "idle" },
          text,
          hc,
          undefined,
          undefined,
          now,
          false,
          (record) => record.turn === turn && record.status?.app === target.app,
        );
        if (result.sent || result.unsure) ready.delete(item);
        if (result.sent) {
          went.set(target.address, now());
          sent(target.address);
          if (result.landed) {
            pruneLandings();
            landings.set(itemId(q, item), { landed: result.landed, at: now() });
          }
        }
        return result;
      },
    });
    later.set(q, now() + pause);
    return changed || noted;
  }

  /** One look at every singer with something waiting. */
  async function tick() {
    if (!open()) return;
    const changed = await Promise.all(
      queues.filter((q) => q.queue.waiting.length || handedIn(q).length).map(pump),
    );
    if (changed.some(Boolean)) await save().catch(unsaved);
  }

  /** Whether a singer's next turn is still to come from here. */
  const holds = (address) =>
    now() - (went.get(address) ?? -Infinity) < newsy ||
    queues.some((q) => q.target.address === address && (q.queue.waiting.length > 0 || handedIn(q).length > 0));

  /** Whether this list has nothing for a singer. False when it can't be read. */
  const clear = (address) =>
    open() &&
    !holds(address) &&
    !queues.some((q) => q.target.address === address && q.queue.aside.length > 0);

  /** Counts for the list of agents, and messages whose singer isn't in it. */
  function list(agents) {
    open();
    const counts = {},
      unsent = [];
    for (const q of queues) {
      const { aside } = q.queue, waiting = [...handedIn(q), ...q.queue.waiting];
      if (!waiting.length && !aside.length) continue;
      const agent = agents.find((a) => (q.target.june ? a.pinned : !a.pinned && a.address === q.target.address));
      if (agent) {
        const count = (counts[agent.address] ??= { waiting: 0, aside: 0 });
        count.waiting += waiting.length;
        count.aside += aside.length;
      } else unsent.push({ name: q.target.name, items: [...aside, ...waiting].map(itemView(q)) });
    }
    return { counts, unsent, problem };
  }

  function close() {
    if (lock !== null) closeSync(lock);
    lock = null;
    queues = [];
  }
  return { view, add, edit, remove, direct, hold, tick, list, holds, clear, close };
}
