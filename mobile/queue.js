// Messages the Mac is holding for a singer's next turn.
const noQueue = { waiting: [], aside: [], received: [], note: "", problem: "", landed: {} };
const validLanded = (v) => v === "started" || v === "joined" || v === "none";
const landedFrom = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [id, how] of Object.entries(value))
    if (validLanded(how)) out[id] = how;
  return out;
};
export function sentNotice(how, name, earlier = false) {
  const base = earlier ? "Sent to the earlier session." : "Sent.";
  if (how === "joined")
    return earlier
      ? base + " It joined the running turn."
      : base + " " + name + " is still working and will see it.";
  if (how === "none") return base + " Nothing has started yet.";
  return base;
}
const itemsFrom = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((i) => typeof i?.id === "string" && typeof i.text === "string")
    .map((i) => ({
      id: i.id,
      text: i.text,
      photos: Number.isInteger(i.photos) ? i.photos : 0,
      sending: i.sending === true,
      ...(i.handed === true ? { handed: true } : {}),
      why: typeof i.why === "string" ? i.why : "",
    }));
export const queueFrom = (value) => ({
  waiting: itemsFrom(value?.waiting),
  aside: itemsFrom(value?.aside),
  received: Array.isArray(value?.received) ? value.received : [],
  note: typeof value?.note === "string" ? value.note : "",
  problem: typeof value?.problem === "string" ? value.problem : "",
  landed: landedFrom(value?.landed),
});
const without = (queue, id) => ({
  ...queue,
  waiting: queue.waiting.filter((i) => i.id !== id),
  aside: queue.aside.filter((i) => i.id !== id),
});
/**
 * Whether a message that was waiting has now reached the singer. Leaving the list
 * isn't enough, as it could have been removed: its words must also have turned up
 * in the singer's conversation since. `held` is what was waiting, kept between looks.
 */
export function handedOver(held, { waiting, aside, landed }, turns, now = Date.now()) {
  // After a while away, news of a message is no longer news.
  if (now - held.at > 15000) held.items.clear();
  held.at = now;
  for (const { id, text } of waiting)
    if (!held.items.has(id)) held.items.set(id, { words: text.trim(), before: new Set(turns.map((turn) => turn.id)) });
  let arrived = false;
  let lastLanded;
  for (const [id, item] of held.items) {
    if (aside.some((other) => other.id === id)) held.items.delete(id);
    if (waiting.some((other) => other.id === id) || !held.items.has(id)) continue;
    const turn = item.words && turns.find((turn) => turn.id && !item.before.has(turn.id) && turn.by === "Cami" && turn.text.trim() === item.words);
    if (turn) {
      held.items.delete(id);
      // One message can only be the arrival of one of them.
      for (const other of held.items.values()) other.before.add(turn.id);
      arrived = true;
      lastLanded = landed?.[id];
    } else if (now - (item.left ??= now) > 30000) held.items.delete(id);
  }
  return { arrived, landed: lastLanded };
}
/** Where one waiting message is, and what will happen to the waiting ones, in words. */
export const placeWords = (item, i, name) =>
  item.handed ? "With " + name + ", not read yet" : item.sending ? "Sending…" : i + 1 + ".";
export function waitingWords(waiting, note, name) {
  if (waiting.every((item) => item.handed))
    return waiting.length === 1
      ? name + " has this and reads it at the next pause. It can’t be taken back."
      : name + " has these and reads them at the next pause. They can’t be taken back.";
  if (waiting.some((item) => item.handed)) return name + " has the first of these. The rest follow in order.";
  return note ? "Waiting: " + note + "." : "The next one goes when " + name + " finishes.";
}
export function countWords(waiting, aside) {
  if (!aside)
    return !waiting ? "" : waiting + (waiting === 1 ? " message" : " messages") + " waiting";
  return aside + " not sent" + (waiting ? " · " + waiting + " waiting" : "");
}
async function askQueue(body) {
  const res = await fetch("api/agents/queue", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Chorale": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw res.status;
  return res.json();
}
const queueTrouble = (error) =>
  error === 409
    ? "That message has gone, or is on its way."
    : "Not confirmed. Check the list before trying again.";

function queueItem(item, place, actions) {
  const li = document.createElement("li");
  const words = document.createElement("p");
  words.className = "words";
  words.textContent =
    item.text +
    (item.photos
      ? (item.text ? " · " : "") + item.photos + (item.photos === 1 ? " photo" : " photos")
      : "");
  const state = document.createElement("small");
  state.textContent = place;
  if (item.why) state.className = "why";
  const buttons = document.createElement("div");
  for (const [label, act] of item.sending ? [] : actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute(
      "aria-label",
      label + ": " + words.textContent.replace(/\s+/g, " ").slice(0, 80),
    );
    button.onclick = () => act(item, button);
    buttons.append(button);
  }
  li.append(state, words, buttons);
  return li;
}

function queuePanel(el, act) {
  const summary = document.createElement("summary");
  const list = document.createElement("ul");
  el.append(summary, list);
  // The list needs the room the keyboard takes.
  summary.onclick = () => {
    if (!el.open) document.activeElement?.blur();
  };
  let painted, timer;
  return (queue, name) => {
    const { waiting, aside, note } = queue;
    const next = JSON.stringify([waiting, aside, note, name]);
    if (next === painted) return;
    const moved = !el.hidden, inside = el.contains(document.activeElement);
    painted = next;
    el.hidden = !waiting.length && !aside.length;
    if (el.hidden) el.open = false;
    summary.textContent = countWords(waiting.length, aside.length);
    summary.classList.toggle("why", aside.length > 0);
    const say = (words) => {
      const li = document.createElement("li");
      li.className = "say";
      li.textContent = words;
      return li;
    };
    const actions = [
      ["Edit", (item) => act("edit", item)],
      ["Remove", (item) => act("remove", item)],
    ];
    list.replaceChildren(
      ...(aside.length ? [say("Not sent. These won’t go by themselves.")] : []),
      ...aside.map((item) => queueItem(item, item.why, actions)),
      ...(waiting.length
        ? [say(waitingWords(waiting, note, name))]
        : []),
      ...waiting.map((item, i) =>
        queueItem(item, placeWords(item, i, name), actions),
      ),
    );
    if (inside) rest(el.hidden ? $("h1") : summary);
    if (!moved) return;
    // Another message may now be under a finger that is still tapping.
    list.inert = true;
    clearTimeout(timer);
    timer = setTimeout(() => (list.inert = false), 700);
  };
}
