import { isQuiet, quietFor } from "./choices.js";
import { asking, unnamed } from "./watch.js";

/** A message can be written down a little before Herdr says the singer is working. */
const slack = 10000;
/** One phone hears about the same singer's requests at most this often. */
const gap = 120000;
/** After one request goes out to a phone, later ones in this window come together. */
const burst = 10000;
const topicOf = (terminal) => terminal.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 32);

/**
 * Decides which phones hear about what. `get` is Herdr's record of a terminal,
 * or null once it is gone. `began` says whether Cami spoke in a turn and
 * whether it was cut short. `fromPhone` is when she last sent from a phone.
 * `shows` says whether a phone has that conversation on its screen.
 */
export function alerting({ store, words, get, began, fromPhone = () => undefined, shows = () => false, contact, now = Date.now, later = setTimeout }) {
  let looking = false;
  let groupSeq = 0;
  const lastSent = new Map();
  const bursts = new Map();
  const complain = (error) => console.error("Push failed:", error.message);
  const about = (terminal, endpoint) => terminal + " " + endpoint;
  const wants = (kind) => (endpoint) =>
    store.phones().some((phone) => phone.endpoint === endpoint && phone.choices[kind] && !isQuiet(phone.choices.quiet, now()));
  const anyone = (to) => store.phones().some(({ endpoint }) => to(endpoint));
  async function send(alert, to, options) {
    if (!anyone(to)) return;
    const { text, url } = await words(alert);
    await store.send({ title: "Chorale", body: text, url }, { contact, topic: topicOf(alert.terminal), to, ...options });
  }

  async function forCami({ terminal, since }) {
    const record = await get(terminal);
    const state = record?.status?.state;
    if (record?.state !== "live" || (state !== "done" && state !== "idle")) return false;
    const start = since - slack;
    const sent = fromPhone(terminal) >= start;
    // Herdr says "done" until someone looks. A singer with a parent works for another.
    if (!sent && (state !== "done" || record.parent)) return false;
    const { asked, cut } = await began(record, start);
    return !cut && (sent || asked);
  }

  const hold = (endpoint, terminal, at) => store.hold(endpoint, terminal, at).catch(complain);
  const releaseOnQuiet = (entries) => (endpoint) => {
    for (const { terminal } of entries) lastSent.delete(about(terminal, endpoint));
    if (store.phones().some((phone) => phone.endpoint === endpoint && phone.choices.needs))
      return Promise.all(entries.map(({ terminal, at }) => hold(endpoint, terminal, at)));
  };

  const entryMap = (entries) => Object.fromEntries(entries.map(({ terminal, at }) => [terminal, at]));
  const releaseEntries = (endpoint, entries) => store.release(endpoint, entryMap(entries)).catch(complain);
  async function checkBlocked(entry) {
    try {
      const record = await get(entry.terminal);
      return record?.state === "live" && record.status?.state === "blocked" ? { entry, record } : null;
    } catch {
      // Keep the request if Herdr can't be asked right now.
      return { entry, record: null };
    }
  }

  async function flush(endpoint) {
    const current = bursts.get(endpoint);
    if (!current?.pending.size) {
      bursts.delete(endpoint);
      return;
    }
    const entries = [...current.pending.values()];
    current.pending.clear();
    current.busy = true;
    try {
      const phone = () => store.phones().find((one) => one.endpoint === endpoint);
      const first = phone();
      if (!first?.choices.needs) return releaseEntries(endpoint, entries);
      if (isQuiet(first.choices.quiet, now())) {
        await Promise.all(entries.map(({ terminal, at }) => hold(endpoint, terminal, at)));
        return;
      }
      const fresh = entries.filter(({ terminal }) => now() - (lastSent.get(about(terminal, endpoint)) ?? -Infinity) >= gap);
      const stale = entries.filter((entry) => !fresh.includes(entry));
      if (stale.length) await releaseEntries(endpoint, stale);
      if (!fresh.length) return;
      const results = await Promise.all(fresh.map(checkBlocked));
      const answered = fresh.filter((_, i) => !results[i]);
      if (answered.length) await releaseEntries(endpoint, answered);
      const left = results.filter(Boolean);
      if (!left.length) return;
      const latest = phone();
      if (!latest?.choices.needs) return releaseEntries(endpoint, left.map(({ entry }) => entry));
      if (isQuiet(latest.choices.quiet, now())) {
        await Promise.all(left.map(({ entry }) => hold(endpoint, entry.terminal, entry.at)));
        return;
      }
      const kept = left.map(({ entry }) => entry);
      for (const { terminal } of kept) lastSent.set(about(terminal, endpoint), now());
      await releaseEntries(endpoint, kept);
      const wanted = wants("needs"), to = (one) => one === endpoint && wanted(one);
      const unwanted = releaseOnQuiet(kept);
      const stillNeeded = async () => (await Promise.all(kept.map(checkBlocked))).some(Boolean);
      if (left.length === 1) {
        const [{ entry, record }] = left;
        const app = record?.status?.app ?? entry.app;
        const rest = record ? asking(record.status) : entry.rest;
        const name = record ? unnamed(record.name, app) : entry.unnamed;
        // Its tries can take minutes, and nobody else should wait for them.
        void send({ terminal: entry.terminal, app, rest, unnamed: name }, to, { unwanted, stillNeeded }).catch(complain);
        return;
      }
      void store.send({ title: "Chorale", body: left.length + " singers need you", url: "./" }, { contact, topic: "waiting-" + (++groupSeq), to, unwanted, stillNeeded }).catch(complain);
    } finally {
      current.busy = false;
      if (current.pending.size) later(() => void flush(endpoint).catch(complain), burst);
      else bursts.delete(endpoint);
    }
  }

  function openBurst(endpoint) {
    const state = { pending: new Map() };
    bursts.set(endpoint, state);
    later(() => void flush(endpoint).catch(complain), burst);
    return state;
  }

  async function needs(alert) {
    const { terminal, at = now() } = alert;
    const queued = { ...alert, at };
    const immediate = [];
    const heldNow = [];
    for (const { endpoint, choices } of store.phones()) {
      if (!choices.needs) continue;
      if (isQuiet(choices.quiet, now())) {
        void hold(endpoint, terminal, at);
        continue;
      }
      if (now() - (lastSent.get(about(terminal, endpoint)) ?? -Infinity) < gap) continue;
      const active = bursts.get(endpoint);
      if (active) {
        active.pending.set(terminal, queued);
        heldNow.push(hold(endpoint, terminal, at));
        continue;
      }
      openBurst(endpoint);
      immediate.push(endpoint);
    }
    if (heldNow.length) await Promise.all(heldNow);
    if (!immediate.length) return;
    const phones = new Set(immediate), wanted = wants("needs");
    for (const endpoint of phones) lastSent.set(about(terminal, endpoint), now());
    const { text, url } = await words(alert);
    await store.send({ title: "Chorale", body: text, url }, {
      contact, topic: topicOf(terminal), to: (endpoint) => phones.has(endpoint) && wanted(endpoint),
      // Quiet hours began before a try got through.
      unwanted: releaseOnQuiet([{ terminal, at }]),
    });
  }

  /** Finds requests of this night that came while the server was off. */
  async function gather({ endpoint, choices: { quiet }, since }, waiting) {
    const oldest = Math.max(since, now() - quietFor(quiet, now()) - 60000);
    for (const { terminal, at } of waiting) if (at > oldest && isQuiet(quiet, at)) await hold(endpoint, terminal, at);
  }

  async function stillWaiting(held, waiting) {
    const matched = waiting.filter(({ terminal, at }) => held[terminal] === at);
    const results = await Promise.all(
      matched.map(async ({ terminal, latest = held[terminal] }) => {
        const record = await get(terminal);
        if (record?.state !== "live" || record.status?.state !== "blocked") return null;
        // Herdr knows of something its news hasn't brought yet, perhaps another request.
        if (record.status_ms !== latest) return false;
        return { terminal, record };
      }),
    );
    if (results.includes(false)) return null;
    return results.filter(Boolean);
  }

  async function morning(phone, waiting) {
    const { endpoint, choices, held } = phone;
    if (!choices.needs) return;
    if (isQuiet(choices.quiet, now())) return gather(phone, waiting);
    // Requests gathering in a burst are written down too, and it sends them itself.
    const gathering = bursts.get(endpoint);
    if (gathering?.busy || gathering?.pending.size) return;
    if (!Object.keys(held).length) return;
    const left = await stillWaiting(held, waiting);
    if (!left) return;
    await store.release(endpoint, held).catch(complain);
    if (!left.length) return;
    const wanted = wants("needs"), to = (one) => one === endpoint && wanted(one);
    if (left.length === 1) {
      const [{ terminal, record }] = left, { app } = record.status;
      return send({ terminal, app, rest: asking(record.status), unnamed: unnamed(record.name, app) }, to);
    }
    await store.send({ title: "Chorale", body: left.length + " singers need you", url: "./" }, { contact, topic: "waiting", to });
  }

  return {
    needs: (alert) => needs(alert).catch(complain),
    async finished({ terminal, app, since }) {
      try {
        if (!anyone(wants("finishes")) || !(await forCami({ terminal, since }))) return;
        const record = await get(terminal);
        await send({ terminal, app, rest: " has finished", unnamed: unnamed(record?.name, app) }, (endpoint) => wants("finishes")(endpoint) && !shows(endpoint, terminal));
      } catch (error) {
        console.error("Can't tell whose turn finished:", error.message);
      }
    },
    /** Looks for quiet hours that have ended. It tries again later if Herdr can't be asked. */
    async tick(turns) {
      const waiting = turns.waiting();
      if (!waiting || looking) return;
      looking = true;
      try {
        await Promise.all(store.phones().map((phone) => morning(phone, waiting).catch(complain)));
      } catch (error) {
        complain(error);
      } finally {
        looking = false;
      }
    },
  };
}
