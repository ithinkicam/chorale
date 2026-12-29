import { test } from "node:test";
import assert from "node:assert/strict";
import { passingTests, problems } from "../../scripts/check-behaviours.js";

const list = (behaviours) => [{ file: "x.json", list: { behaviours } }];

test("the checker reads passing test names from TAP output", () => {
  const tap = "ok 1 - first thing\nnot ok 2 - second thing\n    ok 3 - nested thing\nok 4 - skipped one # SKIP\n";
  assert.deepEqual([...passingTests(tap)], ["first thing", "nested thing", "skipped one"]);
});

test("the checker fails a built behaviour without a passing test of the same name", () => {
  const found = problems(list([{ name: "does a thing", verify: "test", status: "built" }]), new Set(["does another thing"]));
  assert.equal(found.length, 1);
  assert.match(found[0], /no passing test/);
});

test("the checker accepts planned behaviours and built ones checked on screen without tests", () => {
  const found = problems(
    list([
      { name: "not yet", verify: "test", status: "planned" },
      { name: "looks right", verify: "screen", status: "built" },
      { name: "proved", verify: "test", status: "built" },
    ]),
    new Set(["proved"]),
  );
  assert.deepEqual(found, []);
});

test("the checker fails duplicate names and unknown statuses", () => {
  const found = problems(
    list([
      { name: "same", verify: "test", status: "planned" },
      { name: "same", verify: "test", status: "done" },
    ]),
    new Set(),
  );
  assert.equal(found.length, 2);
});
