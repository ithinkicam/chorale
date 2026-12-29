import assert from "node:assert/strict";
import { test } from "node:test";
import { looks, picture } from "../../../../mobile/attention/glance.js";
import { defaultInks, portrait } from "../../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../../shared/choir/svg.js";

const people = [];
for (const hood of ["codex", "claude", "antigravity", "opencode"])
  for (const pose of ["idle", "working", "waiting", "done"])
    for (let i = 0; i < 24; i++)
      people.push({ hood, pose, skin: i % 6, hair: (i + 2) % 6, style: i % 4, glasses: i % 2 === 1, beard: i % 3 === 1, moustache: i % 5 === 1 });

test("A glance moves only the eyes, on every kind of singer", () => {
  for (const person of people) {
    const rows = portrait(person), { shut, up } = looks(rows), skin = defaultInks.skin[person.skin];
    for (const look of [shut, up])
      look.forEach((row, y) => row.forEach((color, x) => {
        if (color === rows[y][x]) return;
        const where = `${JSON.stringify(person)} at ${x}, ${y}`;
        assert.ok(y >= 19 && y <= 24 && [17, 29].some((eye) => x >= eye - 2 && x <= eye + 1), where);
        assert.ok([skin, defaultInks.edge, defaultInks.ink].includes(rows[y][x]), "covers only skin and eyes: " + where);
        assert.ok([skin, defaultInks.edge, defaultInks.ink].includes(color), where);
      }));
    for (const x of [16, 17, 28, 29]) assert.deepEqual([18, 19, 20, 21, 22].map((y) => up[y][x] === defaultInks.edge), [false, true, true, true, false]);
  }
});

test("A face whose eyes it doesn't know is left alone", () => {
  for (const expression of ["deadpan", "sheepish"]) assert.equal(looks(portrait({ expression })), null);
  assert.equal(looks(portrait({ hood: "none" })), null, "Cami's own portrait");
  assert.equal(looks(Array.from({ length: 48 }, () => Array(48).fill(null))), null);
});

test("It draws a portrait exactly as the portrait itself is drawn", () => {
  for (const person of people) assert.equal(picture(portrait(person)), portraitSvg(portrait(person)));
});
