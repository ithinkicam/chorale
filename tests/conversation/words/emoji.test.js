import { test } from "node:test";
import assert from "node:assert/strict";
import { forViewer, withEmoji } from "../../../shared/conversation/emoji.js";

test("Emoji names become emoji, and look-alikes and emoji themselves stay", () => {
  assert.equal(withEmoji(":tada: done :+1:, (:rocket:) 🎄 👩🏽‍💻"), "🎉 done 👍, (🚀) 🎄 👩🏽‍💻");
  for (const text of ["at 10:30:45", ":constructor:", ":no_such_name:", "a:x:b", "std::fire::now", "https://a.test/:x:"])
    assert.equal(withEmoji(text), text);
});

test("What Herdr's viewer leaves out is written another way, but never inside code or an address", () => {
  const same = [
    "`![a](b) :tada: <br>`", "``a ` :x:``", "```md\n![a](b)\n:tada:<br>\n```", "~~~\n:tada:\n~~~", "```\n:tada: still coming",
    "\\![a](b)", "https://a.test/:tada:/x", "[a](/x/:tada:/y)", "10:30:45 and `open", "Nothing! [a](b)",
  ];
  for (const text of same) assert.equal(forViewer(text), text);
  assert.equal(forViewer("![A cat](/a.png) ![](/b.png) ![r][ref]"), "[Image: A cat](/a.png) [Image](/b.png) [Image: r][ref]");
  assert.equal(forViewer("a<br>b<BR />c"), "a  \nb  \nc");
  assert.equal(forViewer("x\n| a<br>b | :tada: |\nc<br>d"), "x\n| a b | 🎉 |\nc  \nd");
  assert.equal(forViewer("(:tada:) `:x:` :x: a:x:b"), "(🎉) `:x:` ❌ a:x:b");
});
