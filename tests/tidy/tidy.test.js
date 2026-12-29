import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporary } from "./temporary.js";

const runner = fileURLToPath(new URL("run.js", import.meta.url));
const helper = JSON.stringify(new URL("temporary.js", import.meta.url).href);
const { NODE_TEST_CONTEXT, CHORALE_SWIFT_CACHE, ...env } = process.env;

/** A pretend temporary folder with something already in it, and one test file to run there. */
function stage(body) {
  const root = temporary("chorale-tidy"), usual = join(root, "usual"), file = join(root, "one.test.js");
  mkdirSync(join(usual, "somebody-elses"), { recursive: true });
  mkdirSync(join(usual, "chorale-swift-cache"));
  writeFileSync(join(usual, "chorale-swift-cache", "kept"), "slow to make");
  writeFileSync(file, `import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { swiftCache, temporary } from ${helper};
${body}`);
  return { usual, file, options: { env: { ...env, TMPDIR: usual }, encoding: "utf8" } };
}
const before = ["chorale-swift-cache", "somebody-elses"];
const run = ({ file, options }) => spawnSync(process.execPath, [runner, file], options);
const left = ({ usual }) => readdirSync(usual).filter((name) => name !== "node-compile-cache").sort();

test("A test run that leaves a folder behind fails, names it, and still tidies up", () => {
  const world = stage(`test("untidy", () => void mkdtempSync(join(tmpdir(), "forgotten-")));`);
  const { status, stderr } = run(world);
  assert.equal(status, 1);
  assert.match(stderr, /forgotten-/);
  assert.deepEqual(left(world), before);
});

test("A tidy test run passes, and keeps the slow Swift cache and what was there before", () => {
  const world = stage(`test("tidy", () => {
  writeFileSync(join(temporary("mine"), "words"), "hello");
  writeFileSync(join(swiftCache, "new"), "also kept");
});`);
  const { status, stdout, stderr } = run(world);
  assert.equal(status, 0, stdout + stderr);
  assert.deepEqual(left(world), before);
  assert.deepEqual(readdirSync(join(world.usual, "chorale-swift-cache")).sort(), ["kept", "new"]);
});

test("A test run that fails still fails, and tidies up", () => {
  const world = stage(`test("broken", () => { temporary("mine"); throw Error("no"); });`);
  const { status, stderr } = run(world);
  assert.equal(status, 1);
  assert.doesNotMatch(stderr, /left behind/);
  assert.deepEqual(left(world), before);
});

test("A test run stopped halfway tidies up", { timeout: 30000 }, async (t) => {
  const world = stage(`test("slow", async () => {
  writeFileSync(join(temporary("mine"), "words"), "hello");
  writeFileSync(new URL("ready", import.meta.url), "");
  await new Promise(() => setInterval(() => {}, 1000));
});`);
  const child = spawn(process.execPath, [runner, world.file], { env: world.options.env, stdio: "ignore" });
  t.after(() => child.kill("SIGINT"));
  const ended = new Promise((done) => child.on("close", done));
  // `watchFile` looks for itself. macOS can refuse `watch` when many programs use it.
  const ready = join(world.usual, "..", "ready");
  t.after(() => unwatchFile(ready));
  await new Promise((done) => watchFile(ready, { interval: 50 }, ({ nlink }) => nlink && done()));
  child.kill("SIGINT");
  assert.notEqual(await ended, 0);
  assert.deepEqual(left(world), before);
});

test("A temporary folder goes when its process ends, however it ends, and no other folder does", () => {
  for (const end of ["", "process.exit(3);", "throw Error('no');"]) {
    const usual = temporary("chorale-tidy"), other = mkdtempSync(join(usual, "mine-"));
    const { stdout } = spawnSync(process.execPath, ["--input-type=module", "-e", `import { temporary } from ${helper};
import { mkdirSync } from "node:fs";
const made = [temporary("mine"), temporary("mine")];
mkdirSync(made[0] + "/deep/er", { recursive: true });
console.log(String(made.length));
${end}`], { env: { ...env, TMPDIR: usual }, encoding: "utf8" });
    assert.equal(stdout, "2\n");
    assert.deepEqual(readdirSync(usual).filter((name) => name !== "node-compile-cache"), [other.split("/").at(-1)]);
  }
});
