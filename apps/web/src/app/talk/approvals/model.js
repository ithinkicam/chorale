// Pure rules and wording for permission requests and usage stops, matching mobile/asking/requests.js and mobile/phone.js.

/** A request can replace another under a finger already on its way down. */
export const APPROVAL_SETTLE_MS = 1000;

export function requestFrom(value) {
  const { id, heading, text, cut, choices, answered } = value ?? {};
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{32}$/.test(id) ||
    typeof heading !== "string" ||
    typeof text !== "string" ||
    !Array.isArray(choices) ||
    !choices.every((label) => typeof label === "string" && label)
  ) {
    return null;
  }
  return { id, heading, text, cut: cut !== false, choices, answered: answered === true };
}

export function stopFrom(value) {
  if (!value || typeof value !== "object") return null;
  const { until } = value;
  if (until === null || (typeof until === "number" && Number.isFinite(until))) return { until };
  return null;
}

/** "Yes, and…" can switch off later requests, not just answer this one. */
export const lastingChoice = (label) =>
  !/^no\b/i.test(label) && /\b(?:and|always|don.t ask|auto|trust|session|persist|bypass)\b/i.test(label);

export function outcomeNotice(outcome, label, name) {
  const words = {
    moved: `Answered “${label}”. ${name} has moved on.`,
    next: `Answered “${label}”. ${name} has another request.`,
    waiting: `Pressed “${label}”, but ${name} is still waiting. Check Terminal.`,
    spent: `This request already has an answer, so nothing more was pressed. If ${name} is still waiting, check Terminal.`,
  };
  return words[outcome ?? ""] ?? `Pressed “${label}”, but can’t tell what happened. Check Terminal.`;
}

export function answerErrorNotice(error) {
  const status = error?.status ?? 0;
  if (status === 409) return "Nothing was pressed. The request changed, or another answer was on its way.";
  if (status >= 400 && status < 500) return `Not answered (${status}).`;
  return "Can’t confirm the answer. Check the request before answering again.";
}
