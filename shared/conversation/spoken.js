/** Adds what an existing reader found in one record: Cami's words, a reply or a note. */
export function speak(add, where, items) {
  items.forEach((item, part) => {
    if (item.role === "note")
      add("note", { ...where, part }, { from: item.from, text: item.text });
    else if (item.role === "you" || item.role === "agent")
      add("message", { ...where, part }, { by: item.role, text: item.text });
  });
}

export const timeOf = (stamp) => Date.parse(stamp) || null;

export const list = (value) => (Array.isArray(value) ? value : []);

/** The label the chats show for a tool, from the reader that already hides its input. */
export const labelOf = (items) => items[0]?.steps?.[0]?.description ?? "Using a tool";
