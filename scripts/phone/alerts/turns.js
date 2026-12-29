// Follows each singer's status in Herdr's news, to tell when a turn is over and
// who is waiting for Cami. It outlives a restart of the news.

/** A stop hook or a waiting message can put a singer back to work before this. */
const settled = 10000;
/** How soon to look again while a message waits for the singer. */
const again = 2000;
/** How long a waiting message may hold the alert. One that can't go must not silence it. */
const fair = 60000;
const rests = (state) => state === "done" || state === "idle";

export function singerTurns({ finished, now = Date.now, later = setTimeout, holds = () => false }) {
  let singers = new Map();
  let heard = false;

  function follow(terminal, status, ms, was) {
    const state = status?.state;
    const at = Number.isFinite(ms) ? ms : now();
    const one = { terminal, status, at, since: was?.since ?? null, over: was?.over ?? null };
    // A request can say more about itself and still be the same one.
    one.asked = state === "blocked" && was?.status?.state === "blocked" ? was.asked : at;
    if (state === "working") {
      one.since ??= at;
      one.over = null;
    } else if (!state) one.since = one.over = null;
    else if (!rests(state)) one.over = null;
    else if (one.since !== null && !one.over) {
      const over = (one.over = {}), rested = now();
      const check = () => {
        const last = singers.get(terminal);
        if (last?.over !== over) return;
        // Its next turn is still to come, and that one's end will do for both.
        if (now() - rested < fair && holds(terminal)) return void later(check, again);
        const { since } = last;
        last.since = last.over = null;
        void finished({ terminal, app: last.status.app, since });
      };
      later(check, settled);
    }
    return one;
  }

  return {
    take(line) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (Array.isArray(message.terminals)) {
        singers = new Map(message.terminals.map((t) => [t.address, follow(t.address, t.status, t.status_ms, singers.get(t.address))]));
        heard = true;
        return;
      }
      const event = message.params;
      if (message.method !== "event" || event?.type !== "status") return;
      const { status, status_ms } = event.data ?? {};
      singers.set(event.terminal, follow(event.terminal, status, status_ms, singers.get(event.terminal)));
    },
    /** Who seems to be waiting for Cami, since when, and when Herdr last said so. Null before it has. */
    waiting: () =>
      heard ? [...singers.values()].filter(({ status }) => status?.state === "blocked" && status.app).map(({ terminal, asked, at }) => ({ terminal, at: asked, latest: at })) : null,
  };
}
