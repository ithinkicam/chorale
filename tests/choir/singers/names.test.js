import { test } from "node:test";
import assert from "node:assert/strict";
import { names } from "../../../shared/choir/names.js";

test("The name pool holds hundreds of single-word names, none reserved", () => {
  assert.ok(names.length >= 500);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.every((name) => /^[A-Z][a-z]+$/.test(name)));
  const reserved =
    "Cami Cameron Cam Amy June Claude Sol Astra Luna Haiku Sonnet Opus Fable Gemini Codex Siri Alexa Helium".split(
      " ",
    );
  assert.deepEqual(
    names.filter((name) => reserved.includes(name)),
    [],
  );
});
