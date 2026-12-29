import { test } from "node:test";
import assert from "node:assert/strict";
import { easter, adventSunday, observance, robeColour, COLOURS } from "../shared/liturgical.js";

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const colour = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return observance(y, m, d).colour;
};
const name = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return observance(y, m, d).name;
};

test("Easter matches published dates for 2025 to 2030", () => {
  const known = { 2025: "2025-04-20", 2026: "2026-04-05", 2027: "2027-03-28", 2028: "2028-04-16", 2029: "2029-04-01", 2030: "2030-04-21" };
  for (const [year, date] of Object.entries(known)) assert.equal(iso(easter(Number(year))), date);
});

test("Advent starts on the fourth Sunday before Christmas", () => {
  assert.equal(iso(adventSunday(2025)), "2025-11-30");
  assert.equal(iso(adventSunday(2026)), "2026-11-29");
  assert.equal(iso(adventSunday(2022)), "2022-11-27");
  assert.equal(iso(adventSunday(2023)), "2023-12-03");
});

test("Advent is violet, with rose on Gaudete Sunday only", () => {
  assert.equal(colour("2026-11-28"), "green");
  assert.equal(colour("2026-11-29"), "violet");
  assert.equal(colour("2026-12-10"), "violet");
  assert.equal(name("2026-12-13"), "Gaudete Sunday");
  assert.equal(colour("2026-12-13"), "rose");
  assert.equal(colour("2026-12-14"), "violet");
  assert.equal(colour("2026-12-23"), "violet");
  assert.equal(name("2025-12-14"), "Gaudete Sunday");
});

test("Christmas runs from Christmas Eve to 5 January, then the Epiphany", () => {
  assert.equal(colour("2026-12-24"), "white");
  assert.equal(colour("2026-12-31"), "white");
  assert.equal(colour("2027-01-05"), "white");
  assert.equal(name("2027-01-06"), "The Epiphany");
  assert.equal(name("2027-01-10"), "The Baptism of Our Lord");
  assert.equal(colour("2027-01-11"), "green");
});

test("Season after the Epiphany, its feasts, and the Last Sunday", () => {
  assert.equal(name("2026-02-02"), "The Presentation");
  assert.equal(colour("2026-02-03"), "green");
  assert.equal(name("2026-02-15"), "The Last Sunday after the Epiphany");
  assert.equal(colour("2026-02-15"), "white");
});

test("Lent is violet, with rose on Laetare Sunday", () => {
  assert.equal(name("2026-02-18"), "Ash Wednesday");
  assert.equal(colour("2026-02-18"), "violet");
  assert.equal(colour("2026-03-14"), "violet");
  assert.equal(name("2026-03-15"), "Laetare Sunday");
  assert.equal(colour("2026-03-15"), "rose");
  assert.equal(colour("2026-03-28"), "violet");
});

test("Holy Week, the Triduum and Easter", () => {
  assert.equal(colour("2026-03-29"), "red");
  assert.equal(colour("2026-04-02"), "red");
  assert.equal(colour("2026-04-03"), "black");
  assert.equal(colour("2026-04-04"), "black");
  assert.equal(colour("2026-04-05"), "white");
  assert.equal(colour("2026-05-23"), "white");
});

test("Pentecost, Trinity and the season after Pentecost", () => {
  assert.equal(name("2026-05-24"), "The Day of Pentecost");
  assert.equal(colour("2026-05-24"), "red");
  assert.equal(colour("2026-05-25"), "green");
  assert.equal(name("2026-05-31"), "Trinity Sunday");
  assert.equal(colour("2026-06-01"), "green");
  assert.equal(name("2026-08-06"), "The Transfiguration");
  assert.equal(name("2026-11-01"), "All Saints' Day");
  assert.equal(colour("2026-11-02"), "green");
});

test("the robe colour comes from the local date", () => {
  assert.equal(robeColour(new Date(2026, 11, 13, 23, 30)), COLOURS.rose);
  assert.equal(robeColour(new Date(2026, 11, 14, 0, 30)), COLOURS.violet);
});
