const STATUS_WORDS = {
  working: "working",
  blocked: "waiting for you",
  done: "done",
  idle: "done",
};

export function header({ name, status }) {
  return { name, status: STATUS_WORDS[status] };
}

export function waitingCard({ status, rows }) {
  if (status !== "blocked") return null;
  return { title: "Waiting for you", lines: rows.filter((r) => r.trim() !== "").slice(-12) };
}

export function stepsLine(steps) {
  const named = steps.slice(0, 3).map((s) => s.description).join(", ");
  const more = steps.length > 3 ? ", …" : "";
  return `Ran ${steps.length} ${steps.length === 1 ? "step" : "steps"}: ${named}${more}`;
}
