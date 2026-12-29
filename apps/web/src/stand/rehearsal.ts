import type { Bookmarks, Message, StandLink } from "./contract";

/** Bookmarks for the invented demo. They last until the page closes, and nothing is asked of a server. */
export function rehearsalLink(messages: (Message & { id?: string })[], first: Partial<Bookmarks> = {}): StandLink {
  let { bookmarks = [], elsewhere = [] } = first;
  const now = () => ({ ...first, bookmarks, elsewhere });
  return {
    read: async () => now(),
    async change(_, change) {
      if ("add" in change) {
        const { source, start, end } = change.add, id = [source, start, end].join("/");
        const before = bookmarks.find((one) => one.id === id);
        // Kept once however often it is sent, and never private again by itself.
        const one = { ...change.add, id, at: before?.at ?? Date.now(), choir: change.add.choir || !!before?.choir };
        bookmarks = [...bookmarks.filter((other) => other !== before), one];
      } else if ("remove" in change) bookmarks = bookmarks.filter(({ id }) => id !== change.remove);
      else elsewhere = elsewhere.filter(({ id }) => id !== change.takeDown);
      return now();
    },
    async message(_, id) {
      const source = bookmarks.find((one) => one.id === id)?.source;
      const found = messages.find((message) => message.id === source);
      if (!found) throw 404;
      return found;
    },
  };
}
