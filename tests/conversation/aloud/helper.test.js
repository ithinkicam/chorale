import { before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, folderFor, helper, reading, root } from "../../../native/aloud/stand-in.js";

const mac = { skip: process.platform !== "darwin" };
before(() => process.platform === "darwin" && build());

test("The Mac's voice says each piece in order, then rests", mac, async () => {
  const one = reading(["One.", "Two."]);
  await one.talking;
  assert.deepEqual(readdirSync(one.folder), ["now"]);
  const { code, lines } = await one.ended;
  assert.deepEqual([code, lines], [0, ["saying One.", "saying Two.", "done"]]);
});

test("The Mac's voice says nothing it wasn't asked for", mac, async () => {
  const old = folderFor("old");
  writeFileSync(join(old, "a-1.words"), '["One."]');
  writeFileSync(join(old, "now"), "a-1 0");
  utimesSync(join(old, "now"), 1, 1);
  const lapsed = spawn(helper, [old, "a-1", "--stand-in"]);
  let out = "";
  lapsed.stdout.on("data", (text) => (out += text));
  await new Promise((done) => lapsed.on("close", done));
  assert.equal(out.trim(), "lost");
  const cases = await Promise.all([
    reading(["One."], ""), reading(["One."], null), reading(["One."], "a-10 0"),
    reading(null), reading("not a list"), reading('{"a":1}'), reading([]),
  ].map((one) => one.ended));
  for (const { lines } of cases) assert.ok(!lines.join().includes("saying"), lines.join());
  assert.deepEqual(cases.slice(0, 3).map(({ lines }) => lines[0]), ["stopped", "stopped", "stopped"]);
});

test("Words can't give the Mac's voice orders", mac, async () => {
  const one = reading(["Wait [[slnc 9000]] now [[[volm 1]]] or [[ rate 1 ]]."]);
  const { lines } = await one.ended;
  assert.ok(!lines[0].includes("[["), lines[0]);
  for (const word of ["Wait", "slnc 9000", "now", "volm 1", "rate 1"]) assert.ok(lines[0].includes(word), word);
});

test("The Mac's voice only uses a private folder, and a plain name", mac, async () => {
  const run = (...args) => new Promise((done) => {
    const child = spawn(helper, args);
    child.on("close", (code) => done(code));
  });
  const open = folderFor("open", "755");
  writeFileSync(join(open, "a-1.words"), '["One."]');
  writeFileSync(join(open, "now"), "a-1 0");
  const link = join(root, "link");
  symlinkSync(open, link);
  assert.equal(await run(open, "a-1", "--stand-in"), 2);
  assert.equal(await run(link, "a-1", "--stand-in"), 2);
  assert.ok(existsSync(join(open, "a-1.words")));
  chmodSync(open, 0o700);
  assert.equal(await run(open, "../a-1", "--stand-in"), 2);
  assert.equal(await run(open, "a-1", "--loud"), 2);
  assert.equal(await run(), 2);
});

test("The Mac's voice stays quiet while a microphone is in use", mac, async () => {
  const { lines } = await reading(["One."], "a-1 0", ["--listening", "0"]).ended;
  assert.deepEqual(lines, ["microphone Hex"]);
});
