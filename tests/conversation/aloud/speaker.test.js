import { test } from "node:test";
import assert from "node:assert/strict";
import { batches, placeOf, speaker } from "../../../native/aloud/speaker.js";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

// Files as Herdr keeps them: a write names what it expects to replace. While
// `held` is a list, writes wait in it until they are let go.
function disk(start = {}) {
  const files = new Map(Object.entries(start));
  const log = [];
  const disk = {
    files, log, held: null,
    read: async (path) => files.get(path) ?? null,
    async write(path, text, expected) {
      await new Promise((done) => (disk.held ? disk.held.push(done) : setImmediate(done)));
      if (disk.refuse && path.endsWith(".words")) throw Error("full");
      if ((files.get(path) ?? null) !== expected) throw Error("stale");
      files.set(path, text);
      log.push([path, text]);
    },
    async letGo() {
      const { held } = disk;
      disk.held = null;
      for (const done of held) done();
      await settle();
    },
  };
  return disk;
}

// A stand-in helper: it takes the words, then talks until told how it ends.
function stand(files) {
  const heard = [];
  const exec = (file, args, options) => new Promise((done, fail) => {
    const [folder, id] = args;
    const words = JSON.parse(files.files.get(`${folder}/${id}.words`) ?? "null");
    files.files.delete(`${folder}/${id}.words`);
    heard.push({ file, args, options, words, now: files.files.get(folder + "/now"), end: (stdout, code = 0) => done({ code, stdout, stderr: "" }), fail });
  });
  return { heard, exec };
}
function made(start, options = {}) {
  const files = disk(start);
  const { heard, exec } = stand(files);
  let time = 0, sleepers = [];
  const cx = {
    notify() {},
    spawn: (task) => void task(cx),
    sleep: (ms) => new Promise((done) => sleepers.push({ at: time + ms, done })),
  };
  const pass = async (ms) => {
    for (const end = time + ms; time < end; ) {
      time += 100;
      const due = sleepers.filter(({ at }) => at <= time);
      sleepers = sleepers.filter(({ at }) => at > time);
      for (const { done } of due) done();
      await settle();
    }
  };
  const speech = speaker({ exec, read: files.read, write: files.write, helper: "/mod/aloud", folder: "/mod/.aloud", ...options });
  return { files, heard, cx, speech, pass, now: () => files.files.get("/mod/.aloud/now") };
}
const mark = { index: 0, text: "Hello" };

test("The Mac's helper gets the words in a file, never in its arguments", async () => {
  const { heard, cx, speech, files } = made();
  speech.start(mark, ["$(touch /tmp/x)", "; rm -rf made-up"], () => true, cx);
  assert.equal(speech.reading, mark);
  await settle();
  assert.ok(heard.length === 1);
  const [{ file, args, words, now, options }] = heard;
  assert.equal(file, "/mod/aloud");
  assert.equal(args.length, 2);
  assert.equal(args[0], "/mod/.aloud");
  assert.match(args[1], /^[\da-z-]+$/);
  assert.deepEqual(words, ["$(touch /tmp/x)", "; rm -rf made-up"]);
  assert.ok(now.startsWith(args[1] + " "), now);
  assert.ok(options.timeout >= 600000);
  heard[0].end("done\n");
  await settle();
  assert.ok(!speech.reading);
  assert.equal(speech.trouble, "");
  assert.deepEqual([...files.files.values()], [""]);
});

test("Stopping the Mac's reading is final, even with a refresh on its way", async () => {
  const { heard, cx, speech, now, files, pass } = made();
  speech.start(mark, ["One.", "Two."], () => true, cx);
  await settle();
  await pass(800);
  files.held = [];
  await pass(600);
  assert.equal(files.held.length, 1);
  const stopped = speech.stop();
  assert.equal(speech.reading, null);
  await files.letGo();
  await stopped;
  assert.equal(now(), "");
  const writes = files.log.length;
  await pass(5000);
  heard[0].end("stopped\n");
  await settle();
  assert.deepEqual([now(), files.log.length, speech.reading, speech.trouble, heard.length], ["", writes, null, "", 1]);
});

test("Stopping before the helper starts leaves it nothing to say", async () => {
  const { heard, cx, speech, now, files } = made();
  speech.start(mark, ["One."], () => true, cx);
  await speech.stop();
  await settle();
  assert.ok(!now());
  for (const { now } of heard) assert.ok(!now);
  assert.ok(![...files.files.keys()].some((path) => path.endsWith(".words")));
});

test("The Mac's reading shows it is still wanted for as long as it runs", async () => {
  const { heard, cx, speech, now, pass } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  const seen = [now()];
  for (let i = 0; i < 5; i++) {
    await pass(1500);
    seen.push(now());
  }
  assert.equal(new Set(seen).size, 6, seen.join());
  assert.ok(seen.every((text) => text.startsWith(heard[0].args[1] + " ")));
  await speech.stop();
});

test("The Mac's reading stops by itself when it no longer belongs on screen", async () => {
  const { cx, speech, now, pass } = made();
  let here = true;
  speech.start(mark, ["One."], () => here, cx);
  await settle();
  await pass(1000);
  assert.equal(speech.reading, mark);
  here = false;
  await pass(200);
  assert.deepEqual([speech.reading, now()], [null, ""]);
});

test("Starting another reply on the Mac silences the first", async () => {
  const { heard, cx, speech, now } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  assert.ok(heard.length === 1);
  const other = { index: 3, text: "Other" };
  speech.start(other, ["Two."], () => true, cx);
  await settle();
  assert.ok(heard.length === 2);
  assert.equal(speech.reading, other);
  assert.ok(now().startsWith(heard[1].args[1] + " "));
  heard[0].end("stopped\n");
  await settle();
  assert.equal(speech.reading, other);
  await speech.stop();
});

