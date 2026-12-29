import "./build.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 693 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("../../artifacts/familiar.html", import.meta.url).href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const giveaways = /Codex|Claude|GPT|Odette/;
  const main = () => page.locator("main").innerText();
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  for (let question = 1; question <= 3; question++) {
    await page.getByText(`Question ${question} of 3`).waitFor();
    assert.doesNotMatch(await main(), giveaways, "the portrait and model stay hidden at first");
    assert.equal(await page.locator("#replies canvas").count(), 0);
    const reply = page.getByRole("group", { name: "Who does reply 2 sound like?" });
    await reply.getByRole("button", { name: "Not sure" }).click();
    await button("Show who they are").click();
    assert.match(await main(), giveaways);
    assert.equal(await page.locator("#replies canvas").count(), 3);
    assert.equal(await reply.locator("[aria-pressed=true]").innerText(), "Not sure");
    assert.doesNotMatch(await main(), /\b(correct|wrong answer|score|right!)/i);
    await fits();
    if (question < 3) await button("Next question").click();
  }
  const drawn = new Set();
  for (const name of ["Nothing", "A pin", "A scarf"]) {
    await button(name).click();
    drawn.add(await page.locator("#new").evaluate((c) => c.toDataURL()));
  }
  assert.equal(drawn.size, 3);
  assert.match(await page.locator("#new").getAttribute("aria-label"), /scarf/);
  await button("Back to the first").focus();
  await page.keyboard.press("Enter");
  await page.getByText("Question 1 of 3").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "asked");
  assert.equal(await page.locator("#replies [aria-pressed=true]").innerText(), "Not sure", "earlier answers are kept");
  await page.setViewportSize({ width: 1152, height: 900 });
  await fits();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
