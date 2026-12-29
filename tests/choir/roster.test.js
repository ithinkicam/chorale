import { test } from "node:test";
import assert from "node:assert/strict";
import { roster } from "../../shared/choir/roster.js";
import { seat } from "../../shared/choir/people.js";
import { cast } from "../../shared/choir/cast.js";

const agent = (address, app = "codex") => ({ address, app });

test("The roster handles an empty room and more than twelve agents", () => {
  assert.deepEqual(roster([]), { rows: [] });
  assert.equal(seat([], undefined), undefined);
  const list = Array.from({ length: 26 }, (_, i) => agent(String(i)));
  list[0].address = "__proto__";
  const state = seat(list, undefined, {
    found: () => ({ session: null, pid: 1 }),
    random: () => 0,
    now: 0,
  });
  const { rows } = roster(list, state);
  assert.equal(new Set(rows.map((r) => r.name)).size, 26);
  assert.equal(new Set(rows.map((r) => JSON.stringify(r.face))).size, 26);
  assert.equal(roster(list.slice(0, 1), state).rows[0].name, rows[0].name);
  assert.ok(rows.every((r) => r.face && r.status === "Unknown"));
});

test("Numbered tabs use the space or harness as a readable title", () => {
  const entries = [
    { address: "a", tab_name: "1", space_name: "Research" },
    {
      address: "b",
      tab_name: "1",
      space_name: "~",
      program: { name: "Codex" },
    },
  ];
  assert.deepEqual(
    roster(entries).rows.map((r) => r.title),
    ["Research", "Codex"],
  );
});

test("An unseated agent shows its program name and no face", () => {
  const agents = [
    { address: "a", app: "codex", program: { name: "Codex" } },
    { address: "__proto__", app: "claude-code" },
    { address: "c" },
  ];
  const junk = [
    undefined,
    null,
    "x",
    { seats: null },
    { seats: { a: { name: "Wren", face: { skin: 9 } } } },
    { seats: { a: { name: "Cami", face: cast()[0] } } },
    { people: {}, seats: { a: { person: "p1" } } },
  ];
  for (const saved of junk)
    assert.deepEqual(
      roster(agents, saved).rows.map((r) => [r.name, r.face]),
      [
        ["Codex", null],
        ["claude-code", null],
        ["Agent", null],
      ],
    );
});
