import { test } from "node:test";
import assert from "node:assert/strict";
import {
  faceId,
  facePath,
  faceSvg,
  complete,
} from "../../../shared/choir/faces.js";
import { portrait, defaultInks } from "../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../shared/choir/svg.js";

const face = {
  skin: 3,
  hair: 4,
  style: 2,
  glasses: true,
  beard: false,
  moustache: true,
};

test("A face id draws the same portrait it names", () => {
  const id = faceId(face, "claude", "done", "#5f8f5a");
  assert.equal(id, "342101-claude-done-5f8f5a");
  assert.equal(facePath(id), `mods/chorale-roster/.faces/${id}.svg`);
  const expected = portraitSvg(
    portrait(
      { ...face, hood: "claude", pose: "done" },
      { ...defaultInks, robe: "#5f8f5a" },
    ),
  );
  assert.equal(faceSvg(id), expected);
  assert.ok(complete(expected));
  assert.ok(!complete(expected.slice(0, -3)));
});

test("A face id with path characters or extra parts is refused", () => {
  const good = "342101-claude-done-5f8f5a";
  for (const id of [
    "../" + good,
    good + "/..",
    good + "-extra",
    "x-" + good,
    good + "\n",
    good + ".svg",
    "342101-claude-done",
    "642101-claude-done-5f8f5a",
    "342101-none-done-5f8f5a",
    "342101-claude-asleep-5f8f5a",
    "342101-claude-done-5f8f5z",
    "",
    undefined,
  ])
    assert.equal(faceSvg(id), null, String(id));
});

test("All four looks are distinct, optional and confined to the face", () => {
  const id = faceId(face, "claude", "idle", "#603995");
  const looks = ["deadpan", "delighted", "sheepish", "wink"];
  const drawings = looks.map(look => faceSvg(id + "-" + look));
  assert.ok(drawings.every(svg => svg && complete(svg)));
  assert.equal(new Set([faceSvg(id), ...drawings]).size, 5);
  assert.equal(faceSvg(id + "-unknown"), null);
  const original = portrait(face);
  for (const expression of looks)
    assert.deepEqual(portrait({ ...face, expression }).slice(30), original.slice(30));
});
