import { createHash } from "node:crypto";

/**
 * An alert waits ten seconds after a singer rests, so two looks this new both came
 * after the rest. An open page asks about every four, and again only once the last
 * answer was drawn. So the second look says she had the finished turn in front of her.
 */
const lasts = 9500;
const nameOf = (endpoint) => createHash("sha256").update(endpoint).digest("hex");

/** Which conversation each phone has on its screen. Kept in memory only, and never logged. */
export function showings({ now = Date.now } = {}) {
  const screens = new Map();
  return {
    asked: () => now(),
    /**
     * `phone` is the name the page gives itself, made from its alert address. `at`
     * is when it asked, since she may lock the phone before a slow answer comes.
     */
    note(phone, terminal, at = now()) {
      for (const [one, seen] of screens) if (now() - seen.at > lasts) screens.delete(one);
      if (typeof phone === "string" && /^[\da-f]{64}$/.test(phone) && terminal && !(screens.get(phone)?.at > at)) {
        const last = screens.get(phone);
        screens.set(phone, { terminal, at, before: last?.terminal === terminal ? last.at : -Infinity });
      }
    },
    shows(endpoint, terminal) {
      const seen = screens.get(nameOf(endpoint));
      return seen?.terminal === terminal && now() - seen.before <= lasts;
    },
    get size() {
      return screens.size;
    },
  };
}
