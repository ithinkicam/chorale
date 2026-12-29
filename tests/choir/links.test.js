import { test } from "node:test";
import { strict as assert } from "node:assert";
import { route, references } from "../../native/composer/links.js";
test("routes supported local paths and web URLs", () => {
  assert.deepEqual(route("../a%20b.md#part", "/tmp/work"), {
    kind: "markdown",
    path: "/tmp/a b.md",
  });
  assert.deepEqual(route("file:///tmp/a.png", "/tmp"), {
    kind: "image",
    path: "/tmp/a.png",
  });
  assert.deepEqual(route("https://example.org/a", "/tmp"), {
    kind: "web",
    url: "https://example.org/a",
  });
  for (const value of [
    "file://host/a.md",
    "javascript:alert(1)",
    "a%xx.md",
    "a%00.md",
    "//host/a.md",
    "https:///bad",
  ])
    assert.equal(route(value, "/tmp"), null);
  assert.equal(route("/tmp/a.md", null), null);
});
test("collects unique local references outside fenced blocks", () => {
  const text =
    "[one](a.md) `a.md` ![image](b.png)\n```js\n[x](secret.md)\n```\n`c.html`";
  assert.deepEqual(references(text, "/tmp"), [
    { kind: "markdown", path: "/tmp/a.md" },
    { kind: "image", path: "/tmp/b.png" },
    { kind: "html", path: "/tmp/c.html" },
  ]);
});

test("Static HTML keeps reading structure without active resources", async () => {
  const { staticHtml } = await import("../../native/composer/links.js");
  assert.equal(
    staticHtml(
      '<head><title>secret</title></head><h1 class="x">Hello</h1><p onclick="run()">Reader<img src="https://example.org"></p><script>alert(1)</script>',
    ),
    "<h1>Hello</h1><p>Reader</p>",
  );
});
