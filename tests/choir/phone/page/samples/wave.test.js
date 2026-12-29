import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { drawWave } from "../../../../../preview/samples/wave.js";

const mint = "#90efcb", white = "#ffffff";
afterEach(() => delete globalThis.devicePixelRatio);

/** Plain numbers in the shape of an AudioBuffer. It counts how often it is read. */
function recording(channels, rate = 100) {
  const made = { length: channels[0].length, numberOfChannels: channels.length, duration: channels[0].length / rate, reads: 0 };
  made.getChannelData = (c) => (made.reads++, Float32Array.from(channels[c]));
  return made;
}
function board(clientWidth = 400, clientHeight = 80) {
  let bars = [], fillStyle, sized = 0, width = 300, height = 150;
  const ctx = {
    set fillStyle(value) { fillStyle = value; },
    clearRect(x, y, w, h) { if (w >= width) bars = []; },
    fillRect(x, y, w, h) { bars.push({ x, y, w, h, color: fillStyle }); },
  };
  return {
    clientWidth, clientHeight, getContext: () => ctx,
    get width() { return width; }, set width(value) { width = value; sized++; },
    get height() { return height; }, set height(value) { height = value; sized++; },
    get sized() { return sized; },
    get wave() { return bars.filter(({ color }) => color !== white); },
    get cursor() { return bars.filter(({ color }) => color === white); },
  };
}
const flat = (length, value) => Array(length).fill(value);

test("Only the chosen part is bright, and the rest is one muted color", () => {
  const canvas = board();
  drawWave(canvas, recording([flat(1000, 0.5)]), 2.5, 5, null, mint);
  const { wave } = canvas;
  assert.equal(wave.length, 100);
  assert.deepEqual(wave.map(({ color }, i) => color === mint && i).filter((i) => i !== false), Array.from({ length: 25 }, (_, i) => i + 25));
  assert.equal(new Set(wave.map(({ color }) => color)).size, 2);
});

test("A very short choice still shows, even at the end", () => {
  const canvas = board(), sound = recording([flat(1000, 0.5)]);
  for (const [start, end] of [[3, 3.001], [10, 10]]) {
    drawWave(canvas, sound, start, end, null, mint);
    assert.equal(canvas.wave.filter(({ color }) => color === mint).length, 1);
  }
});

test("Loud and quiet parts have their own heights, from every channel, and stay on the canvas", () => {
  const canvas = board(), left = [...flat(500, 0.25), ...flat(500, 0)], right = [...flat(500, 0), ...flat(500, -1)];
  drawWave(canvas, recording([left, right]), 0, 10, null, mint);
  const { wave } = canvas;
  assert.ok(wave[75].h > wave[25].h * 3);
  assert.ok(wave.every(({ x, y, w, h }) => x >= 0 && x + w <= canvas.width && y >= 0 && y + h <= canvas.height));
});

test("One loud sample in a long recording is never skipped", () => {
  const samples = flat(1_000_000, 0.01);
  samples[777_777] = 1;
  const canvas = board();
  drawWave(canvas, recording([samples]), 0, 1, null, mint);
  const tallest = Math.max(...canvas.wave.map(({ h }) => h));
  assert.deepEqual(canvas.wave.map(({ h }, i) => h === tallest && i).filter((i) => i !== false), [77]);
});

test("A quiet recording is drawn larger, while silence stays a thin line", () => {
  const quiet = board(), silent = board();
  drawWave(quiet, recording([flat(1000, 0.1)]), 0, 1, null, mint);
  drawWave(silent, recording([flat(1000, 0)]), 0, 1, null, mint);
  assert.ok(quiet.wave[0].h > 60);
  assert.ok(silent.wave.every(({ h }) => h > 0 && h <= 4));
});

test("The white cursor shows where it is playing, and only while it plays", () => {
  const canvas = board(), sound = recording([flat(1000, 0.5)]);
  const middle = () => canvas.cursor.map(({ x, w }) => Math.round(x + w / 2));
  drawWave(canvas, sound, 0, 10, 5, mint);
  assert.ok(Math.abs(middle()[0] - 200) <= 1);
  assert.equal(canvas.cursor[0].h, 80);
  for (const position of [0, 10, 11]) {
    drawWave(canvas, sound, 0, 10, position, mint);
    const [{ x, w }] = canvas.cursor;
    assert.ok(x >= 0 && x + w <= 400);
  }
  drawWave(canvas, sound, 0, 10, null, mint);
  assert.deepEqual(canvas.cursor, []);
});

test("A sharp screen gets more pixels, and the page keeps the size", () => {
  globalThis.devicePixelRatio = 3;
  const canvas = board(400, 80);
  drawWave(canvas, recording([flat(1000, 0.5)]), 0, 1, null, mint);
  assert.deepEqual([canvas.width, canvas.height, canvas.wave.length], [1200, 240, 100]);
});

test("While it plays, the recording is read once and the canvas keeps its size", () => {
  const canvas = board(), sound = recording([flat(1000, 0.5), flat(1000, 0.2)]);
  for (let i = 0; i < 50; i++) drawWave(canvas, sound, 0, 5, i / 10, mint);
  assert.deepEqual([sound.reads, canvas.sized], [2, 2]);
  canvas.clientWidth = 200;
  drawWave(canvas, sound, 0, 5, 1, mint);
  assert.deepEqual([sound.reads, canvas.wave.length], [2, 50]);
});

test("Nothing to draw, or nowhere to draw it, is left clear", () => {
  const canvas = board(), hidden = board(0, 0);
  drawWave(canvas, recording([flat(1000, 0.5)]), 0, 1, 1, mint);
  drawWave(canvas, null, 0, 0, null, mint);
  drawWave(hidden, recording([flat(1000, 0.5)]), 0, 1, 1, mint);
  assert.deepEqual([canvas.wave, canvas.cursor, hidden.wave], [[], [], []]);
});
