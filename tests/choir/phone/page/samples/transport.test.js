import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { makeTransport } from "../../../../../preview/samples/transport.js";

// A pretend browser. It keeps count and makes no sound.
let audio, made;
class PretendAudio {
  constructor() {
    audio = this;
    made++;
    Object.assign(this, { state: "running", currentTime: 10, destination: "speakers", sources: [], resumed: 0, allow: null });
  }
  decodeAudioData(data) {
    return data.bad ? Promise.reject(Error("Not a sound")) : Promise.resolve({ duration: data.seconds, name: data.name });
  }
  resume() {
    this.resumed++;
    return new Promise((done) => (this.allow = (state = "running") => ((this.state = state), done())));
  }
  createGain() {
    return { gain: { value: null }, connect(to) { this.to = to; }, disconnect() { this.to = null; } };
  }
  createBufferSource() {
    const source = {
      stops: 0,
      connect(to) { this.to = to; },
      disconnect() { this.to = null; },
      start(...when) { this.started = when; },
      stop() { this.stops++; },
    };
    this.sources.push(source);
    return source;
  }
}
const file = (name, seconds = 8, more = {}) => ({ arrayBuffer: async () => ({ name, seconds, ...more }) });
/** A file that is read only when told. */
function slow(name, more) {
  let read;
  const ready = new Promise((done) => (read = () => done({ name, seconds: 8, ...more })));
  return { arrayBuffer: () => ready, read };
}
async function stage(...ids) {
  const seen = { changes: 0 }, table = makeTransport(() => seen.changes++);
  for (const id of ids) await table.load(id, file(id));
  return { table, seen };
}
beforeEach(() => {
  audio = null;
  made = 0;
  globalThis.AudioContext = PretendAudio;
});

test("Nothing opens the speakers until a file is chosen, and then only once", async () => {
  const { table } = await stage();
  assert.equal(made, 0);
  assert.equal(table.position("a"), null);
  table.stop("a");
  table.stopAll();
  assert.equal(made, 0);
  assert.equal((await table.load("a", file("one", 3))).duration, 3);
  await table.load("b", file("two"));
  assert.equal(made, 1);
});

test("The chosen part plays at the chosen loudness, once or in a loop", async () => {
  const { table } = await stage("a");
  assert.equal(await table.play("a", { start: 2, end: 5, gain: 0.25 }), true);
  const [once] = audio.sources;
  assert.deepEqual([once.started, once.loop, once.to.gain.value, once.to.to], [[0, 2, 3], undefined, 0.25, "speakers"]);
  await table.play("a", { start: 2, end: 5, loop: true, gain: 0 });
  const again = audio.sources[1];
  assert.deepEqual([again.started, again.loop, again.loopStart, again.loopEnd, again.to.gain.value], [[0, 2], true, 2, 5, 0]);
  assert.equal(once.stops, 1);
});

test("Odd numbers are kept inside the file, and never louder than full", async () => {
  const { table } = await stage("a");
  await table.play("a", { start: -4, end: 99, gain: 7 });
  await table.play("a", { start: NaN, gain: -1 });
  assert.deepEqual(audio.sources.map((s) => s.started), [[0, 0, 8], [0, 0, 8]]);
  assert.equal(audio.sources[1].to.gain.value, 0);
  await table.play("a", { gain: 7 });
  assert.equal(audio.sources[2].to.gain.value, 1);
  await assert.rejects(table.play("a", { start: 5, end: 5 }), RangeError);
  assert.notEqual(table.position("a"), null, "a refused play leaves the last one going");
  await assert.rejects(table.play("empty"), /Choose a sound first/);
});

test("Two slots play together, and each stops at once by itself", async () => {
  const { table, seen } = await stage("a", "b");
  await table.play("a");
  await table.play("b", { start: 1 });
  assert.deepEqual([table.position("a"), table.position("b"), seen.changes], [0, 1, 2]);
  table.stop("a");
  assert.deepEqual([table.position("a"), table.position("b"), seen.changes], [null, 1, 3]);
  assert.deepEqual(audio.sources.map((s) => [s.stops, s.to === null]), [[1, true], [0, false]]);
  table.stop("a");
  assert.equal(seen.changes, 3, "stopping twice is no news");
  await table.play("a");
  table.stopAll();
  assert.deepEqual([table.position("a"), table.position("b"), seen.changes], [null, null, 5]);
});

