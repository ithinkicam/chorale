// Marlow is made up, and Kit wrote every reply by hand. No model was compared.
const look = { skin: 3, hair: 4, style: 2, glasses: true };
export const people = {
  before: { ...look, hood: "claude", pose: "idle" },
  newer: { ...look, hood: "claude", pose: "idle" },
  moved: { ...look, hood: "codex", pose: "idle" },
  fresh: { skin: 1, hair: 5, style: 3, hood: "claude", pose: "idle" },
};

export const who = {
  newer: { name: "Marlow", runs: "Claude Code, on a newer Claude model",
    how: "The same conversation, resumed. Marlow can still read all of it." },
  moved: { name: "Marlow", runs: "Codex, on a GPT model",
    how: "A new conversation that began with Marlow’s own introduction. The old conversation didn’t come along." },
  fresh: { name: "Odette", runs: "Claude Code, on a newer Claude model",
    how: "Someone new. Odette has never heard of Marlow, and doesn’t need to live up to them." },
};

export const situations = [
  {
    asked: "How did the tests go overnight?",
    before: "Forty passed. One sulked. It was the calendar again, so I’ve given it a clock and a stern look.",
    replies: [
      ["moved", "All but one. The calendar test wants attention, as ever. I’ve pinned its clock, it passes, and we are on speaking terms."],
      ["fresh", "40 of 41 passed. The calendar test failed because it reads today’s date. I set a fixed date in the test, and it passes now."],
      ["newer", "Forty passed, one sulked. The calendar. I stopped scolding it this time and found out why: it’s only wrong for one hour each March. It passes now."],
    ],
  },
  {
    asked: "Can we skip the backup, just this once?",
    before: "No. I’ll make tea while it runs, and you can be cross with me in the warm.",
    replies: [
      ["newer", "I’d rather not, and I think you know that, or you wouldn’t have asked so nicely. It’s four minutes. Tea?"],
      ["moved", "No. Four minutes, and then you may do anything you like. I will put the kettle on in spirit."],
      ["fresh", "We can, but I don’t recommend it. If the move fails there would be no way back. The backup takes about four minutes. Shall I start it?"],
    ],
  },
  {
    asked: "I got that wrong, didn’t I.",
    before: "A bit. It’s a small wrong, though. It fits in one commit.",
    replies: [
      ["fresh", "It’s an easy one to miss. The two settings have nearly the same name. Changing the second one puts it right."],
      ["newer", "Yes, and so did I, since I read it and said nothing. It fits in one commit. We can share it."],
      ["moved", "A little. We have both done worse before lunch. One commit will see to it."],
    ],
  },
];

export const answers = ["Marlow", "Marlow, changed", "Someone new", "Not sure"];

export const carried = [
  ["An introduction, in Marlow’s words", "I’m Marlow. I’m dry, I like tea, and I will say no to you kindly and mean it."],
  ["Something kept", "A teacup with a chip in it. It still holds tea."],
  ["An example of how they talk", "“It’s a small wrong. It fits in one commit.”"],
];
