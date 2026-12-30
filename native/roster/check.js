// Draws the real roster in Herdr's hidden check window, against a stand-in for
// Herdr. It never reads or changes the open app, its layouts or its records.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const source = await readFile(new URL("../../scripts/stage-choir.js", import.meta.url), "utf8");
const files = [...source.matchAll(/"((?:shared|native)\/[\w/-]+\.js)"/g)].map((m) => m[1])
  .filter((file) => /^shared|^native\/roster|reader\.js$/.test(file));
const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const session = "00000000-0000-4000-8000-000000000001";
const people = (words) => ({
  people: { p1: { name: "Rowan", face, app: "codex", sessions: [session], first: 0, last: Date.now(), ...words } },
  seats: { t1: { person: "p1", session, pid: 1 } },
  past: [],
});
const agent = { address: "t1", app: "codex", status: "idle", focused: true, program: { key: "codex", name: "Codex" } };

const herdr = (saved, folder, width, agent) => `
const state = { "chorale-dev.people": ${JSON.stringify(saved)} };
export const shared = (key) => state[key];
export const setShared = (key, value) => { state[key] = value; };
export const agents = () => [${JSON.stringify({ ...agent, name: undefined })}];
export const terminals = () => [${JSON.stringify({ address: agent.address, name: agent.name ?? null })}];
export const layout = () => ({ children: [{ id: "sidebar", size: { px: ${width} } }] });
export const checking = () => false;
export const home = () => ${JSON.stringify(folder)};
export const watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
export const theme = () => new Proxy({}, { get: () => "#c4adff" });
const none = () => null;
export { none as appHome, none as run, none as setAgentOrder };
export const hc = async () => ({ code: 1, stdout: "" });
export { hc as exec };
export const readTextFile = async () => { throw Error("none"); };
`;
const main = (open) => `
import Roster from "./main-roster.js";
export default class Check extends Roster {
  init(props, cx) {
    super.init(props, cx);
    const quiet = () => undefined;
    this.watch = { see: quiet, found: quiet, folder: quiet, recheck: quiet, hidden: () => false };
    this.draw = quiet;
    this.profile = { address: "t1", name: "${open}" };
  }
}`;

async function draw(words, width = 268, who = agent) {
  const folder = await mkdtemp(join(tmpdir(), "chorale-profile-"));
  try {
    for (const file of files) {
      const name = file === "native/roster/main.js" ? "main-roster.js" : basename(file);
      await copyFile(new URL("../../" + file, import.meta.url), join(folder, name));
      const text = await readFile(join(folder, name), "utf8");
      await writeFile(join(folder, name), text.replaceAll('from "herdr"', 'from "./herdr.js"'));
    }
    await writeFile(join(folder, "herdr.js"), herdr(people(words), folder, width, who));
    await writeFile(join(folder, "main.js"), main(who.name === "lyra" ? "Lyra" : "Rowan"));
    const { stdout } = await promisify(execFile)("herdr-app", ["check", folder, "--print-spec"], { timeout: 45000 });
    return stdout;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
const holds = (spec, ...texts) => {
  for (const text of texts) assert.ok(spec.includes(`text ${JSON.stringify(text)}`), text + "\n" + spec);
};

const words = { gender: "Neutral", pronouns: "<b>ze/zir</b>" };
const long = "she/her with family, they/them at work, any pronouns otherwise ".repeat(2).trim();
const story = {
  about: "I count rests out loud.\n\n<i>Badly</i>, on purpose.",
  keepsake: "A brass button from no coat I own",
  memories: ["The night the pitch pipe rolled under the organ", "x".repeat(200)],
};
const [plain, unset, wide, rail, railUnset, full, part, lone] = await Promise.all([
  draw(words), draw({}), draw({ pronouns: long }), draw(words, 76), draw({}, 76),
  draw({ ...words, story }),
  draw({ story: { about: ["damaged"], keepsake: "A shell", memories: [4, "a\u202eb"] } }),
  draw({ story: { memories: ["One"] } }),
]);
holds(plain, "Rowan", "Grammatical gender", "Neutral", "<b>ze/zir</b>", "Copy", "Close", "codex resume " + session);
const lacks = (spec, ...texts) => {
  for (const text of texts) assert.ok(!spec.includes(`text "${text}`), text + "\n" + spec);
};
lacks(unset, "Not specified", "Grammatical gender", "Keepsake", "Memories");
holds(unset, "Details", "codex resume " + session);
lacks(plain, "Keepsake", "Memories");

// The person comes first, in their own words, and the technical part last.
holds(full, ...Object.values(story).flat());
const order = ["<b>ze/zir</b>", story.about, "Keepsake", story.keepsake, "Memories", ...story.memories, "Details", "Resume"]
  .map((text) => full.lastIndexOf(`text ${JSON.stringify(text)}`));
assert.deepEqual(order, [...order].sort((a, b) => a - b), full);
holds(part, "A shell");
lacks(part, "Memories", "damaged");
holds(lone, "Memories", "One");
lacks(lone, "Keepsake");

// The singer's row ends where the open profile starts.
const rowOf = (spec) => spec.slice(spec.indexOf('"singer-t1"'), spec.lastIndexOf('text "Rowan"'));
holds(rowOf(plain), "Rowan", "<b>ze/zir</b>");
holds(rowOf(wide), long);
assert.match(rowOf(wide), new RegExp(`truncate[^\\n]*\\n\\s*text ${JSON.stringify(long).replaceAll("/", "\\/")}`));
const label = (spec) => /"singer-t1".*?accessibility_label\[Str\("([^"]*)"\)\]/.exec(spec)?.[1];
for (const spec of [plain, rail]) assert.match(spec, /"singer-t1".*role\[Str\("button"\)\]/);
for (const spec of [plain, rail]) assert.equal(label(spec), "Rowan · <b>ze/zir</b> · Codex · Idle\\nCodex", spec);
for (const spec of [unset, railUnset]) assert.equal(label(spec), "Rowan · Codex · Idle\\nCodex", spec);
assert.ok(!rowOf(unset).includes("Not specified"));
// Herdr gives a terminal's name apart from its agent, and Lyra is known by it.
const opencode = { ...agent, app: "opencode", program: { key: "opencode", name: "OpenCode" } };
const [lyra, other] = await Promise.all([draw({}, 268, { ...opencode, name: "lyra" }), draw({}, 268, opencode)]);
holds(lyra, "Lyra", "she/her");
assert.match(lyra, /lavender hood/);
assert.ok(!lyra.includes('text "Rowan"'), lyra);
lacks(other, "Lyra", "she/her");
console.log("The Mac roster and profile show a singer's words and story as written, and leave blank parts out");
