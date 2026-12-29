import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { conversationEvents } from "../../shared/conversation/events.js";
import { cases, zone } from "./staged/cases.js";
import { readCase } from "./staged/compare.js";
import { stageEvents } from "./staged/files.js";

// Stages Chorale into a throwaway Herdr home with the real staging script, adds
// the event layer beside the chat, and runs both in Herdr's own checker.
const here = (file) => fileURLToPath(new URL(file, import.meta.url));
const home = mkdtempSync(join(tmpdir(), "chorale-staged-"));
const env = { ...process.env, HERDR_APP_HOME: home };
const run = (file, args) => {
  const { status, stdout, stderr, error } = spawnSync(file, args, { cwd: here("../../"), env, encoding: "utf8", timeout: 120000 });
  if (error) throw error;
  return { status, output: stdout + stderr };
};
const check = (folder) => run("herdr-app", ["check", folder]);
const passes = (folder, what) => {
  const { status, output } = check(folder);
  assert.equal(status, 0, what + "\n" + output);
  console.log("ok   " + what);
};
const fails = (folder, reason, what) => {
  const { status, output } = check(folder);
  assert.notEqual(status, 0, what + " was not noticed");
  assert.match(output, reason, what);
  console.log("ok   " + what + " is noticed");
};
const block = (id, mod) => ({ id, type: "block", content: { mod } });
const group = (id, ...children) => ({ id, type: "col", children });
const layout = {
  children: [
    group("sidebar", group("sidebar-lists", block("agents", "sheet-side"))),
    group("work", block("tabs", "tabs"), group("work-body", group("sheet", block("main", "main")))),
  ],
};
// Herdr's own notice, which staging copies from the home it stages into.
const toast = `import { View, div } from "gpui-kit";
export default class Toast extends View { render() { return div(); } }
`;
const contents = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !["jsconfig.json", "gpui-kit.d.ts", "herdr.d.ts"].includes(entry.name))
    .map((entry) => [entry.name, readFileSync(join(folder, entry.name), "base64")]);

try {
  mkdirSync(join(home, "layouts"));
  writeFileSync(join(home, "layouts/main.json"), JSON.stringify(layout));
  const early = run(process.execPath, ["scripts/stage-choir.js"]);
  assert.notEqual(early.status, 0);
  assert.match(early.output, /Herdr's toast is missing/);
  assert.deepEqual(readdirSync(home), ["layouts"]);
  console.log("ok   Without Herdr's own notice, staging stops before writing anything");
  mkdirSync(join(home, "mods/toast"), { recursive: true });
  writeFileSync(join(home, "mods/toast/main.js"), toast);
  const staged = run(process.execPath, ["scripts/stage-choir.js"]);
  assert.equal(staged.status, 0, staged.output);

  const chat = join(home, "mods/chorale-composer");
  const before = contents(chat);
  stageEvents(join(chat, "events"));
  assert.deepEqual(contents(chat), before);
  passes(chat, "The chat still loads with the event layer in its folder");

  const smoke = join(home, "mods/chorale-smoke");
  cpSync(chat, smoke, { recursive: true });
  mkdirSync(join(smoke, "smoke"));
  cpSync(here("staged/probe.js"), join(smoke, "main.js"));
  cpSync(here("staged/compare.js"), join(smoke, "smoke/compare.js"));
  cpSync(here("as-reader.js"), join(smoke, "as-reader.js"));
  const expected = cases.map((it) => JSON.stringify(readCase(it, conversationEvents, zone)));
  const give = (answers) =>
    writeFileSync(
      join(smoke, "smoke/cases.js"),
      `export const zone = ${JSON.stringify(zone)};\nexport const cases = ${JSON.stringify(cases)};\nexport const expected = ${JSON.stringify(answers)};\n`,
    );
  give(expected);
  passes(smoke, `${cases.length} conversations read as expected in Herdr, beside the chat's own reader and renderer`);

  // A check that can't fail proves nothing, so break the mod in two ways.
  give(expected.with(-1, "[]"));
  fails(smoke, /Herdr and Node read differently/, "A different answer");
  give(expected);
  const needed = join(smoke, "events/choir/notes.js");
  renameSync(needed, needed + ".gone");
  fails(smoke, /notes\.js/, "A missing file");
} finally {
  rmSync(home, { recursive: true });
}
