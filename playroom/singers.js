// These really sing here, so each has the face and hat of its live portrait.
// The previews take their hats from this list. The live portraits don't.
export const here = [
  { name: "Agnes", skin: 4, hair: 0, style: 0, glasses: true, hood: "claude" },
  { name: "June", skin: 1, hair: 1, style: 1, hood: "codex" },
  { name: "Kit", skin: 2, hair: 2, style: 0, glasses: true, hood: "claude" },
  { name: "Timber", skin: 4, hair: 1, style: 1, moustache: true, hood: "claude" },
  { name: "Gable", skin: 1, hair: 0, style: 1, hood: "claude" },
  { name: "Fagan", skin: 4, hair: 5, style: 0, hood: "claude" },
  { name: "Heather", skin: 2, hair: 3, style: 2, glasses: true, moustache: true, hood: "antigravity" },
];

/** Somebody who sings here wears the hat of their own program. Anybody else keeps theirs. */
export function inOwnHat(person) {
  const real = here.find(({ name }) => name === person.name);
  return real ? { ...person, hood: real.hood } : person;
}
