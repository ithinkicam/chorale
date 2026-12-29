// These singers, their work and every word here are made up.
const at = (hour, minute) => new Date(2026, 11, 23, hour, minute).getTime();
export const evening = at(18, 30);
const look = (skin, hair, style, hood, glasses = false) => ({ skin, hair, style, hood, glasses, pose: "idle" });

export const singers = [
  {
    name: "Perrin", work: "Seed catalog", look: look(3, 2, 1, "claude"),
    state: "idle", since: at(14, 10), turn: 10,
    note: { at: at(14, 9), turn: 9,
      line: "All 212 seed packets are in the catalog, and the photos match.",
      next: "Nothing until spring. The planting list is ready to print." },
    lastReply: { at: at(14, 10), text: "Done! I also renamed two folders and re-ran the photo check, which took a while because of the beans. Let me know if you’d like anything else." },
    talk: [["You", "Can you finish the catalog while I’m out?"], ["Perrin", "Yes. I’ll check every photo against its packet as I go."]],
  },
  {
    name: "Odalys", work: "Choir library", look: look(4, 5, 3, "codex", true),
    state: "working", since: at(17, 52), turn: 16,
    note: { at: at(13, 15), turn: 14,
      line: "Shelves A to M are sorted. I stopped at the box with no labels.",
      next: "Open the unlabeled box, then N to Z." },
    lastReply: { at: at(17, 52), text: "That box was mostly duplicates. Starting on N now." },
    talk: [["You", "Sort by composer, please."], ["Odalys", "Halfway. There’s a box here with no labels at all."], ["Wren, another singer", "Those are the duplicates from the hall."]],
  },
  {
    name: "Wystan", work: "Concert program", look: look(1, 1, 0, "antigravity"),
    state: "idle", since: at(12, 40), turn: 7,
    note: { at: at(12, 39), turn: 6,
      line: "The program is laid out, apart from the last page.",
      next: "I’ll set the last page once you choose. The other pages are ready to print.",
      needs: "Should the last page have the words to the carol, or the names of everyone who helped?",
      suggests: "The names. The words are already on the hymn sheet." },
    lastReply: { at: at(12, 40), text: "Both versions fit on one side. I’ve left them next to each other in the folder." },
    talk: [["You", "Leave the last page until we’ve talked."], ["Wystan", "I will. Everything else is ready."]],
  },
  {
    name: "Bettany", work: "Tide tables", look: look(2, 3, 2, "claude"),
    state: "error", since: at(15, 40), turn: 22, stop: { at: at(15, 40), until: at(20, 0) },
    note: { at: at(15, 5), turn: 21,
      line: "Ten of the twelve months are checked against the harbor’s own table.",
      next: "November and December, then the clock change." },
    lastReply: { at: at(15, 39), text: "November looks right so far. Let me check the" },
    talk: [["You", "Check every month against the harbor’s table."], ["Bettany", "October matches. Two to go."]],
  },
  {
    name: "Corin", work: "Broken doorbell", look: look(5, 4, 1, "opencode"),
    state: "idle", since: at(11, 20), turn: 4, note: null,
    lastReply: { at: at(11, 20), text: "Okay, trying it the other way round." },
    talk: [["You", "It only rings when it rains."], ["Corin", "That’s a clue. I’ll look at the wiring notes."]],
  },
];
