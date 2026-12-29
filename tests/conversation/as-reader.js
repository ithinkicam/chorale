/** Folds events into the items the chats' readers return, keeping what both sides have. */
export function asReader(events) {
  const items = [];
  const join = (role, add, make) => {
    const last = items.at(-1);
    if (last?.role === role) add(last);
    else items.push(make());
  };
  for (const e of events) {
    if (e.kind === "message" && e.by === "agent")
      join("agent", (last) => (last.text += "\n\n" + e.text), () => ({ role: "agent", text: e.text }));
    else if (e.kind === "message") items.push({ role: "you", text: e.text });
    else if (e.kind === "note") items.push({ role: "note", from: e.from, text: e.text });
    else if (e.kind === "tool-call")
      join("steps", (last) => last.steps.push(e.label), () => ({ role: "steps", steps: [e.label] }));
    else if (e.kind === "stop" && e.reason === "usage") {
      if (items.at(-1)?.role === "stop") items.pop();
      items.push({ role: "stop", when: e.when, until: e.until });
    }
  }
  return items;
}

export const plain = (items) =>
  items.map(({ role, text, from, steps, when, until }) =>
    role === "steps"
      ? { role, steps: steps.map((s) => s.description) }
      : role === "note"
        ? { role, from, text }
        : role === "stop"
          ? { role, when, until }
          : { role, text },
  );
