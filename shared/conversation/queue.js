// Follow-ups that wait for a singer's turn to end. Each goes once, in order,
// as a turn of its own. Anything in doubt is set aside for Cami, never sent again.
// A stop hook can send a singer back to work after it says it is done.
export const settle = 4000;
const mayHave = "May have been sent · check Terminal";
const rests = (state) => state === "idle" || state === "done";

export const newQueue = () => ({
  waiting: [],
  aside: [],
  after: null,
  quiet: null,
  busy: false,
  note: "",
  nextId: 1,
});

/** Holds what waits, except one on its way, which its own send settles. */
export function setAside(queue, why, about = null, reason = why) {
  const stays = (item) => item.sending === true;
  for (const item of queue.waiting)
    if (!stays(item)) queue.aside.push({ ...item, why: item === about ? reason : why });
  queue.waiting = queue.waiting.filter(stays);
  queue.after = null;
  queue.quiet = null;
  queue.note = "";
  return true;
}

export function enqueue(queue, { text, images }, path) {
  if (queue.waiting.some((item) => item.path !== path))
    setAside(queue, "New conversation");
  queue.waiting.push({ id: queue.nextId++, text, images, path });
}

/** Takes one back out, or nothing once it is on its way. */
export function takeBack(queue, id) {
  const item = [...queue.waiting, ...queue.aside].find((i) => i.id === id);
  if (!item || item.sending) return null;
  queue.waiting = queue.waiting.filter((i) => i !== item);
  queue.aside = queue.aside.filter((i) => i !== item);
  return item;
}

/** Makes a queue read back from a file safe to use. True when something changed. */
export function recover(queue) {
  queue.busy = false;
  queue.quiet = null;
  const item = queue.waiting.find((i) => i.sending);
  if (!item) return false;
  item.sending = false;
  return setAside(queue, "Held", item, mayHave);
}

/** Moves what an older view of this terminal still holds to where Cami can see it. */
export function carry(from, to, why) {
  if (from.busy) return false;
  setAside(from, why);
  const items = from.aside.map((item) => ({ ...item, id: to.nextId++ }));
  to.aside.push(...items);
  from.aside = [];
  return items.length > 0;
}

const wait = (queue, note = "") => {
  const changed = queue.note !== note;
  queue.note = note;
  return changed;
};

async function deliverNext(queue, item, io) {
  const core = await io.look();
  if (core?.gone) return setAside(queue, core.gone);
  const ended = queue.after === null || core?.turn > queue.after;
  if (!core || !rests(core.state) || !ended) {
    queue.quiet = null;
    return wait(queue);
  }
  if (queue.quiet?.turn !== core.turn)
    queue.quiet = { turn: core.turn, at: io.now() };
  if (io.now() - queue.quiet.at < (io.settle ?? settle)) return wait(queue);
  const found = await io.read();
  if (found?.gone) return setAside(queue, found.gone);
  if (!found?.path) return wait(queue, "can’t confirm the conversation yet");
  if (found.path !== item.path) return setAside(queue, "New conversation");
  if (io.stopped(found)) return wait(queue, "out of usage, so they go after your next message");
  if (!(await io.available(item.images)))
    return setAside(queue, "Held", item, "Image unavailable");
  // Cami may have taken it back during those checks.
  if (queue.waiting[0] !== item) return false;
  item.sending = true;
  const result = await io.send(item, core.turn);
  item.sending = false;
  if (result.unsure)
    return setAside(queue, "Held", item, mayHave);
  if (!result.sent) {
    queue.quiet = null;
    return wait(queue);
  }
  queue.waiting = queue.waiting.filter((other) => other !== item);
  if (!result.started)
    return setAside(queue, "Held · the last one didn’t start a turn");
  queue.after = result.turn;
  return wait(queue) || true;
}

/** One look at whether the next follow-up can go. True when something changed. */
export async function advance(queue, io) {
  const item = queue.waiting[0];
  if (!item || queue.busy) return false;
  if (!io.resting()) {
    queue.quiet = null;
    return wait(queue);
  }
  queue.busy = true;
  try {
    return await deliverNext(queue, item, io);
  } catch {
    if (!item.sending) return false;
    item.sending = false;
    return setAside(queue, "Held", item, mayHave);
  } finally {
    queue.busy = false;
  }
}
