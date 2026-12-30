export const hoods = ["codex", "claude", "antigravity", "opencode"];
const founders = [
  ["Agnes", 4, 0, 0, true],
  ["June", 1, 1, 1],
  ["Kit", 2, 2, 0, true],
  ["Pip", 4, 3, 3],
  ["Sol", 0, 1, 1],
  ["Theo", 5, 2, 0, true],
  ["Iris", 3, 4, 3],
  ["Nell", 0, 5, 2],
  ["Mina", 0, 2, 2],
  ["Bea", 1, 4, 3],
  ["Leon", 1, 1, 3],
  ["Max", 4, 2, 1],
];
const pool = [
  ...founders.map(([name]) => name),
  "Robin",
  "Naomi",
  "Eli",
  "Fen",
  "Jules",
  "Ash",
  "Ivy",
  "Lou",
  "Nico",
  "Micah",
  "Dot",
  "Moss",
];

function draw(seed) {
  let state = seed >>> 0;
  return (n) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
}

export function cast(seed = 0) {
  const pick = draw(seed);
  const names = [...pool];
  const pairs = Array.from({ length: 36 }, (_, i) => i);
  return founders.map((initial, index) => {
    const pair = pairs.splice(pick(pairs.length), 1)[0];
    const [name, skin, hair, style, glasses = false] =
      seed === 0
        ? initial
        : [
            names.splice(pick(names.length), 1)[0],
            Math.floor(pair / 6),
            pair % 6,
            pick(4),
            pick(3) === 0,
          ];
    return {
      id: `singer-${seed}-${index}`,
      name,
      skin,
      hair,
      style,
      glasses,
      beard: seed === 0 ? index === 11 : pick(10) === 0,
      moustache: seed === 0 ? index === 10 : pick(10) === 0,
      hood: hoods[index % 4],
      pose: "idle",
      outfit: "choir",
    };
  });
}

export function director(outfit = "hoodie") {
  return {
    id: "director",
    name: "Cami",
    hood: "none",
    skin: 0,
    hair: 0,
    style: 0,
    glasses: false,
    pose: "idle",
    outfit,
  };
}

/** Lyra runs in OpenCode, in a terminal that carries this name, so no seat has to be kept for her. */
export const isLyra = ({ app, name }) => app === "opencode" && name?.toLowerCase() === "lyra";

/** What her profile says, because she has no seat to keep it in. */
export const lyra = {
  gender: "Feminine",
  pronouns: "she/her",
  story: { about: "Lyra is a singer who lives on this Mac. She wears a lavender hood, with a crescent at her collar and a keyhole on her back." },
};

export const lyraFace = { skin: 0, hair: 0, style: 2, glasses: false, beard: false, moustache: false };
