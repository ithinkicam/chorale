import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { plainer } from "../../../shared/conversation/plainer.js";

const becomes = (all) => {
  for (const [from, to] of all) assert.equal(plainer(from), to);
};
const stays = (all) => becomes(all.map((text) => [text, text]));

test("A footnote and its mark share a number, whatever the singer called it", () => {
  becomes([
    ["Six.[^1] Again.[^1]\n\n[^1]: Or *later*.", "Six.\\[1\\] Again.\\[1\\]\n\n\\[1\\] Or *later*."],
    ["Coat.[^coat] Hat.[^hat]\n\n[^hat]: Wool.\n[^coat]: By the door.\n    Red.", "Coat.\\[1\\] Hat.\\[2\\]\n\n\\[2\\] Wool.\n\n\\[1\\] By the door.\nRed."],
    ["One.[^1] None.[^9]\n\n[^1]: Here.", "One.\\[1\\] None.[^9]\n\n\\[1\\] Here."],
    ["Six.[^1]\r\n\r\n[^1]: Later.\r\n", "Six.\\[1\\]\n\n\\[1\\] Later.\n"],
    ["Three.[^3]\n\n[^3]: Its own number.\n\nAfter.", "Three.\\[3\\]\n\n\\[3\\] Its own number.\n\nAfter."],
  ]);
  stays(["Match [^a-z] and [^9].", "`[^1]`\n\n```\n[^1]: x\n```"]);
});

test("Everyday HTML is written as Markdown, and its words are kept", () => {
  becomes([
    ["Press <kbd>Cmd</kbd>+<kbd>K</kbd>", "Press `Cmd`+`K`"],
    ["<b>bold</b>, <strong>so</strong>, <i>slant</i>, <s>out</s>", "**bold**, **so**, *slant*, ~~out~~"],
    ["H<sub>2</sub>O, x<sup>10</sup>, x<sup>k</sup>, 4<sup>th</sup>, a<sub>max</sub>", "H₂O, x¹⁰, x^k, 4th, a\\_max"],
    ['<a href="https://a.test/x_y_z">the list</a>', "[the list](https://a.test/x_y_z)"],
    ['<img src="https://a.test/a.png" alt="A cat" width=3>', "![A cat](https://a.test/a.png)"],
    ['<span style="color:red">red</span> <mark>lit</mark> <u>under</u>', "red lit under"],
    ['<p align="center">Middle **words**</p>', "Middle **words**"],
    ["<b>one\n\ntwo</b> and `https://a.test/`<b>so</b>", "**one**\n\n**two** and `https://a.test/`**so**"],
    ["https://a.test/`<b>x</b>` too", "https://a.test/`<b>x</b>` too"],
    ["<h3>Shelf</h3>", "### Shelf"],
    ["The <b> tag, and <p>words</p>", "The <b> tag, and words"],
    ["<b>`x` and more</b>", "`x` and more"],
  ]);
});

test("Tags a singer is talking about are kept as words", () => {
  becomes([
    ["Wrap it in <b> and </b>, or use <p> then </p>.", "Wrap it in \\<b> and \\</b>, or use \\<p> then \\</p>."],
    ["<ul>, <li> and </li>, then </ul>", "\\<ul>, \\<li> and \\</li>, then \\</ul>"],
    ["Try <kbd> and </kbd> or <code> and </code>.", "Try \\<kbd> and \\</kbd> or \\<code> and \\</code>."],
    ["Put <b></b> round it, or <sup></sup>.", "Put \\<b>\\</b> round it, or \\<sup>\\</sup>."],
    // These only have space inside.
    ["<p> Hello </p>", " Hello "],
    ["| <b> x </b> | <i> y </i> |", "|  x  |  y  |"],
    ["<details><summary> More </summary> In </details>", "**More**  \n In "],
    ['Here<span id="x"></span> too', "Here too"],
  ]);
});

