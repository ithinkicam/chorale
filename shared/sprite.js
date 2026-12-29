const CLAUDE = {
  rows: [
    "................",
    "..oooooooooooo..",
    "..oooooooooooo..",
    "..ooeooooooeoo..",
    "..ooeooooooeoo..",
    "oooooooooooooooo",
    "oowwwwwwwwwwwwoo",
    "..wwwwwwwwwwww..",
    "..rrrrrrrrrrrr..",
    "..rrrrrrrrrrrr..",
    "..rrrrrrrrrrrr..",
    "..rrrrrrrrrrrr..",
    "..o.o.....o.o...",
    "..o.o.....o.o...",
    "................",
    "................",
  ],
  colours: { o: "#d97757", e: "#000000" },
  eyes: { e: "o" },
  hand: "o",
};

const CODEX = {
  rows: [
    ".....aaaaaa.....",
    "...aaaaaaabbb...",
    "..aaaaaabbbbbb..",
    ".aaaxaabbbbbbbb.",
    ".aaaaxbbbbbbbbb.",
    ".aaaxbbbxxxxbbc.",
    "..abbbbbbbbbcc..",
    "...bbbbbbbcccc..",
    ".....bbcccc.....",
    "....wwwwwwww....",
    "...wwwwwwwwww...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "................",
  ],
  colours: { a: "#b1a7ff", b: "#7a9dff", c: "#3941ff", x: "#ffffff" },
  hand: "b",
};

const ANTIGRAVITY = {
  rows: [
    ".......yy.......",
    "......yyyy......",
    "......yyyy......",
    ".....gyyyyl.....",
    ".....ggyyll.....",
    "....wwwwwwww....",
    "....wwwwwwww....",
    "...rrrrrrrrrr...",
    "...rrrr..rrrr...",
    "..rrrr....rrrr..",
    "..ggg......lll..",
    "..ggg......lll..",
    ".gbb........bbl.",
    ".bbb........bbb.",
    "bbb..........bbb",
    "bb............bb",
  ],
  colours: { y: "#ffe432", g: "#00b95c", l: "#fc413d", b: "#3186ff" },
  hand: "y",
};

const PLAIN = {
  rows: [
    "................",
    "......hhhh......",
    ".....hhhhhh.....",
    ".....hsssssh....",
    ".....sesses.....",
    "......ssss......",
    "....wwwwwwww....",
    "...wwwwwwwwww...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "....rr....rr....",
    "................",
    "................",
  ],
  colours: { h: "#5a3d2b", s: "#f0c9a4", e: "#2b2b2b" },
  eyes: { e: "s" },
  hand: "s",
};

export const SPRITES = {
  "claude-code": CLAUDE,
  codex: CODEX,
  antigravity: ANTIGRAVITY,
};

export const SIZE = 16;

export function spriteFor(agentApp) {
  return SPRITES[agentApp] ?? PLAIN;
}

export function pixels(sprite, robe) {
  const colours = { w: "#f4f1e8", r: robe, ...sprite.colours };
  return sprite.rows.map((row) => [...row].map((ch) => colours[ch] ?? null));
}
