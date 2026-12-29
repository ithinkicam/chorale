// How fast the helper goes quiet, timed on the real clock with a silent voice.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { build, folderFor, helper, reading } from "./stand-in.js";

const long = ["x".repeat(3000)];
before(build);

test("The Mac's voice stops within a quarter of a second of being told", async () => {
  await Promise.all(["", "b-2 0"].map(async (now) => {
    const one = reading(long);
    await one.talking;
    const asked = Date.now();
    one.beat(now);
    const { lines } = await one.ended;
    assert.ok(Date.now() - asked < 250, String(Date.now() - asked));
    assert.equal(lines.at(-1), "stopped");
  }));
});

test("A voice nobody is refreshing goes quiet by itself", async () => {
  const one = reading(long);
  await one.talking;
  const kept = setInterval(() => one.beat("a-1 " + Date.now()), 500);
  await sleep(5000);
  clearInterval(kept);
  assert.equal(one.child.exitCode, null);
  const left = Date.now();
  const { lines } = await one.ended;
  assert.equal(lines.at(-1), "lost");
  assert.ok(Date.now() - left < 4500);
});

test("The Mac's voice goes quiet when the app that started it dies", async () => {
  const folder = folderFor("orphan");
  writeFileSync(join(folder, "a-1.words"), JSON.stringify(long));
  writeFileSync(join(folder, "now"), "a-1 0");
  const app = spawn(process.execPath, ["-e", `
    const child = require("node:child_process").spawn(${JSON.stringify(helper)}, [${JSON.stringify(folder)}, "a-1", "--stand-in"], { stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.once("data", () => console.log(child.pid));
    setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "ignore"] });
  const pid = Number(await new Promise((done) => app.stdout.once("data", done)));
  assert.ok(pid > 1);
  process.kill(pid, 0);
  app.kill("SIGKILL");
  await sleep(400);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("The Mac's voice gives way when a microphone comes on", async () => {
  const one = reading(long, "a-1 0", ["--listening", "500"]);
  await one.talking;
  const began = Date.now();
  assert.equal((await one.ended).lines.at(-1), "microphone Hex");
  assert.ok(Date.now() - began < 900, String(Date.now() - began));
});
