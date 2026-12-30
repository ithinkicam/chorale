export function recipient(focus, list) {
  const address = focus?.shown ?? focus?.terminal;
  if (!address) return null;
  return list.find((a) => a.address === address) ?? null;
}

export function sameSession(target, current) {
  return (
    !!target &&
    !!current &&
    target.address === current.address &&
    target.tab === current.tab &&
    target.app === current.app &&
    target.program?.key === current.program?.key
  );
}

// `stop` is the usage stop that ends the transcript, if one does.
export function restriction(
  target,
  current,
  stop,
  now = Date.now(),
  anyway = false,
) {
  if (!sameSession(target, current)) return "Return to this agent";
  if (!anyway && stop && stop.until !== null && stop.until > now)
    return "Out of usage";
  // The app reports a session in core's error state as blocked.
  const stoppedOnly = stop && current.status === "blocked";
  if (current.status !== "idle" && current.status !== "done" && !stoppedOnly)
    return current.status === "blocked" ? "Check terminal" : "Wait for idle";
  return "";
}

export function processKey(info) {
  const pid = info?.foreground?.pid ?? info?.pid;
  if (
    !Number.isSafeInteger(pid) ||
    pid <= 0 ||
    !Number.isSafeInteger(info.created_ms)
  )
    return null;
  return JSON.stringify([info.created_ms, pid]);
}

export async function identify(address, hc) {
  try {
    const result = await hc(["get", address, "--json"]);
    return result.code === 0 ? processKey(JSON.parse(result.stdout)) : null;
  } catch {
    return null;
  }
}

/**
 * Whether Send means now or after this turn, and why it can't be either. A
 * queue needs a known conversation, so that nothing waits for the wrong one.
 */
export function plan(target, agent, { waiting, known, stop, now, anyway }) {
  const queued =
    !anyway &&
    known &&
    agent?.status !== "blocked" &&
    // After a usage stop nothing goes by itself, so her own message leads.
    (agent?.status === "working" || (waiting && !stop));
  return {
    queued,
    reason: restriction(
      target,
      queued ? { ...agent, status: "idle" } : agent,
      stop,
      now,
      anyway,
    ),
  };
}

/** What core says about the agent, or that it is gone. Null when it can't say. */
export async function look(target, hc) {
  const result = await hc(["get", target.address, "--json"]);
  if (result.code === 3 || result.code === 11) return { gone: "Terminal closed" };
  if (result.code !== 0) return null;
  const record = JSON.parse(result.stdout);
  if (record.state === "finished") return { gone: "Terminal closed" };
  const state = record.status?.state;
  if (state !== "working" && processKey(record) !== target.processKey)
    return { gone: "New process" };
  return { state, turn: record.turn, since: record.status_ms };
}

/** What Herdr's send reply proves about where a message landed, or undefined. */
export function landedOf(reply, status) {
  if (!reply || typeof reply !== "object") return undefined;
  const begun = reply.started === true && Number.isInteger(reply.turn);
  if (!begun && reply.started !== false) return undefined;
  // Herdr also says "started" for words that join a turn already running.
  if (status === "working" || reply.status === "working") return "joined";
  return begun ? "started" : "none";
}

// With these, core says that nothing was typed.
const refusals = ["blocked", "status_mismatch", "finished", "not_found", "cancelled"];
const read = (text) => {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
};
/** Why core typed nothing, or undefined when it can't be sure of that. */
export const refusalOf = ({ code, stderr }) =>
  code !== 0 ? refusals.find((kind) => kind === read(stderr).error?.kind) : undefined;
function outcome(result, status) {
  const { code, stdout } = result;
  if (code !== 0) return { sent: false, unsure: !refusalOf(result) };
  const reply = read(stdout);
  const landed = landedOf(reply, status);
  return {
    sent: true,
    started: reply.started === true && Number.isInteger(reply.turn),
    turn: reply.turn,
    ...(landed ? { landed } : {}),
  };
}

/** Sends once. `unsure` means the words may have arrived, so never try again. */
export async function deliver(
  target,
  current,
  text,
  hc,
  selected = () => current,
  stop = () => null,
  now = Date.now,
  anyway = false,
  fits = () => true,
) {
  const no = { sent: false, unsure: false };
  if (!text.trim() || restriction(target, current, stop(), now(), anyway))
    return no;
  let typing = false;
  try {
    // Herdr displays a seen "done" turn as idle. Core still rejects --if idle
    // for that turn, and has no --if done. Never retry a send or force a prompt.
    const info = await hc(["get", target.address, "--json"]);
    if (info.code !== 0) return no;
    const record = JSON.parse(info.stdout);
    if (target.processKey && processKey(record) !== target.processKey) return no;
    const status = record.status?.state;
    if (status !== "idle" && status !== "done")
      if (status !== "error" || !stop()) return no;
    if (!fits(record)) return no;
    if (restriction(target, selected(), stop(), now(), anyway)) return no;
    const guard = status === "idle" ? ["--if", "idle"] : [];
    typing = true;
    return outcome(await hc(["send", ...guard, "--", target.address, text]), status);
  } catch {
    return { sent: false, unsure: typing };
  }
}

/**
 * Types once into a program that is working, for its own queue to hold. Core checks that it is still working as it
 * types. `unsure` means the words may have arrived, so never try again.
 */
export async function handOver(target, text, hc) {
  const no = { sent: false, unsure: false };
  let typing = false;
  try {
    const info = await hc(["get", target.address, "--json"]);
    if (info.code !== 0) return no;
    const record = JSON.parse(info.stdout);
    if (record.status?.state !== "working" || record.status.app !== target.app || processKey(record) !== target.processKey) return no;
    typing = true;
    return outcome(await hc(["send", "--if", "working", "--", target.address, text]), "working");
  } catch {
    return { sent: false, unsure: typing };
  }
}

// Herdr exposes the Mac Command modifier as secondary on textarea submits.
export function draftAction(event) {
  return event?.secondary && !event.shift ? "send" : "newline";
}

// Herdr emits change (including a native newline) BEFORE submit on macOS.
// Retain the previous value so a selection replaced by Enter survives too.
export function wireDraft(box, send, changed) {
  let current = box.value();
  let before = current;
  box.on("change", (_event, cx) => {
    before = current;
    current = box.value();
    changed(cx);
  });
  box.on("submit", (event, cx) => {
    if (draftAction(event) !== "send") return;
    const end = box.selected_range().end;
    const start = end - 1;
    const text = box.value();
    if (
      text[start] === "\n" &&
      before.startsWith(text.slice(0, start)) &&
      before.endsWith(text.slice(end)) &&
      before.length >= text.length - 1
    ) {
      const restored = before;
      box.set_value(restored);
      box.set_selected_range({
        start,
        end: restored.length - (text.length - end),
      });
      current = restored;
    }
    send(cx);
  });
}
