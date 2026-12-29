import "./build.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const file = (name) => new URL("../../artifacts/" + name, import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 693 } });
  page.setDefaultTimeout(4000);
  const errors = [], requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(file("choices.html").href);
  const card = (id) => page.locator(`[data-id="${id}"]`);
  const press = (where, name) => where.getByRole("button", { name, exact: true }).click();
  const title = () => page.locator("#title").innerText();
  const focused = () => page.evaluate(() => document.activeElement.id);
  const shot = (name) => page.screenshot({ path: file(`choices-${name}.png`).pathname, fullPage: true });
  const fits = async (label) => assert.deepEqual(await page.evaluate(() => [
    ...(document.documentElement.scrollWidth > innerWidth ? ["page"] : []),
    ...[...document.querySelectorAll("main *")].filter((el) => el.getBoundingClientRect().right > innerWidth + 0.5).map((el) => el.tagName),
  ]), [], label);

  await shot("some");
  for (const words of ["Ilse asks", "Ilse suggests", "Carries on without you", "Waits for you", "Not now", "Not like that…"])
    assert.ok((await card("notes").innerText()).includes(words), words);
  assert.doesNotMatch(await card("notes").innerText(), /long effect/);
  assert.match(await card("address").innerText(), /Small question, long effect[\s\S]*break every card/);
  assert.match(await card("units").innerText(), /You had already told Teodor[\s\S]*“Always grams first[\s\S]*once/);
  assert.equal(await card("units").getByRole("button").count(), 0);
  assert.doesNotMatch(await page.locator("main").innerText(), /\b\d+ (?:waiting|left|choices)\b|overdue|urgent|days? ago/i, "nothing to chase");
  assert.equal(await page.locator("article [aria-pressed=true], article .chosen").count(), 0, "no option is chosen for her");

  const below = () => card("address").evaluate((el) => el.previousElementSibling.dataset.id);
  await press(card("notes"), "Not now");
  assert.match(await card("notes").innerText(), /Nobody takes this as a yes/);
  assert.doesNotMatch(await card("notes").innerText(), /Share button|waiting/i, "putting it away ends the matter");
  assert.equal(await focused(), "ask-notes");
  assert.equal(await below(), "notes", "cards keep their places");
  await press(card("notes"), "Look at it again");

  await press(card("notes"), "Not like that…");
  assert.equal(await focused(), "own-notes");
  const leave = card("notes").getByRole("button", { name: "Leave this for Ilse" });
  assert.ok(await leave.isDisabled(), "nothing written is not an answer");
  await page.keyboard.type("Ask me each time.");
  await press(card("address"), "Its name");
  assert.equal(await page.locator("#own-notes").inputValue(), "Ask me each time.", "answering another keeps her words");
  assert.match(await card("address").innerText(), /You answered[\s\S]*Its name[\s\S]*doesn’t wake anyone/);
  await leave.click();
  assert.match(await card("notes").innerText(), /“Ask me each time\.”/);
  assert.equal(await title(), "Nothing needs you");
  await press(card("notes"), "Change my answer");
  assert.equal(await page.locator("#own-notes").inputValue(), "Ask me each time.");
  await press(card("notes"), "Not now");
  for (const size of [20, 34]) {
    await page.evaluate((px) => (document.body.style.fontSize = px + "px"), size);
    await fits("answered, " + size);
  }
  assert.equal(await title(), "That’s all for now", "something put away is still hers");
  await shot("answered-large");

  await press(page, "Close this and come back later");
  assert.deepEqual(await page.locator("article").evaluateAll((all) => all.map((el) => el.dataset.id)), ["notes"], "only what she put away is left");
  assert.equal(await focused(), "title");
  await press(page, "Nothing waiting");
  assert.match(await page.locator("main").innerText(), /Nothing needs you[\s\S]*The time is yours/);
  assert.equal(await page.locator("article").count(), 0);
  await page.evaluate(() => (document.body.style.fontSize = ""));
  await shot("none");

  await press(page, "Some choices");
  await press(card("address"), "Not like that…");
  await page.keyboard.type("Use the season.");
  await press(card("address"), "Not like that…");
  await press(card("address"), "Not like that…");
  assert.equal(await page.locator("#own-address").inputValue(), "Use the season.", "folding it away keeps her words");
  await press(page, "Close this and come back later");
  assert.equal(await page.locator("#own-address").inputValue(), "Use the season.", "so does closing the page");
  // Two singers change things behind the page while she reads.
  await page.evaluate(() => {
    list = add(list, { ...asks[1], by: "Ilse", waits: "The menu.", lasts: "It goes on the menu too." }).list;
  });
  await press(card("address"), "Leave this for Bram");
  assert.match(await page.locator("#trouble").innerText(), /changed while you were reading/);
  assert.equal(await page.locator("#own-address").inputValue(), "Use the season.", "a refused answer keeps her words");
  assert.match(await card("address").innerText(), /Also waits, for Ilse[\s\S]*It goes on the menu too/);
  for (const size of [34, 20]) {
    await page.evaluate((px) => (document.body.style.fontSize = px + "px"), size);
    await fits("asking, " + size);
  }
  assert.ok(await page.locator("button:visible").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 44)));
  await page.setViewportSize({ width: 1152, height: 900 });
  await fits("desktop");
  await shot("1152");
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 1, "the page contacts nothing");
} finally {
  await browser.close();
}
