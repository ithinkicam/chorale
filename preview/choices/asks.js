// These singers, their work and every word here are made up.
const look = (skin, hair, style, hood, glasses = false) => ({ skin, hair, style, hood, glasses, pose: "idle" });
export const singers = {
  Ilse: look(2, 4, 2, "claude"),
  Bram: look(5, 1, 0, "codex", true),
  Teodor: look(3, 0, 3, "antigravity"),
};

export const asks = [
  {
    id: "notes", by: "Ilse",
    question: "When you share a recipe, should people see your notes on it?",
    options: ["Keep notes to yourself", "Share them too"],
    suggests: "Keep notes to yourself",
    why: "Some of your notes are about people, like who can’t have walnuts.",
    carriesOn: "Search, photos and the shopping list.",
    waits: "The Share button. Nobody can share a recipe until you choose.",
  },
  {
    id: "address", by: "Bram",
    question: "Should a recipe’s web address use its name or a number?",
    options: ["Its name", "A number"],
    suggests: "Its name",
    why: "People can read it and remember it.",
    lasts: "These addresses will be printed on the cards you give away. Changing them later would break every card already out there.",
    carriesOn: "The card’s drawings and lettering.",
    waits: "Printing the cards.",
  },
  {
    id: "units", by: "Teodor",
    question: "Grams or cups first?",
    options: ["Grams", "Cups"],
    suggests: "Cups",
    why: "Most of the old recipes use them.",
    carriesOn: "Everything.",
    waits: "Only the order on the page.",
  },
];
export const back = ["units", "Teodor", { said: "In your notes for the soup page you wrote, “Always grams first, cups after.” I should have looked there before asking." }];
