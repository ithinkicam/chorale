import { test } from "node:test";
import assert from "node:assert/strict";
import { plain, section, shorten } from "./notes.js";

test("Note words reach the shelf as plain text with no markup, address or angle bracket", () => {
  const text = plain("**Stopped** at [the _last_ page](https://example.com/a_(b)) <b>now</b>, see https://example.com/x and run `resume <id>` in snake_case_name\u202e.");
  assert.equal(text, "Stopped at the last page now, see (link) and run resume ‹id› in snake_case_name.");
});

test("A section ends at the next heading, and code and comments are not read", () => {
  const note = "# Title\n\nIntro <!-- private aside -->line.\n\n    indented code\n\n## Left for later\n\n```\n## Not a heading\n```\n\n- One\n  carried on\n  - nested\n- Two\n\n## Next\n\n- Three\n";
  assert.deepEqual(section(note), [{ text: " Intro line." }]);
  assert.deepEqual(section(note, "left-for-later")[0].items, ["One carried on nested", "Two"]);
  assert.throws(() => section(note, "not-a-heading"), /no heading/);
  assert.throws(() => section("## Same\n## Same\n", "same"), /more than one/);
});

test("Long words are cut between words", () => {
  assert.equal(shorten("one two three", 9), "one two…");
  assert.equal(shorten("short", 9), "short");
});