test("A long reply reaches the helper in turns, and stopping ends them all", async () => {
  const parts = Array.from({ length: 40 }, (_, i) => String(i).padEnd(200, "x"));
  const turns = batches(parts);
  assert.ok(turns.length > 1);
  assert.deepEqual(turns.flat(), parts);
  assert.ok(turns.every((turn) => turn.join("").length <= 2500));
  assert.deepEqual(batches(["y".repeat(9000)]).flat(), ["y".repeat(9000)]);
  const { heard, cx, speech } = made();
  speech.start(mark, parts, () => true, cx);
  await settle();
  assert.ok(heard.length === 1);
  heard[0].end("done\n");
  await settle();
  assert.ok(heard.length === 2);
  assert.deepEqual([heard[0].words, heard[1].words], turns.slice(0, 2));
  assert.notEqual(heard[0].args[1], heard[1].args[1]);
  await speech.stop();
  heard[1].end("done\n");
  await settle();
  assert.equal(heard.length, 2);
});

test("The Mac says why a reading ended early", async () => {
  for (const [say, words] of [
    ["microphone Hex\n", "Not reading aloud while Hex listens"],
    ["lost\n", "Reading stopped partway"],
    ["no voice\n", "Reading stopped partway"],
    ["", "Reading stopped partway"],
  ]) {
    const { heard, cx, speech } = made();
    speech.start(mark, ["One."], () => true, cx);
    await settle();
  assert.ok(heard.length === 1);
    heard[0].end(say, 1);
    await settle();
  assert.ok(!speech.reading);
    assert.equal(speech.trouble, words);
    speech.stop();
    assert.equal(speech.trouble, "");
  }
  const { heard, cx, speech } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  assert.ok(heard.length === 1);
  heard[0].fail(Error("not there"));
  await settle();
  assert.ok(!speech.reading);
  assert.equal(speech.trouble, "Reading stopped partway");
});

test("A reloaded Conversation silences whatever the last one left talking", async () => {
  const { speech, now, files } = made({ "/mod/.aloud/now": "old-1 7" });
  await speech.quiet();
  assert.equal(now(), "");
  await speech.quiet();
  assert.equal(files.log.length, 1);
  const fresh = made();
  await fresh.speech.quiet();
  assert.equal(fresh.files.log.length, 0);
});

test("If another Conversation takes over, the first gives way and leaves it be", async () => {
  const { cx, speech, files, now, pass } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  files.files.set("/mod/.aloud/now", "someone-else 0");
  await pass(1500);
  assert.equal(speech.reading, null);
  await speech.stop();
  assert.equal(now(), "someone-else 0");
});

test("The reply being read is found again after new messages arrive or old ones roll off", () => {
  const items = ["A", "Done.", "B", "Done."].map((text) => ({ role: "agent", text }));
  assert.equal(placeOf(items, { index: 1, text: "Done." }), 1);
  assert.equal(placeOf(items.slice(1), { index: 2, text: "B" }), 1);
  assert.equal(placeOf(items, { index: 9, text: "Gone" }), -1);
  // More words can join the reply while it is read.
  assert.equal(placeOf([items[0], { role: "agent", text: "B\n\nAnd more" }], { index: 1, text: "B" }), 1);
  assert.equal(placeOf([{ role: "you", text: "B" }], { index: 0, text: "B" }), -1);
  assert.equal(placeOf(items, null), -1);
});

test("A second reading that can't start still silences the first", async () => {
  const { heard, cx, speech, files, now } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  assert.equal(heard.length, 1);
  files.refuse = true;
  speech.start({ index: 2, text: "Other" }, ["Two."], () => true, cx);
  await settle();
  assert.deepEqual([speech.reading, now(), heard.length, speech.trouble], [null, "", 1, "Reading stopped partway"]);
});

test("Closing doesn't wait behind a refresh that hangs", async () => {
  const { cx, speech, now, files, pass } = made();
  speech.start(mark, ["One."], () => true, cx);
  await settle();
  await pass(800);
  files.held = [];
  await pass(600);
  const refresh = files.held;
  assert.equal(refresh.length, 1);
  files.held = null;
  speech.close();
  await settle();
  assert.equal(now(), "");
  for (const done of refresh) done();
  await settle();
  assert.equal(now(), "");
});

test("Closing leaves another Conversation's reading alone", async () => {
  const { speech, now } = made({ "/mod/.aloud/now": "someone-else 0" });
  await speech.close();
  assert.equal(now(), "someone-else 0");
});

test("Long numbers take far longer to say, so fewer go to the helper at once", () => {
  const numbers = Array.from({ length: 11 }, () => "0123456789 ".repeat(20).trim());
  const turns = batches(numbers);
  assert.deepEqual(turns.flat(), numbers);
  assert.ok(turns.every((turn) => turn.length <= 2), String(turns.map((turn) => turn.length)));
});

test("If the helper can't start, the words don't stay behind", async () => {
  const { heard, cx, speech, files } = made();
  speech.start(mark, ["Private."], () => true, cx);
  await settle();
  const path = `/mod/.aloud/${heard[0].args[1]}.words`;
  files.files.set(path, JSON.stringify(["Private."]));
  heard[0].fail(Error("not there"));
  await settle();
  assert.ok(![...files.files.values()].join().includes("Private"));
});
