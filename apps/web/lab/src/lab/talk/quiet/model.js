// Pure alert-quieting rules and serialized save queue mirroring mobile/attention/notify.js.
import { asBefore, validChoices } from "../../../../../../../scripts/phone/alerts/choices.js";

export { asBefore, validChoices };

export const DEFAULT_QUIET_FROM = "22:00";
export const DEFAULT_QUIET_TO = "07:00";

export const QUIET_WARNING = "These quiet hours aren’t saved. They need two different times.";
export const QUIET_HINT = "Requests wait. If any are still open at the end, one alert says so.";
export const ALERTS_ON = "Alerts are on for this phone.";
export const ALERTS_NONE = "No alerts will come until you choose one.";
export const ALERTS_OFF = "Alerts are off for this phone.";
export const SAVE_ERROR = "Couldn’t save that. Your alerts are as they were.";
export const SAVE_ERROR_INVALID_QUIET = "Couldn’t save your last change. " + QUIET_WARNING;
export const ENABLE_ERROR = "Couldn’t turn on alerts. Try again from the Home Screen app.";
export const ENABLE_NOT_READY = "Alerts aren’t set up on the Mac yet.";
export const PERMISSION_DENIED = "Alerts are off. Allow them in iPhone Settings under Notifications, then try again.";
export const TURN_OFF_ERROR = "Couldn’t turn alerts off. Try again.";

export function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function quietHoursInvalid(quietEnabled, from, to) {
  return Boolean(quietEnabled && (!from || !to || from === to));
}

export function statusForChoices(choices) {
  return !choices || choices.needs || choices.finishes ? ALERTS_ON : ALERTS_NONE;
}

/**
 * Computes the next choices payload to send. When quiet hours are enabled but invalid,
 * keeps the last valid quiet hours so unrelated checkbox changes still save.
 */
export function buildNextChoices({ needs, finishes, quietEnabled, from, to, zone }, fallbackQuiet) {
  const invalid = quietHoursInvalid(quietEnabled, from, to);
  const candidate = {
    needs: Boolean(needs),
    finishes: Boolean(finishes),
    quiet: invalid ? fallbackQuiet : quietEnabled ? { from, to, zone } : null,
  };
  return { invalid, choices: validChoices(candidate) };
}

export function isSameChoices(a, b) {
  if (!a || !b) return a === b;
  if (a.needs !== b.needs || a.finishes !== b.finishes) return false;
  if (!a.quiet || !b.quiet) return a.quiet === b.quiet;
  return a.quiet.from === b.quiet.from && a.quiet.to === b.quiet.to && a.quiet.zone === b.quiet.zone;
}

/**
 * Serializes choice saves with a turn counter. Every confirmed server answer is reported
 * (with `stale: true` if superseded) so callers roll back to what the Mac actually kept.
 * `dispose()` only stops UI callbacks so queued saves still finish after Settings closes.
 */
export function createQuietSaver(save, onEvent) {
  let chain = Promise.resolve();
  let turn = 0;
  let latest = null;
  let mounted = true;

  const enqueue = (wanted, invalidNow) => {
    const mine = ++turn;
    latest = wanted;
    chain = chain.then(async () => {
      if (mine !== turn) return;
      try {
        const result = await save(wanted);
        const confirmed = validChoices(result);
        if (!confirmed) throw new Error("Invalid choices response");
        const stale = mine !== turn;
        if (!stale) latest = null;
        if (mounted) {
          onEvent({ type: "saved", choices: confirmed, stale, invalidNow: stale ? false : invalidNow() });
        }
      } catch {
        if (mine !== turn) return;
        latest = null;
        if (mounted) onEvent({ type: "error", invalidNow: invalidNow() });
      }
    });
    return chain;
  };

  return {
    enqueue,
    getLatest: () => latest,
    cancel() {
      turn += 1;
      latest = null;
      return chain;
    },
    revive() {
      mounted = true;
    },
    dispose() {
      mounted = false;
    },
  };
}
