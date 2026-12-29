// The words a singer chooses: gender, pronouns and a short story of their own.
export const choices = {
  gender: ["Feminine", "Masculine", "Neutral"],
  pronouns: [
    "she/her", "he/him", "they/them", "it/its",
    "she/they", "he/they", "she/its", "it/him",
    "any pronouns", "name only",
  ],
};
export const kinds = Object.keys(choices);
export const longest = 128;

// Drawn once for a new singer, from chance alone.
const starts = [
  ["Feminine", "she/her"],
  ["Feminine", "she/they"],
  ["Feminine", "she/its"],
  ["Masculine", "he/him"],
  ["Masculine", "he/they"],
  ["Masculine", "it/him"],
  ["Neutral", "they/them"],
  ["Neutral", "it/its"],
  ["Neutral", "any pronouns"],
];

export function drawTerms(random) {
  const [gender, pronouns] = starts[Math.floor(random() * starts.length)];
  return { gender, pronouns };
}

// Joiners stay, because some languages need them. Direction overrides don't.
const unsafe = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;

const within = (text, most) =>
  [...text].length > most ? undefined : text || null;

/** The words to keep, null for not specified, or undefined when they can't be kept. */
export function wording(value, most = longest) {
  if (value === null) return null;
  if (typeof value !== "string" || unsafe.test(value)) return undefined;
  return within(value.normalize("NFC").trim().replace(/\s+/g, " "), most);
}

export const termsOf = (person) =>
  Object.fromEntries(kinds.map((kind) => [kind, wording(person?.[kind]) ?? null]));

export const limits = { about: 400, keepsake: 120, memories: 8, memory: 200 };

// Only here may a line break stay.
function passage(value) {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const lines = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => wording(line, Infinity));
  if (lines.includes(undefined)) return undefined;
  const text = lines.map((line) => line ?? "").join("\n").trim();
  return within(text.replace(/\n{3,}/g, "\n\n"), limits.about);
}

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const readStory = ({ about = null, keepsake = null, memories = null }) => ({
  about: passage(about),
  keepsake: wording(keepsake, limits.keepsake),
  memories: Array.isArray(memories)
    ? memories.map((line) => wording(line, limits.memory))
    : memories === null
      ? []
      : undefined,
});

const filled = ({ about, keepsake, memories }) => {
  const lines = (memories ?? []).filter(Boolean);
  return {
    ...(about ? { about } : {}),
    ...(keepsake ? { keepsake } : {}),
    ...(lines.length ? { memories: lines } : {}),
  };
};

/** The story to keep, without its blank parts, or undefined when any of it can't be kept. */
export function checkStory(value) {
  if (!object(value)) return undefined;
  const read = readStory(value);
  if (Object.values(read).includes(undefined) || read.memories.includes(undefined))
    return undefined;
  const story = filled(read);
  return story.memories?.length > limits.memories ? undefined : story;
}

/** The parts of a saved story that can be shown, or null when there are none. */
export function storyOf(person) {
  if (!object(person?.story)) return null;
  const story = filled(readStory(person.story));
  return Object.keys(story).length ? story : null;
}

/**
 * The story after someone changed part of it, or undefined when that can't be
 * kept. A new memory never pushes out an old one.
 */
export function retell(story, changes) {
  const next = { about: story.about, keepsake: story.keepsake };
  for (const part of ["about", "keepsake"])
    if (Object.hasOwn(changes, part)) next[part] = changes[part];
  const before = story.memories ?? [];
  let memories = before;
  if (Object.hasOwn(changes, "forget"))
    memories = memories.filter((line) => line !== changes.forget);
  if (Object.hasOwn(changes, "remember")) {
    const line = wording(changes.remember, limits.memory);
    if (!line) return undefined;
    if (!memories.includes(line)) memories = [line, ...memories];
  }
  // A list already too long can still be trimmed one at a time.
  if (memories.length > Math.max(limits.memories, before.length)) return undefined;
  const rest = checkStory(next);
  return rest && (memories.length ? { ...rest, memories } : rest);
}
