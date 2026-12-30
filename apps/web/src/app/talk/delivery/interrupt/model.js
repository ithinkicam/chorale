// Pure rules and wording for stopping a verified working singer.

export function interruptFrom(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { turn } = value;
  if (!Number.isSafeInteger(turn) || turn < 0) return null;
  return { turn };
}

/**
 * @param {string | undefined} outcome
 * @param {string} name
 * @param {boolean | { held?: boolean; handed?: boolean }} [waiting]
 */
export function interruptNotice(outcome, name, waiting = false) {
  const flags =
    typeof waiting === "boolean"
      ? { held: waiting, handed: false }
      : { held: waiting?.held === true, handed: waiting?.handed === true };
  const suffix = [
    flags.held ? "Queued messages are held." : "",
    flags.handed ? `Messages already handed to ${name} will be read.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const tail = suffix ? " " + suffix : "";
  const words = {
    stopped: `Stopped ${name}.${tail}`,
    exited: `${name} exited.${tail}`,
    still_working: `Pressed Stop, but ${name} is still working. Check Terminal.${tail}`,
    unknown: `Pressed Stop, but can’t tell what happened. Check Terminal.${tail}`,
  };
  return words[outcome ?? ""] ?? words.unknown;
}

/**
 * @param {unknown} error
 * @param {boolean} [held]
 */
export function interruptErrorNotice(error, held = false) {
  const status = error?.status ?? 0;
  const kept = held || error?.held === true ? " Queued messages were held." : "";
  if (status === 409) return `Nothing was stopped. The turn or conversation changed, or another action is on its way.${kept}`;
  if (status >= 400 && status < 500) return `Not stopped (${status}).${kept}`;
  return `Stop not confirmed. Check the conversation before trying again.${kept}`;
}
