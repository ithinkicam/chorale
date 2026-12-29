import * as fs from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { revise, validPerson } from "../people.js";
import { ahead, requestsIn } from "../requests.js";
import { checkStory, choices, kinds, limits, longest, storyOf, termsOf, wording } from "../terms.js";
import { caller, peopleIn } from "./caller.js";
import { newId, roomFolder } from "./store.js";

const usage = `Usage:
  chorale me
  chorale me [--gender "words"] [--pronouns "words"]
  chorale me [--about "words"] [--keepsake "words"]
  chorale me [--remember "words"] [--forget "words"]

Shows or changes your own profile. Common genders: ${choices.gender.join(", ")}.
Common pronouns: ${choices.pronouns.join(", ")}.
Your own words are fine, on one line. Use "" for not specified.

The rest is yours to use or leave empty, and Cami can read it.
  --about      up to ${limits.about} characters, line breaks allowed. "" clears it.
  --keepsake   a caption for one small thing, up to ${limits.keepsake}. "" clears it.
  --remember   adds one memory, up to ${limits.memory}. You can keep ${limits.memories}.
  --forget     removes one memory. Its first few words are enough.
`;
const labels = { gender: "Grammatical gender", pronouns: "Pronouns" };

const describe = (person) => {
  const { about, keepsake, memories } = storyOf(person) ?? {};
  return (
    [
      person.name,
      ...kinds.map((kind) => `${labels[kind]}: ${termsOf(person)[kind] ?? "Not specified"}`),
      ...(about ? ["About: " + about] : []),
      ...(keepsake ? ["Keepsake: " + keepsake] : []),
      ...(memories ? ["Memories, newest first:", ...memories.map((line) => "- " + line)] : []),
    ].join("\n") + "\n"
  );
};

/** What to change, or why it can't be. */
function changesFrom(values, person) {
  const changes = { ...values };
  for (const kind of kinds) {
    if (!Object.hasOwn(values, kind)) continue;
    changes[kind] = wording(values[kind]);
    if (changes[kind] === undefined)
      return { problem: `use plain words on one line, up to ${longest} characters.` };
  }
  for (const part of ["about", "keepsake"])
    if (Object.hasOwn(values, part) && !checkStory({ [part]: values[part] }))
      return { problem: `--${part} takes plain words${part === "keepsake" ? " on one line" : ""}, up to ${limits[part]} characters.` };
  if (Object.hasOwn(values, "remember") && !wording(values.remember, limits.memory))
    return { problem: `--remember takes plain words on one line, up to ${limits.memory} characters.` };
  if (Object.hasOwn(values, "forget")) {
    const start = wording(values.forget, limits.memory);
    const lines = storyOf(person)?.memories ?? [];
    const found = lines.includes(start) ? [start] : lines.filter((line) => start && line.startsWith(start));
    if (found.length !== 1)
      return { problem: found.length ? "more than one memory starts that way. Use more of its words." : "no memory starts that way." };
    changes.forget = found[0];
  }
  return { changes };
}

async function self(env) {
  const { session } = caller(env);
  const people = session ? await peopleIn(env) : [];
  const person = people.find(
    (p) => validPerson(p) && Array.isArray(p.sessions) && p.sessions.includes(session),
  );
  return { session, person };
}

async function leave(env, request, now) {
  const folder = requestsIn(roomFolder(env));
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, newId(now()) + ".json");
  await fs.writeFile(path + ".tmp", JSON.stringify(request), { mode: 0o600, flag: "wx" });
  await fs.rename(path + ".tmp", path);
  return path;
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export async function me(args, { env, now, out, err, wait = pause }) {
  const fail = (message) => (err(message), 1);
  let values;
  try {
    const names = [...kinds, "about", "keepsake", "remember", "forget"];
    const options = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
    ({ values } = parseArgs({ args, options }));
  } catch {
    return fail(usage);
  }
  const { session, person } = await self(env);
  if (!person)
    return fail(
      "Chorale doesn’t know which singer this is. Run it from the singer’s own conversation, once the sidebar shows their name.\n",
    );
  if (!Object.keys(values).length) return (out(describe(person)), 0);
  const expected = await ahead(requestsIn(roomFolder(env)), fs, person);
  const { changes, problem } = changesFrom(values, expected);
  if (problem) return fail("Not changed: " + problem + "\n");
  const next = revise(expected, changes);
  if (!next)
    return fail(
      `Not changed: you already keep ${limits.memories} memories. --forget one in the same command to make room.\n`,
    );
  if (next === person) return (out(describe(person)), 0);
  let request;
  try {
    request = await leave(env, { session, changes }, now);
  } catch {
    return fail(
      "Not changed: couldn’t write to Chorale’s folder, most likely because this sandbox doesn’t allow it.\n",
    );
  }
  const saved = async () => {
    await wait(250);
    const { person: latest } = await self(env);
    if (!latest || revise(latest, changes) !== latest) return false;
    out("Saved.\n" + describe(latest));
    return true;
  };
  for (let i = 0; i < 20; i++) if (await saved()) return 0;
  if (!(await fs.access(request).then(() => true, () => false))) {
    // It may have been saved since the last look.
    if (await saved()) return 0;
    return fail(
      "Not saved: the sidebar read this but your profile doesn’t show it. Another change may have come first, or the sidebar may be an older version. Run chorale me to see what is there.\n",
    );
  }
  out("Left for the sidebar, which saves it when Chorale is open. No need to repeat it.\n");
  return 0;
}
