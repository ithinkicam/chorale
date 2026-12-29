import { asReader, plain } from "../as-reader.js";

const same = (a, b, what) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw Error("Mismatch: " + what);
};

/** Reads a case whole, then in small pieces, which must give the same events. */
export function readCase({ harness, text }, conversationEvents, zone) {
  const read = (size) => {
    const stream = conversationEvents({ harness, session: "smoke", zone });
    const events = [];
    for (let i = 0; i < text.length; i += size) events.push(...stream.push(text.slice(i, i + size)));
    return [...events, ...stream.end()];
  };
  const events = read(text.length);
  same(read(7), events, "reading in pieces");
  return events;
}

// The word the chat's messages.js puts beside a step.
const shown = (step) => step.status || (step.result === "Not run" ? "Not run" : step.result && "Returned");

/**
 * Checks a case's events against the items the chat's own reader returns. The
 * two are known to differ on failed tools and Codex interruptions, so both
 * sides are pinned: a change in either one fails.
 */
export function compare({ name, failed, interrupted, marked }, events, items) {
  const count = (kind, extra = () => true) => events.filter((e) => e.kind === kind && extra(e)).length;
  same(asReader(events), plain(items), name + ", what the chat shows");
  same(count("tool-result", (e) => e.outcome === "failed"), failed, name + ", failed tools");
  same(count("interruption"), interrupted, name + ", interruptions");
  same(items.filter((it) => it.interrupted).length, marked, name + ", replies the chat marks as cut off");
  const steps = items.flatMap((it) => it.steps ?? []);
  const calls = events.filter((e) => e.kind === "tool-call").map((e) => e.call);
  for (const e of events.filter((it) => it.outcome === "failed"))
    same(shown(steps[calls.indexOf(e.call)]), "Returned", name + ", the chat's word for a failed tool");
  same(count("gap"), 0, name + ", gaps");
  if (JSON.stringify(events).includes("PRIVATE")) throw Error("Private output in events: " + name);
  // The chat marks the reply that was cut off. The event must follow the same reply.
  for (const item of items.filter((it) => it.interrupted)) {
    const stop = events.findIndex((e) => e.kind === "interruption");
    if (!item.text.endsWith(events[stop - 1]?.text)) throw Error("Interruption out of place: " + name);
  }
}
