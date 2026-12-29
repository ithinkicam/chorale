import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prompted } from "../../../../scripts/phone/lyra/prompt.js";
import { lyraWords } from "../../../../scripts/phone/lyra/words.js";
import { temporary } from "../../../tidy/temporary.js";

async function place(name, context, play = "Play along.") {
  const folder = join(temporary(name), "place");
  await mkdir(folder, { mode: 0o700 });
  await writeFile(join(folder, "context.txt"), context);
  await writeFile(join(folder, "play-context.txt"), play);
  return folder;
}

test("A new version is used only when chosen, and going back brings the old words exactly", async () => {
  const home = await place("words", "First."), words = lyraWords(home);
  const first = await words.read();
  const second = await words.keep(await place("draft", "Second."));
  assert.equal((await words.read()).context, "First.", "keeping isn't using");
  assert.deepEqual(await words.use(second), { current: second, previous: first.id });
  assert.equal((await words.read()).context, "Second.");
  await words.back();
  assert.deepEqual(await words.read(), first);
  await words.back();
  assert.equal((await words.read()).id, second);
  assert.equal((await stat(join(home, "versions", second, "context.txt"))).mode & 0o777, 0o600);
  assert.equal((await stat(join(home, "version.json"))).mode & 0o777, 0o600);
});

test("The words she started with survive an edit to the first files", async () => {
  const home = await place("words", "First."), words = lyraWords(home), { id } = await words.read();
  await words.use(await words.keep(await place("draft", "Second.")));
  await writeFile(join(home, "context.txt"), "Changed by hand.");
  await words.back();
  assert.deepEqual([(await words.read()).id, (await words.read()).context], [id, "First."]);
});

test("Without the words for playing she can still talk, but can't play or change versions", async () => {
  const home = await place("words", "First."), words = lyraWords(home);
  const next = await words.keep(await place("draft", "Second."));
  await unlink(join(home, "play-context.txt"));
  const say = (text) => prompted([{ role: "user", text }], [], words.read);
  assert.match((await say("Hello")).system, /^First\./);
  await assert.rejects(say("/play an owl"), /for playing are missing/);
  await assert.rejects(words.use(next), /for playing are missing/);
  assert.ok(!(await readdir(home)).includes("version.json"));
  await writeFile(join(home, "context.txt"), " \n");
  await assert.rejects(say("Hello"), /empty/);
});

test("A version that is missing, empty or changed since is never used", async () => {
  const home = await place("words", "First."), words = lyraWords(home);
  await assert.rejects(words.back(), /no earlier version/);
  for (const id of ["../../etc", "0123456789ab", undefined]) await assert.rejects(words.use(id));
  await assert.rejects(words.use((await words.read()).id));
  await assert.rejects(words.keep(await place("draft", " \n")), /empty/);
  const second = await words.keep(await place("draft", "Second."));
  await writeFile(join(home, "versions", second, "context.txt"), "Something else.");
  await assert.rejects(words.use(second), /changed after/);
  assert.equal((await words.read()).context, "First.");
  assert.ok(!(await readdir(home)).includes("version.json"));
});
