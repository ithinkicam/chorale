import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attach,
  compose,
  importImages,
  localImages,
  sent,
  thumbnail,
} from "../../native/composer/attachments.js";

const path =
  "/private/tmp/chorale-images/12345678-1234-1234-1234-123456789abc.png";
const target = { address: "t1", tab: "one" };
test("Image drafts contain only generated local paths and preserve multiline text", async () => {
  const calls = [];
  const result = await importImages([null, "/tmp/a name.png"], async (args) => {
    calls.push(args);
    return { code: 0, stdout: path + "\n" };
  });
  assert.deepEqual(calls, [["paste"], ["file", "/tmp/a name.png"]]);
  assert.equal(
    compose("a\nb", result),
    "a\nb\n\nPlease view the attached local images:\n" + path + "\n" + path,
  );
  assert.ok(compose("", [path]).endsWith(path));
  assert.throws(() => compose("hello", ["/tmp/a name.png"]));
  assert.equal(compose("  hello ", []), "  hello ");
  await assert.rejects(importImages([null], () => ({ code: 1, stdout: path })));
});
test("A sent message gives back its words and images, and nothing else is taken for an image", () => {
  for (const words of ["", "Look\n\nat these"])
    for (const images of [[path], [path, path, path]])
      assert.deepEqual(sent(compose(words, images)), { text: words, images });
  assert.deepEqual(sent(compose("Look", [path]) + "\n"), { text: "Look", images: [path] });
  for (const text of [
    "Look",
    "Please view the attached local image:\n/Users/wren/Pictures/family.png",
    compose("Look", [path]) + "\nand then this",
    compose("Look", [path]) + "\n/etc/passwd",
    "He wrote: " + compose("", [path]),
  ])
    assert.deepEqual(sent(text), { text, images: [] });
});
test("Switching sessions during an image import never attaches to the next agent", async () => {
  let active = true,
    task;
  const state = { target, images: [] };
  const cx = {
    notify() {},
    spawn(fn) {
      task = fn(cx);
    },
  };
  attach(state, "paste", cx, {
    active: () => active,
    run: async () => {
      active = false;
      return { code: 0, stdout: path };
    },
  });
  await task;
  assert.deepEqual(state.images, []);
  assert.equal(state.importing, false);
});
test("Remote sessions and busy drafts never read the clipboard", () => {
  assert.equal(localImages({ ...target, tab: "server/one" }), false);
  const cx = {
    notify() {},
    spawn() {
      assert.fail("unexpected clipboard read");
    },
  };
  for (const state of [
    { target: { ...target, address: "server/t1" } },
    { target, sending: true },
    { target, importing: true },
  ]) {
    attach(state, "paste", cx, { active: () => true });
  }
});
test("A chip shows the preview Herdr can load, beside the helper, and nothing for any other path", () => {
  assert.equal(
    thumbnail(path),
    "mods/chorale-composer/.thumbs/12345678-1234-1234-1234-123456789abc.png",
  );
  assert.equal(thumbnail("/tmp/a name.png"), null);
});

test("Every unsent draft protects its snapshots and missing images prevent send", async () => {
  const { available, keepDrafts } = await import(
    "../../native/composer/attachments.js"
  );
  assert.deepEqual(
    keepDrafts(
      new Map([
        ["one", { images: [] }],
        ["two", { images: [path] }],
      ]),
    ),
    ["--keep", path.split("/").at(-1)],
  );
  assert.equal(
    await available([path], async (args) => ({
      code: args[0] === "check" ? 1 : 0,
    })),
    false,
  );
  assert.equal(await available([path], async () => ({ code: 0 })), true);
});
