// Each program's own report of its plan limits, in one shape. Nothing else in a
// report is kept, because some of them hold an email address or account number.
const number = (value) => typeof value === "number" && Number.isFinite(value);
const named = (text) => (typeof text === "string" && /^[^\p{Cc}\p{Cf}@]{1,40}$/u.test(text.trim()) ? text.trim() : "");
const fromSeconds = (time) => (number(time) && time > 0 ? time * 1000 : null);
const lengths = { 300: "5 hours", 10080: "Week" };
function limit(at, minutes, used, resetsAt, group = "") {
  if (!number(used) || used < 0) return [];
  const span = number(minutes) && minutes > 0 ? minutes : null;
  const name = lengths[span] ?? (span === null ? "Limit" : span % 1440 ? Math.round(span / 60) + " hours" : span / 1440 + " days");
  return [{ name: [group, name].filter(Boolean).join(", "), used, resetsAt: number(resetsAt) ? resetsAt : null, minutes: span, at }];
}

const claudeWindows = { five_hour: 300, seven_day: 10080 };
/** From `rate_limits`, which Claude Code gives its status line. */
export const fromClaude = (report, at) =>
  Object.entries(claudeWindows).flatMap(([key, minutes]) =>
    limit(at, minutes, report?.[key]?.used_percentage, fromSeconds(report?.[key]?.resets_at)),
  );

/** From the app server's `account/rateLimits/read`. */
export function fromCodex(report, at) {
  const all = Object.values(report?.rateLimitsByLimitId ?? {});
  return (all.length ? all : [report?.rateLimits]).flatMap((one) =>
    [one?.primary, one?.secondary].flatMap((w) =>
      limit(at, w?.windowDurationMins, w?.usedPercent, fromSeconds(w?.resetsAt), named(one?.limitName)),
    ),
  );
}

const antigravityWindows = { "5h": 300, weekly: 10080 };
/** From `agy usage --json`, which says how much is left. */
export function fromAntigravity(report, at) {
  const groups = report?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap(({ name, buckets }) =>
    (Array.isArray(buckets) ? buckets : [])
      .flatMap((b) => {
        const left = b?.remaining_fraction;
        return number(left) && left >= 0 && left <= 1
          ? limit(at, antigravityWindows[b.window], 100 - left * 100, Date.parse(b.reset_time), groups.length > 1 ? named(name).replace(/ Models$/, "") : "")
          : [];
      })
      .sort((a, b) => a.minutes - b.minutes),
  );
}

// Reset times can differ by a moment between two reports of one window.
const moment = 600000;
function compare(old, next) {
  if (!old) return 1;
  if (old.resetsAt === null) return next.resetsAt !== null || next.used !== old.used ? 1 : 0;
  if (next.resetsAt === null) return -1;
  const later = next.resetsAt - old.resetsAt;
  return Math.sign(Math.abs(later) < moment ? next.used - old.used : later);
}

/**
 * Adds what one Claude Code session says to what is kept. An idle session goes
 * on repeating an old report, and a window only ever fills, so the most used
 * wins. A report with nothing new in it doesn't make the reading any fresher.
 */
export function merge(kept, fresh) {
  const old = new Map(kept.map((l) => [l.name, l]));
  if (!fresh.some((next) => compare(old.get(next.name), next) > 0)) return kept;
  const better = fresh.filter((next) => compare(old.get(next.name), next) >= 0);
  return [...new Map([...kept, ...better].map((l) => [l.name, l])).values()];
}
