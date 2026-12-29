// Takes of a two-clip sampler, kept only while the page is open. Going back to
// an old take removes nothing newer.
export function makeTakes() {
  const takes = [];
  const settings = ({ id, revision, start, end, loop, gain }) => ({ id, revision, start, end, loop, gain });
  const words = (slots) => JSON.stringify(slots.map(settings));
  return {
    save(label, slots) {
      const kept = Object.freeze(slots.map((slot) => Object.freeze(settings(slot))));
      const take = Object.freeze({ id: "take-" + (takes.length + 1), label, slots: kept });
      takes.unshift(take);
      return take;
    },
    all: () => [...takes],
    get: (id) => takes.find((take) => take.id === id) ?? null,
    /** The newest take with these settings, or null. */
    like: (slots) => takes.find((take) => words(take.slots) === words(slots)) ?? null,
  };
}
