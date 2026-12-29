// Weakest first. A later record may sharpen an outcome but never blur it.
const outcomes = ["unknown", "running", "returned"];
const strength = (outcome) => {
  const known = outcomes.indexOf(outcome);
  return known < 0 ? outcomes.length : known;
};
const day = 86400000;

/**
 * Gives each event its identity. A record read twice adds nothing, and one that
 * reuses an ID for something different is kept and marked "conflicting".
 */
export function ledger({ harness, session }) {
  const seen = new Map();
  const calls = new Map();
  let events = [];
  let line = 0;

  function add(kind, where, facts, compared = facts) {
    const { record = null, group = null, part = 0, at = null } = where;
    const unsure = [...(where.unsure ?? [])];
    if (record === null && !where.key) unsure.push("position");
    const key = where.key ?? (record ?? "line-" + line) + "/" + part;
    const id = [harness, session, kind, key].join("/");
    const body = JSON.stringify(compared);
    const earlier = seen.get(id) ?? [];
    if (earlier.includes(body)) return false;
    if (earlier.length && !where.sharpens) unsure.push("conflicting");
    seen.set(id, [...earlier, body]);
    events.push({
      id: earlier.length ? id + "~" + (earlier.length + 1) : id,
      kind,
      at,
      source: { harness, session, from: where.from ?? "transcript", record, group },
      unsure,
      ...facts,
    });
    return true;
  }

  function call(where, { call: id, name, label }) {
    const unsure = [...(where.unsure ?? []), ...(id ? [] : ["call"])];
    const fresh = add(
      "tool-call",
      { ...where, unsure, key: id ?? undefined },
      { call: id, name, label },
    );
    if (id && !calls.has(id))
      calls.set(id, { at: where.at ?? null, outcome: null });
    return fresh;
  }

  function result(where, { call: id, outcome }) {
    const made = calls.get(id);
    const before = made?.outcome;
    if (before && (before === outcome || strength(outcome) < strength(before)))
      return false;
    const spent = made ? where.at - made.at : NaN;
    const timed = where.at && made?.at && spent >= 0 && spent < day;
    if (made) made.outcome = outcome;
    return add(
      "tool-result",
      {
        ...where,
        key: id ?? undefined,
        unsure: [...(where.unsure ?? []), ...(made ? [] : ["call"])],
        sharpens: !!before && strength(before) < strength(outcome),
      },
      { call: id, outcome, ms: timed ? spent : null },
      { outcome },
    );
  }

  return {
    add,
    call,
    result,
    knows: (id) => calls.has(id),
    nextLine: () => ++line,
    take() {
      const taken = events;
      events = [];
      return taken;
    },
  };
}
