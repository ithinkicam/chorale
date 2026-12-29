const words = (all) => (Array.isArray(all) ? all.filter((one) => typeof one === "string") : []);

/** Where a project's thoughts are kept, or the shelf's own when there is no project. */
const placeOf = (id) => "chorale-return-thoughts" + (id === undefined ? "" : ":" + id);

/**
 * Passing thoughts, kept in this browser. They still work for one visit if it
 * won't store them. Each tab adds its own half-written thought to `halves`, and
 * remembers which one it is, so tabs never write over each other's.
 */
export function pocket(storage, tab, id) {
  const place = placeOf(id);
  let here = { thoughts: [], halves: [] }, stored = true, mine = "";
  // Another tab may have kept something since.
  function look() {
    if (!stored) return here;
    try {
      const { thoughts, halves, draft } = JSON.parse(storage().getItem(place)) ?? {};
      here = { thoughts: words(thoughts), halves: words(halves ?? [draft]).filter(Boolean) };
    } catch (error) {
      if (!(error instanceof SyntaxError)) stored = false;
    }
    return here;
  }
  function put(next) {
    here = { ...look(), ...next };
    try {
      storage().setItem(place, JSON.stringify(here));
      stored = true;
    } catch {
      stored = false;
    }
  }
  /** Keeps what passes, and gives back the rest with where each one was. */
  function drop(stays) {
    const { thoughts } = look(), gone = [];
    const left = thoughts.filter((thought, at) => stays(thought, at, thoughts) || !gone.push({ thought, at }));
    put({ thoughts: left });
    return gone;
  }
  function claim(half) {
    mine = half;
    try {
      tab().setItem(place, half);
    } catch {}
  }
  /** Writes this tab's half-written thought in place of its last one. */
  function write(half, more) {
    const others = [...look().halves], at = others.indexOf(mine);
    if (at >= 0) others.splice(at, 1);
    put({ ...more, halves: half ? [half, ...others] : others });
    claim(half);
  }
  try {
    mine = tab().getItem(place) ?? "";
  } catch {}
  // A new tab takes up the newest one waiting.
  if (!mine) claim(look().halves[0] ?? "");
  return {
    look,
    half: () => mine,
    lasts: () => stored,
    write: (half) => write(half),
    keep: (thought) => write("", { thoughts: [thought, ...look().thoughts] }),
    remove: (thought) => drop((_one, at, all) => at !== all.indexOf(thought)),
    clear: () => drop(() => false),
    /** Adds back only what was dropped, to the list as it is now. */
    restore(gone) {
      const thoughts = [...look().thoughts];
      for (const { thought, at } of gone) thoughts.splice(at, 0, thought);
      put({ thoughts });
    },
  };
}
