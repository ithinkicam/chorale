// Who is on what, worked out only from things singers said they did.
// An ask is only an ask until somebody picks it up. Nothing comes from sharing a folder or being online.

/** What happened, oldest first. `of` names the ask or start it belongs to. */
export const story = [
  { id: "rack", piece: "The umbrella rack", who: "Iris", did: "started", words: "Stop the drips", at: "9:10", source: "Iris’s note" },
  { id: "rack-ask", piece: "The umbrella rack", who: "Iris", did: "asked", to: "Sol", words: "Pour water on it", at: "10:00", source: "Message to Sol" },
  { id: "rack-took", piece: "The umbrella rack", who: "Sol", did: "picked up", of: "rack-ask", at: "10:02", source: "Sol’s reply" },
  { id: "rack-check", piece: "The umbrella rack", who: "Sol", did: "checked", of: "rack-ask", words: "One jug, no puddle", at: "10:20", source: "Sol’s check" },
  { id: "rack-done", piece: "The umbrella rack", who: "Iris", did: "shipped", of: "rack", words: "It’s in the hall", at: "10:30", source: "Iris’s note" },
  { id: "pose", piece: "The reading pose", who: "Theo", did: "started", words: "Compare two poses. The book still hides the far hand", at: "1:40", source: "Theo’s bookmark" },
  { id: "pose-ask", piece: "The reading pose", who: "Theo", did: "asked", to: "Bea", words: "Try the first pose on the phone", at: "1:45", source: "Message to Bea" },
  { id: "pose-thought", piece: "The reading pose", who: "Theo", did: "wondered", words: "Could the book hang over the edge?", at: "1:46", source: "Theo’s margin" },
  { id: "pose-took", piece: "The reading pose", who: "Bea", did: "picked up", of: "pose-ask", at: "1:50", source: "Bea’s reply" },
  { id: "tea", piece: "The tea shelf", who: "Mina", did: "started", words: "Sort the shelf", at: "2:00", source: "Mina’s note" },
  { id: "tea-ask", piece: "The tea shelf", who: "Mina", did: "asked", to: "Pip", words: "Count the cups", at: "2:05", source: "Message to Pip" },
  { id: "phone-ask", piece: "The reading pose", who: "Bea", did: "asked", to: "Max", words: "Check it fits the phone", at: "2:10", source: "Message to Max" },
  { id: "phone-took", piece: "The reading pose", who: "Max", did: "picked up", of: "phone-ask", at: "2:12", source: "Max’s reply" },
  // The page opens here. The rest happens one press at a time.
  { id: "phone-check", piece: "The reading pose", who: "Max", did: "checked", of: "phone-ask", words: "It fits at the largest text", at: "2:30", source: "Max’s check" },
  { id: "tea-took", piece: "The tea shelf", who: "Pip", did: "picked up", of: "tea-ask", at: "2:35", source: "Pip’s reply" },
  { id: "pose-live", piece: "The reading pose", who: "Bea", did: "shipped", of: "pose-ask", words: "The first pose is on the phone", at: "2:40", source: "Bea’s note" },
];
export const opens = 13;

/** What Herdr can see for itself: whether a program is running a turn. It says nothing about on what. */
export const seats = { Bea: "Working", Max: "Working", Mina: "Working", Pip: "Not working", Theo: "Not working", Iris: "Not working", Sol: "Not working", Leon: "Working" };

const closing = new Set(["checked", "shipped"]);
export const oneOf = (list) => [...new Set(list)];

/** Each start or picked-up ask, with who has it and how it ended. An ask nobody took has no holder. */
export function strands(events) {
  const found = new Map();
  for (const event of events) {
    const { id, piece, who, did, to, of, words, at } = event;
    if (did === "started") found.set(id, { id, piece, holder: who, asker: null, asked: null, words, at, end: null });
    else if (did === "asked") found.set(id, { id, piece, holder: null, asker: who, asked: to, words, at, end: null });
    const strand = found.get(of);
    // Only the singer who was asked can take it, and only its holder can end it.
    if (did === "picked up" && strand && strand.asked === who && !strand.end) Object.assign(strand, { holder: who, at });
    if (closing.has(did) && strand?.holder === who) strand.end = event;
  }
  return [...found.values()];
}
/** Every piece of work, the one that changed last first. */
export function pieces(events) {
  const all = strands(events);
  return oneOf(events.toReversed().map((e) => e.piece)).map((name) => {
    const own = all.filter((s) => s.piece === name);
    return {
      name,
      now: own.filter((s) => s.holder && !s.end),
      asked: own.filter((s) => !s.holder),
      ended: own.filter((s) => s.end),
      thoughts: events.filter((e) => e.piece === name && e.did === "wondered"),
      people: oneOf(own.map((s) => s.holder).filter(Boolean)),
      events: events.filter((e) => e.piece === name),
    };
  });
}
/** One singer's side: what they hold, who is on the same work, and what others did since they last said anything. */
export function side(events, name) {
  const all = strands(events);
  const mine = all.filter((s) => s.holder === name && !s.end);
  const last = events.findLastIndex((e) => e.who === name && e.did !== "wondered");
  return {
    name,
    status: seats[name],
    holds: mine.map((strand) => ({
      ...strand,
      others: oneOf(all.filter((s) => s.piece === strand.piece && s.holder && !s.end && s.holder !== name).map((s) => s.holder)),
    })),
    ended: all.filter((s) => s.holder === name && s.end),
    // Being asked isn't saying anything.
    spoke: events.some((e) => e.who === name),
    waiting: all.filter((s) => s.asked === name && !s.holder),
    since: events.slice(last + 1).filter((e) => e.who !== name && mine.some((s) => s.piece === e.piece)),
  };
}
export const listed = (names) => (names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1));

/** One thing that happened, as a sentence. */
export function said({ who, did, to, of, words }, events) {
  if (did === "asked") return `${who} asked ${to}: ${words}.`;
  if (did === "picked up") return `${who} picked up: ${events.find((e) => e.id === of).words}.`;
  if (did === "wondered") return `${who} wondered: ${words}`;
  if (did === "started") return `${who} started: ${words}.`;
  return `${who} ${did} “${events.find((e) => e.id === of).words}”: ${words}.`;
}
