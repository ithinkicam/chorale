import "./build.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const file = (name) => new URL("../../artifacts/" + name, import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
try {
  // Another time zone and day, because the invented evening mustn't depend on either.
  const page = await browser.newPage({ viewport: { width: 320, height: 693 }, timezoneId: "Pacific/Auckland" });
  page.setDefaultTimeout(4000);
  const errors = [], requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(file("coming-back.html").href);
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const card = () => page.locator("article").innerText();
  const inOrder = (text, ...parts) => {
    let from = -1;
    for (const part of parts) {
      const found = text.indexOf(part, from + 1);
      assert.ok(found > from, `"${part}" is missing or out of order in:\n${text}`);
      from = found;
    }
  };
  const fits = async (label) => {
    const cut = await page.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ["page"] : []),
      ...[...document.querySelectorAll("main *")].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width && (box.right > innerWidth + 0.5 || el.scrollWidth > el.clientWidth + 1 && el.clientWidth);
      }).map((el) => el.tagName + " " + el.textContent.slice(0, 40)),
    ]);
    assert.deepEqual(cut, [], label);
  };

  const titles = {
    Perrin: "Perrin left a note for you",
    Odalys: "Odalys left a note for you, and has worked since",
    Wystan: "Wystan left a question for you",
    Bettany: "Bettany is out of usage until 8:00 pm",
    Corin: "Corin left no note",
  };
  for (const size of [20, 34]) {
    await page.evaluate((px) => (document.body.style.fontSize = px + "px"), size);
    for (const way of ["One line", "Line, next, question", "Last message"]) {
      await press(way);
      for (const [name, title] of Object.entries(titles)) {
        await press(name);
        const text = await card();
        if (way !== "Last message") assert.ok(text.startsWith(title), text);
        await fits(`${way}, ${name}, ${size}px`);
      }
    }
  }

  await press("Line, next, question");
  await page.evaluate(() => scrollTo(0, 0));
  await press("Wystan");
  inOrder(await card(), "left a question", "Concert program", "Where it stands", "What comes next",
    "For you to choose", "Wystan suggests", "had no answer yet", "Read on", "Next singer");
  await page.screenshot({ path: file("coming-back-large-text.png").pathname, fullPage: true });
  await page.evaluate(() => (document.body.style.fontSize = ""));
  for (const name of Object.keys(titles)) {
    await press(name);
    await page.screenshot({ path: file(`coming-back-${name}.png`).pathname });
  }
  await press("Corin");
  assert.doesNotMatch(await card(), /other way round|Where it stands|note, \d/, "a missing note is never filled in");
  assert.equal(await page.evaluate(() => document.activeElement.id), "title", "picking a singer goes to their card");
  assert.ok((await page.locator("#title").boundingBox()).y < 200);
  await press("Last message");
  inOrder(await card(), "Back with Corin", "last message", "other way round", "isn’t a note");

  await press("Bettany");
  assert.ok((await card()).startsWith(titles.Bettany), "a last message doesn't hide a usage stop");

  await press("One line");
  await press("Corin");
  await press("Read on");
  assert.equal(await page.evaluate(() => document.activeElement.id), "talk");
  assert.match(await card(), /It only rings when it rains/);
  await press("Close the conversation");
  await page.locator("#next").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "title");
  assert.ok((await card()).startsWith(titles.Perrin));
  assert.equal(await page.locator("#talk").isVisible(), false);
  assert.equal(await page.locator("input, textarea, form, a").count(), 0);
  assert.ok(await page.locator("button").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 44)));
  await page.setViewportSize({ width: 1152, height: 900 });
  await fits("desktop");
  await page.screenshot({ path: file("coming-back-1152.png").pathname });
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, "the page contacts nothing");
} finally {
  await browser.close();
}
