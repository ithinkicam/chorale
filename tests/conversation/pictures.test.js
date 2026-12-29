import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The rules without the drawing, which only Herdr can load.
const read = (name) => readFile(new URL("../../native/composer/" + name, import.meta.url), "utf8");
const source = await read("pictures.js");
const rules = source.slice(source.indexOf("// The helper clears"), source.indexOf("export function lookForPicture"));
const { wanted, copy } = await import("data:text/javascript," + encodeURIComponent((await read("attachments.js")) + rules));

const path = "/Users/wren/.codex/generated_images/one/exec-1.png";
const name = "0a1b2c3d-0000-4000-8000-000000000001.png";
const run = (stdout, code = 0) => async () => ({ code, stdout });

test("A generated image is copied once, and again before the copy is cleared", async () => {
  const state = { pictures: new Map(), history: { items: [{ role: "image", path: null }, { role: "image", path }] } };
  assert.equal(wanted(state, 0), path);
  state.pictures.set(path, await copy(path, 0, run(path + "\n"), run(name + "\n1.5\n")));
  assert.deepEqual(state.pictures.get(path), { file: "mods/chorale-composer/.reader/" + name, ratio: 1.5, at: 0 });
  assert.equal(wanted(state, 3600000), null);
  assert.equal(wanted(state, 21 * 3600000), path);
});

test("A linked folder, a refused file or an odd answer shows no image", async () => {
  const asked = [];
  const helper = async (args) => (asked.push(args), { code: 0, stdout: name + "\n1.5\n" });
  assert.equal((await copy(path, 0, run("/Users/wren/Pictures/exec-1.png\n"), helper)).file, null);
  assert.equal((await copy(path, 0, run("", 1), helper)).file, null);
  assert.deepEqual(asked, []);
  for (const helped of [run("", 1), run("../../x.png\n1.5"), run(name + "\n0"), async () => { throw Error(); }])
    assert.equal((await copy(path, 0, run(path + "\n"), helped)).file, null);
});

test("A copy that fails is tried three times, a minute apart, then left alone", async () => {
  const state = { pictures: new Map(), reading: { items: [{ role: "image", path }] } };
  for (const at of [0, 60001, 120002]) {
    assert.equal(wanted(state, at), path);
    state.pictures.set(path, await copy(path, at, run("", 1), run("", 1), state.pictures.get(path)));
    assert.equal(wanted(state, at + 30000), null);
  }
  assert.equal(wanted(state, 1e12), null);
});

test("An image Cami sent is copied only when the helper knows it as one of its own", async () => {
  const own = "/var/folders/a/T/chorale-images/0a1b2c3d-0000-4000-8000-000000000002.png";
  const item = { role: "you", text: "Look\n\nPlease view the attached local image:\n" + own };
  const state = { pictures: new Map(), history: { items: [{ role: "agent", text: item.text }] } };
  assert.equal(wanted(state, 0), null);
  state.history.items.push(item);
  assert.equal(wanted(state, 0), own);
  const asked = [];
  const helper = (known) => async (args) => {
    asked.push(args[0]);
    return args[0] === "check" ? { code: known ? 0 : 1, stdout: "" } : { code: 0, stdout: name + "\n1.5\n" };
  };
  assert.equal((await copy(own, 0, run("", 1), helper(false))).file, null);
  assert.deepEqual(asked, ["check"]);
  assert.equal((await copy(own, 0, run("", 1), helper(true))).ratio, 1.5);
});
