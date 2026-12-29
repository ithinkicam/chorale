import { test } from "node:test";
import assert from "node:assert/strict";
import { sunTimes, light, candles, glassColours, choir } from "../shared/loft.js";

const ASHLAND = { latitude: 37.8, longitude: -77.5 };
const near = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) <= 10 * 60000, `${label}: ${new Date(actual).toISOString()} vs ${new Date(expected).toISOString()}`);

test("Sunrise and sunset are worked out for the loft's place to within ten minutes", () => {
  const winter = sunTimes(new Date(2026, 11, 10, 12), ASHLAND);
  near(winter.sunrise, Date.UTC(2026, 11, 10, 12, 13), "December sunrise");
  near(winter.sunset, Date.UTC(2026, 11, 10, 21, 51), "December sunset");
  const summer = sunTimes(new Date(2027, 5, 21, 12), ASHLAND);
  near(summer.sunrise, Date.UTC(2027, 5, 21, 9, 49), "June sunrise");
  near(summer.sunset, Date.UTC(2027, 5, 22, 0, 35), "June sunset");
});

test("The light is dawn, day, dusk or night by the sun", () => {
  const sun = { sunrise: Date.UTC(2026, 11, 10, 12, 13), sunset: Date.UTC(2026, 11, 10, 21, 51) };
  const at = (h, m) => light(Date.UTC(2026, 11, 10, h, m), sun).name;
  assert.equal(at(11, 0), "night");
  assert.equal(at(12, 0), "dawn");
  assert.equal(at(13, 0), "dawn");
  assert.equal(at(17, 0), "day");
  assert.equal(at(21, 0), "dusk");
  assert.equal(at(22, 10), "dusk");
  assert.equal(at(23, 0), "night");
});

test("Candles are lit from sunset to sunrise", () => {
  const sun = { sunrise: 1000, sunset: 5000 };
  const lit = (now) => candles(now, sun, { name: "Season after Pentecost", colour: "green" }).filter((c) => c.lit).length;
  assert.equal(lit(500), 4);
  assert.equal(lit(3000), 0);
  assert.equal(lit(5001), 4);
});

test("In Advent the candles are the wreath, with one more lit each week and the rose third", () => {
  const sun = { sunrise: 1000, sunset: 5000 };
  const advent = { name: "Advent", colour: "violet" };
  const wreath = (week) => candles(6000, sun, advent, week);
  assert.deepEqual(wreath(1).map((c) => c.lit), [true, false, false, false]);
  assert.deepEqual(wreath(2).map((c) => c.lit), [true, true, false, false]);
  assert.deepEqual(wreath(3).map((c) => c.lit), [true, true, true, false]);
  assert.equal(wreath(3)[2].wax, wreath(3).find((c) => c.rose).wax);
  assert.equal(wreath(1).filter((c) => c.rose).length, 1);
  assert.ok(wreath(4).every((c) => c.lit));
  assert.ok(candles(3000, sun, advent, 4).every((c) => !c.lit));
});

test("Outside Advent the candles are white and all four are lit at night", () => {
  const sun = { sunrise: 1000, sunset: 5000 };
  const set = candles(6000, sun, { name: "Christmas", colour: "white" });
  assert.equal(set.length, 4);
  assert.ok(set.every((c) => c.lit && !c.rose));
  assert.equal(new Set(set.map((c) => c.wax)).size, 1);
});

test("The glass takes its colours from the day's observance", () => {
  for (const colour of ["violet", "rose", "white", "green", "red", "black"]) {
    assert.equal(glassColours(colour).length, 4, colour);
  }
  assert.notDeepEqual(glassColours("violet"), glassColours("rose"));
  assert.deepEqual(glassColours("unknown"), glassColours("green"));
});

test("Up to four choristers stand at the rail, the most urgent first", () => {
  const list = [
    { address: "a", status: "idle", app: "codex" },
    { address: "b", status: "working", app: "claude-code" },
    { address: "c", status: "blocked", app: "antigravity" },
    { address: "d", status: "done", app: "claude-code" },
    { address: "e", status: "working", app: "claude-code" },
  ];
  assert.deepEqual(choir(list).map((a) => a.address), ["c", "d", "b", "e"]);
  assert.deepEqual(choir([]), []);
});