test("The position follows the file, goes round in a loop, and is nothing after the end", async () => {
  const { table, seen } = await stage("a", "b");
  await table.play("a", { start: 2, end: 5 });
  await table.play("b", { start: 2, end: 5, loop: true });
  audio.currentTime += 1.5;
  assert.deepEqual([table.position("a"), table.position("b")], [3.5, 3.5]);
  audio.currentTime += 2;
  assert.deepEqual([table.position("a"), table.position("b")], [5, 2.5]);
  audio.sources[0].onended();
  assert.deepEqual([table.position("a"), seen.changes], [null, 3]);
});

test("An old sound's ending never silences the one that replaced it", async () => {
  const { table, seen } = await stage("a");
  await table.play("a");
  const late = audio.sources[0].onended;
  await table.play("a", { start: 1 });
  late();
  assert.deepEqual([table.position("a"), seen.changes], [1, 2]);
});

test("Sound is asked for during the tap itself, and starts once it is allowed", async () => {
  const { table, seen } = await stage("a", "b");
  for (const state of ["suspended", "interrupted"]) {
    audio.state = state;
    audio.resumed = 0;
    const playing = table.play("a");
    assert.equal(audio.resumed, 1, "asked before anything is awaited");
    assert.equal(table.position("a"), null);
    audio.allow();
    assert.equal(await playing, true);
    assert.equal(table.position("a"), 0);
    table.stopAll();
  }
  assert.equal(seen.changes, 4);
  audio.state = "suspended";
  const refused = table.play("a");
  audio.allow("suspended");
  await assert.rejects(refused, /not allowed yet/);
  assert.equal(table.position("a"), null);
});

test("A start still on its way is called off by a stop, a newer play or a newer file", async () => {
  const { table } = await stage("a");
  for (const interrupt of [() => table.stop("a"), () => table.stopAll(), () => table.load("a", file("new"))]) {
    audio.state = "suspended";
    const before = audio.sources.length, playing = table.play("a");
    await interrupt();
    audio.allow();
    assert.equal(await playing, false);
    assert.equal(audio.sources.length, before);
    assert.equal(table.position("a"), null);
  }
  audio.state = "suspended";
  const first = table.play("a", { start: 1 }), allow = audio.allow;
  const second = table.play("a", { start: 3 });
  allow();
  audio.allow();
  assert.deepEqual([await first, await second, table.position("a"), audio.sources.length], [false, true, 3, 1]);
});

test("When files arrive out of order, the last one chosen is kept", async () => {
  const { table } = await stage();
  const old = slow("old"), broken = slow("broken", { bad: true }), newest = slow("newest");
  const loads = [old, broken, newest].map((one) => table.load("a", one));
  newest.read();
  assert.equal((await loads[2]).name, "newest");
  old.read();
  broken.read();
  assert.deepEqual((await Promise.all(loads)).map((b) => b.name), ["newest", "newest", "newest"]);
  await table.play("a");
  assert.equal(audio.sources[0].buffer.name, "newest");
});

test("A file that can't be read leaves the last sound as it was, and a good one replaces it", async () => {
  const { table, seen } = await stage("a");
  await table.play("a");
  await assert.rejects(table.load("a", file("bad", 1, { bad: true })), /Not a sound/);
  assert.deepEqual([table.position("a"), seen.changes], [0, 1]);
  await table.load("a", file("good"));
  assert.deepEqual([table.position("a"), seen.changes, audio.sources[0].stops], [null, 2, 1]);
});

test("The function works alone, as the page embeds it", async () => {
  const table = new Function("return " + makeTransport)()();
  await table.load("a", file("one"));
  assert.equal(await table.play("a"), true);
});
