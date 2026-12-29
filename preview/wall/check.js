import "./build.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { longest, questions } from "./wall.js";

const out = (name) => new URL("../../artifacts/" + name, import.meta.url);
const html = await readFile(out("wall.html"), "utf8");
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
async function open(width = 390, height = 760) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true }), page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The same frame and rules as on the phone.
  await page.route("https://chorale.test/**", (route) => route.request().url().endsWith("/page")
    ? route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "Content-Security-Policy": "sandbox allow-scripts allow-forms; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'" }, body: html })
    : route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width"><style>body{margin:0}iframe{border:0;width:100%;height:100vh;display:block}</style><iframe src="/page" sandbox="allow-scripts allow-forms"></iframe>' }));
  await page.goto("https://chorale.test/");
  const frame = page.frames()[1];
  await frame.getByRole("heading", { level: 1, name: "A question on the wall" }).waitFor();
  return {
    page, frame, close: () => context.close(),
    press: (name) => frame.getByRole("button", { name }).tap(),
    question: () => frame.locator("#question").innerText(),
    said: () => frame.locator("#happened").innerText(),
    answers: () => frame.locator("#answers li .who").allInnerTexts(),
    /** She is at the question, and can see it. */
    there: () => frame.evaluate(() => {
      const el = document.activeElement, box = el.getBoundingClientRect();
      return el.id === "question" && box.top >= 0 && box.bottom <= innerHeight;
    }),
  };
}
const cases = {
  async "it opens with a singer's question and its answers"() {
    const { frame, question, answers, close } = await open();
    assert.match(await question(), /turned out funny\?$/);
    assert.equal(await frame.locator("#from").innerText(), "From Bea. 2 answers.");
    assert.deepEqual(await answers(), ["Max", "Pip"]);
    assert.equal(await frame.locator("#answers canvas:not([aria-hidden=true])").count(), 0);
    assert.equal(await frame.getByText("Earlier questions").isVisible(), false);
    await close();
  },
  async "each ready question goes up unanswered, and has its answers by evening"() {
    for (const { text, answers: given } of questions) {
      const { frame, press, question, said, answers, there, close } = await open();
      await press(text);
      assert.deepEqual([await question(), await answers(), await there()], [text, [], true]);
      assert.match(await said(), /Nobody was told/);
      await press("Skip to this evening");
      assert.deepEqual([await answers(), await there()], [given.map(({ by }) => by), true]);
      assert.equal(await frame.getByRole("button", { name: "Skip to this evening" }).count(), 0);
      const marked = frame.getByRole("button", { name: "On the wall now" });
      assert.deepEqual([await marked.count(), (await marked.innerText()).startsWith(text)], [1, true]);
      await marked.tap();
      assert.deepEqual([await answers(), await there()], [given.map(({ by }) => by), true]);
      assert.equal(await said(), "That one is already up.");
      await frame.getByText("Earlier questions").tap();
      assert.equal(await frame.locator("#past > li").count(), 1);
      assert.match(await frame.locator("#past").innerText(), /turned out funny\?\s+From Bea\. 2 answers\.\s+Max\s+I spent ages[^]+Pip\s+I tested the wrong door/);
      await close();
    }
  },
  async "her own question goes up as she wrote it, and nobody pretends to answer"() {
    const { frame, press, question, said, answers, close } = await open();
    const own = frame.getByLabel("Or ask your own"), wrong = frame.locator("#wrong");
    await press("Put it on the wall");
    assert.equal(await wrong.innerText(), "Write a question first.");
    await own.fill("a".repeat(longest + 1));
    await press("Put it on the wall");
    assert.equal(await wrong.innerText(), `That’s ${longest + 1} characters. A question can have ${longest}.`);
    assert.equal((await own.inputValue()).length, longest + 1, "her words stay");
    await own.fill("Is <b>this</b> crooked?");
    await press("Put it on the wall");
    assert.deepEqual([await question(), await own.inputValue(), await wrong.innerText()], ["Is <b>this</b> crooked?", "", ""]);
    await press("Skip to this evening");
    assert.deepEqual(await answers(), []);
    assert.match(await said(), /^Nobody has answered, and that’s allowed\./);
    await close();
  },
  async "taking it down leaves an empty wall, and a singer reads nothing about it"() {
    const { frame, press, question, there, close } = await open();
    await frame.getByText("What a singer reads").tap();
    assert.match(await frame.locator("#reading").innerText(), /On the wall, from Bea\. Answer only if you’d like to\./);
    await press("Take it down");
    assert.deepEqual([await question(), await there()], ["Nothing on the wall.", true]);
    assert.equal(await frame.locator("#reading li").count(), 1);
    assert.equal(await frame.getByRole("button", { name: /evening|down/ }).count(), 0);
    await close();
  },
  async "what a press did is in view, even at the largest text"() {
    const { frame, press, said, close } = await open(320, 640);
    await frame.evaluate(() => (document.body.style.fontSize = "30px"));
    const seen = async (words) => {
      assert.match(await said(), words);
      assert.ok(await frame.locator("#happened").evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top >= 0 && bottom <= innerHeight;
      }), "out of sight: " + words);
    };
    await frame.getByLabel("Or ask your own").fill("Is it raining?");
    await press("Put it on the wall");
    await seen(/Nobody was told/);
    await press("Skip to this evening");
    await seen(/^Nobody has answered/);
    await press("Take it down");
    await seen(/^The wall is empty/);
    await close();
  },
  async "everything fits at 320 pixels with the largest text"() {
    for (const [width, size] of [[390, 20], [320, 32]]) {
      const { page, frame, press, close } = await open(width);
      await frame.evaluate((size) => (document.body.style.fontSize = size + "px"), size);
      await page.screenshot({ path: out(`wall-${width}-open.png`).pathname });
      assert.ok(await frame.locator("#question").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight), "the question is in view on opening at " + width);
      await press(questions[0].text);
      await press("Skip to this evening");
      for (const summary of await frame.locator("summary").all()) await summary.tap();
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      assert.ok(await frame.locator("button:visible,summary:visible,textarea").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 44 && b.scrollWidth <= b.clientWidth)));
      await page.setViewportSize({ width, height: await frame.evaluate(() => document.documentElement.scrollHeight) });
      await page.screenshot({ path: out(`wall-${width}.png`).pathname });
      await close();
    }
  },
};
try {
  const results = await Promise.allSettled(Object.values(cases).map((work) => work()));
  Object.keys(cases).forEach((name, i) => console.log(results[i].status === "fulfilled" ? "ok" : "not ok", "-", name, results[i].reason?.message?.slice(0, 400) ?? ""));
  assert.ok(results.every(({ status }) => status === "fulfilled"));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