test("Indented HTML isn't mistaken for code", () => {
  becomes([
    ["<details>\n    <p>Hello <b>you</b></p>\n</details>", "\nHello **you**\n"],
    ["<details>\n<summary>More</summary>\n    <ul>\n        <li>one</li>\n        <li>two</li>\n    </ul>\n</details>", "\n**More**  \n- one\n- two\n\n"],
    ["<div>\n\t<p>\n\t\tHello\n\t\tyou\n\t</p>\n</div>", "\n\nHello\nyou\n\n"],
    ["<details>\n    - one\n        - two\n</details>", "\n- one\n    - two\n"],
    ["- a\n    <p>b</p>\n    - c\n- d", "- a\n    b\n    - c\n- d"],
    ["<b>Look</b>\n\n    <b>x</b>\n", "**Look**\n\n    <b>x</b>\n"],
  ]);
});

test("A folded part is shown open, with its summary first", () => {
  becomes([
    ["<details>\n<summary>More</summary>\n\nInside.\n</details>\n\nAfter.", "\n**More**\n\nInside.\n\n\nAfter."],
    ["<details open><summary>More</summary>Inside</details>", "**More**  \nInside"],
  ]);
});

test("An HTML list keeps its items apart", () => {
  becomes([
    ["<ul><li>one</li><li>two</li></ul>", "- one\n- two\n"],
    ["<ul>\n  <li>one</li>\n  <li>two</li>\n</ul>", "- one\n- two\n"],
    ["Two: <ul><li>one</li><li>two</li></ul>Then.", "Two: \n- one\n- two\nThen."],
    ["| <ul><li>one</li><li>two</li></ul> |", "| • one • two |"],
  ]);
});

test("A notice says its kind in words", () => {
  becomes([["> [!NOTE]\n> Useful.\n\n> [!WARNING]\n> Careful.", "> **Note:**  \n> Useful.\n\n> **Warning:**  \n> Careful."]]);
  stays(["> [!OTHER]\n> x", "[!NOTE] alone"]);
});

test("Bold that runs into the next word still shows as bold", () => {
  becomes([['**Bold:**then **"so"**and', '**Bold:** then **"so"** and']]);
  stays(["**Bold**then", "2**3 and 4**5", "**a:** then", "Call f(**a,**b) or f(x, **a,**b)", "Match (**/foo/)**bar"]);
});

test("Code, addresses, comments, comparisons and names in angle brackets stay as written", () => {
  stays([
    "`<b>x</b>`", "```html\n<b>x</b>\n```", "~~~\n<p>x</p>", "Look:\n\n    <b>x</b>\n", "\\<b>x\\</b>",
    "https://a.test/<b>", "<!-- <b>note</b> -->", "Array<string>, Map<a>, <your-name> and <b>", "a < b and c > d",
    '<a href="javascript:alert(1)">x</a>', '<img src="x" onerror="alert(1)">', "<script>alert(1)</script>",
    "<table><tr><td>x</td></tr></table>", "\uE000 <b>x</b>", "It costs $5.",
  ]);
});

test("A long or broken message is written plainly in good time", () => {
  const pieces = ["<b>", "</b>", "<details>", "[^1]", "[^1]: ", "**a:", '<a href="', "`", "`x ", "``x` ", "<!--", "](", "> [!NOTE]\n", "<li>", "<li>x</li>", "<b><i>x", " ", "\n\n    x"];
  const code = `const { plainer } = await import(${JSON.stringify(new URL("../../../shared/conversation/plainer.js", import.meta.url).href)});
    for (const piece of ${JSON.stringify(pieces)}) plainer("</p>[^1]: " + piece.repeat(200000 / piece.length));`;
  // Outside this process, so that something slow can be stopped.
  const { status, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 10000, encoding: "utf8" });
  assert.equal(status, 0, stderr || "It took too long.");
});

test("An ordinary long message is searched only for the marks it has", () => {
  const text = "The choir sang **all** of it.\n\n" + "Then they went home, and it was fine.\n\n".repeat(200);
  const { exec } = RegExp.prototype;
  let searches = 0;
  RegExp.prototype.exec = function (words) {
    if (words.length === text.length) searches++;
    return exec.call(this, words);
  };
  try {
    plainer(text);
  } finally {
    RegExp.prototype.exec = exec;
  }
  // The Mac app stops a message that takes too long, and each search reads all of it.
  assert.ok(searches <= 6, `It was searched ${searches} times.`);
});
