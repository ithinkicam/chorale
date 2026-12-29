const gather = 2000, patience = 10000, breath = 1000;

/**
 * What to do about replies that have come and not been told. Times are in
 * milliseconds: `latest` and `first` since those replies came, and `rested`
 * since a reading ended or she left the message box.
 */
export function decide({ way, hidden, busy, rested, latest, first }) {
  if (way === "quiet" || hidden) return "drop";
  if (busy || rested < breath) return "wait";
  return latest >= gather || first >= patience ? "tell" : "wait";
}
