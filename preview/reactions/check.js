import "./build.js";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { inks, reactions } from "./marks.js";

const out = (name) => new URL("../../artifacts/" + name, import.meta.url);
const all = Object.values(reactions);
assert.ok(all.length <= 5);
for (const { says, label, rows } of all) {
  assert.ok(rows.length === 12 && rows.every((row) => row.length === 12 && [...row].every((ink) => ink === "." || inks[ink])), label);
  assert.doesNotMatch(says + " " + label, /\b(yes|ok|okay|agree|approve|good|go|done)\b/i, "could pass for approval");
}
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(4000);
  const errors = [], asked = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(out("reactions.html").href);
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const turn = () => page.locator("#turn").innerText();
  const messages = page.locator("#messages > li");

  await press("Nell starts work");
  assert.match(await messages.first().innerText(), /Nell picked this up/);
  assert.equal(await page.locator("[aria-live],[role=status],[role=alert]").count(), 0, "an arriving mark interrupts nobody");
  assert.equal(await page.title(), "Chorale · Small reactions", "no count in the title");
  await press("Nell finishes");
  assert.match(await messages.first().innerText(), /Nell finished this/);
  assert.doesNotMatch(await messages.first().innerText(), /picked/);
  assert.match(await turn(), /Nothing extra/, "a singer's own marks aren't handed back");

  await press("React");
  assert.deepEqual(await page.locator(".pick button").allInnerTexts(), ["Read it", "Thank you", "Made me smile"]);
  await press("Thank you");
  assert.match(await messages.nth(1).innerText(), /You said thank you/);
  assert.match(await turn(), /not requests, answers or approval[^]*Cami said thank you: “The pantry list/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "react-1");
  await press("Change reaction");
  await press("Take back “Thank you”");
  assert.match(await turn(), /Nothing extra/, "a reaction taken back is never mentioned");
  await press("React");
  await press("Read it");

  await press("Nell asks permission");
  assert.equal(await messages.nth(2).getByRole("button").count(), 0, "a request takes no reaction");

  const spoken = async () => (await page.locator("main").ariaSnapshot()).replace(/ \[(pressed|active)[^\]]*\]/g, "");
  await press("Change reaction");
  await press("Just words");
  const plain = await spoken();
  assert.equal(await page.locator("canvas").count(), 0);
  await press("Drawn");
  assert.ok((await page.locator("canvas").count()) > 5);
  assert.equal(await spoken(), plain, "both looks read aloud the same");

  for (const width of [390, 320]) for (const look of ["Just words", "Drawn"]) {
    await page.setViewportSize({ width, height: 700 });
    await press(look);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
    assert.ok(await page.locator("button:visible").evaluateAll((bs) => bs.every((b) => b.getBoundingClientRect().height >= 48)));
    await page.screenshot({ path: out(`reactions-${look === "Drawn" ? "drawn" : "words"}-${width}.png`).pathname, fullPage: true });
  }
  await page.evaluate(() => (document.body.style.fontSize = "32px"));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "large text overflows");
  assert.deepEqual(errors, []);
  assert.equal(asked.length, 1, "the page asks for nothing else");
  console.log("Passed reactions, next turn, requests, both looks and layout.");
} finally {
  await browser.close();
}
