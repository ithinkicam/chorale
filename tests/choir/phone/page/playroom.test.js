import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { cast } from "../../../../shared/choir/cast.js";
import { inOwnHat } from "../../../../playroom/singers.js";
import { groups, leftOut, pagesIn, unlisted } from "../../../../playroom/list.js";

const previews = new URL("../../../../preview/", import.meta.url);
const items = groups.flatMap((group) => group.items);

test("Every page made in the previews folder is in the Playroom or left out on purpose", async () => {
  assert.deepEqual(unlisted(await pagesIn(previews)), []);
  for (const why of Object.values(leftOut)) assert.ok(why.length > 10, "says why it is left out");
});

test("A new page that nobody listed is noticed, however deep it is and whatever makes it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "chorale-test-"));
  try {
    for (const file of ["second.html", "kites/page.html", "kites/app.js", "kites/string/page.html", "kites/tail/build.js", "borrowed/build.js", "borrowed/app.js", "drums/make.mjs", "notes/README.md"]) {
      await mkdir(dirname(join(folder, file)), { recursive: true });
      await writeFile(join(folder, file), "");
    }
    assert.deepEqual(unlisted(await pagesIn(pathToFileURL(folder + "/"))), [
      "borrowed/build.js",
      "drums/make.mjs",
      "kites/page.html",
      "kites/string/page.html",
      "kites/tail/build.js",
      "second.html",
    ]);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("Each thing in the Playroom has a name of its own, a page that exists, and its words", async () => {
  const pages = await pagesIn(previews);
  assert.equal(new Set(items.map((item) => item.name)).size, items.length);
  for (const { name, title, about, from, asks } of items) {
    assert.match(name, /^[a-z][a-z-]*$/);
    assert.ok(pages.includes(from), from);
    assert.ok(title && about);
    assert.equal(asks, undefined, name);
  }
});

test("Real singers wear their own programs' hats on their cards, and nobody else's hat changes", () => {
  const hats = { Agnes: "claude", June: "codex", Kit: "claude" };
  for (const person of cast()) assert.equal(inOwnHat(person).hood, hats[person.name] ?? person.hood, person.name);
  assert.equal(inOwnHat({ name: "June", hood: "claude" }).hood, "codex");
  for (const { name, face } of items) assert.equal(face.hood ?? hats[face.name], hats[face.name] ?? face.hood, name);
});

test("The newest in each group comes first", () => {
  for (const { title, items } of groups)
    assert.deepEqual(items.map((item) => item.added), items.map((item) => item.added).sort().reverse(), title);
});
