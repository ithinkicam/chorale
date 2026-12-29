// Tries new words for Lyra against the ones she has, and goes back if they were a mistake.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lyraReply } from "../run.js";
import { lyraWords, wordsFolder } from "../words.js";
import { compareRuns, formatReport, readJsonFile } from "./check.js";

const fixture = (name) => readJsonFile(fileURLToPath(new URL("fixtures/" + name, import.meta.url)), name);

/** Names the code around her model, as a change to it changes her answers too. */
async function harness() {
  const hash = createHash("sha256");
  for (const file of ["prompt.js", "run.js", "sing.py", "rehearsal/fixtures/cases.json", "rehearsal/fixtures/setups.json"])
    hash.update(await readFile(new URL("../" + file, import.meta.url)));
  return hash.digest("hex").slice(0, 12);
}

export function improving({ folder = wordsFolder(), reply = lyraReply } = {}) {
  const words = lyraWords(folder);
  // Named after the words and the code that made them, so old answers can't stand in for new ones.
  const answers = async (id) => join(folder, "answers", id + "-" + (await harness()) + ".json");
  const find = async (id) => {
    const now = await words.read();
    return now.id === id ? now : words.version(id);
  };

  /** Asks her every rehearsal question once, with nothing from the real conversation. */
  async function ask(id) {
    const said = await find(id), given = {}, setups = await fixture("setups.json");
    for (const { id: name, prompt } of await fixture("cases.json")) {
      const { list, talk } = setups[name];
      const before = talk.flatMap(([user, assistant]) => [{ role: "user", text: user }, { role: "assistant", text: assistant }]);
      given[name] = await reply([...before, { role: "user", text: prompt }], list, { words: async () => said });
    }
    const file = await answers(id);
    await mkdir(join(folder, "answers"), { recursive: true, mode: 0o700 });
    await writeFile(file, JSON.stringify(given, null, 1) + "\n", { mode: 0o600 });
    return file;
  }
  /** The version against the one she uses now. `safe` is false if anything got worse. */
  async function compare(id) {
    const { id: now } = await words.read();
    const cases = await fixture("cases.json");
    const reference = await readJsonFile(await answers(now), "her answers now");
    const candidate = await readJsonFile(await answers(id), "the new answers");
    const result = compareRuns({ cases, reference, candidate }), { regressions, worse, missing } = result.hardAssertions;
    return {
      safe: !regressions.length && !worse.length && !missing.reference.length && !missing.candidate.length,
      report: formatReport(result, { referenceLabel: "now " + now, candidateLabel: "new " + id }),
    };
  }
  async function use(id) {
    if (!(await compare(id)).safe) throw Error("Something got worse, so she keeps the words she has. Run compare to see what.");
    return words.use(id);
  }
  return { now: async () => (await words.read()).id, keep: words.keep, ask, compare, use, back: words.back };
}

const usage = `node scripts/phone/lyra/rehearsal/improve.js now | keep <folder> | ask <version> | compare <version> | use <version> | back`;
async function main([act, given, ...more]) {
  const loop = improving(), needs = ["keep", "ask", "compare", "use"].includes(act);
  if (!Object.hasOwn(loop, act ?? "") || more.length || needs !== !!given) throw Error(usage);
  const result = await loop[act](given);
  if (act !== "compare") return console.log(result);
  console.log(result.report + "\n\n" + (result.safe ? "Nothing got worse. Read the answers above before using it." : "Something got worse."));
  process.exitCode = result.safe ? 0 : 1;
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
