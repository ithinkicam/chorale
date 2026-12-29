import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

const browser = await chromium.launch({
  channel: process.env.CHORALE_BROWSER || "chrome",
});
try {
  mkdirSync("artifacts", { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 820 },
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("../preview/index.html", import.meta.url).href);
  const find = (selector) => page.locator(selector);
  const snapshot = (id) =>
    page.screenshot({ path: "artifacts/" + id + ".png", fullPage: true });
  const grid = find("#choir button");
  const pixels = (selector) =>
    find(selector).evaluate((canvas) => canvas.toDataURL());
  assert.equal(await grid.count(), 12);
  await snapshot("midnight");
  await find("#director").screenshot({path:"artifacts/everyday.png"});
  for (const [name, hood] of [["June", "Codex"], ["Kit", "Claude"], ["Agnes", "Claude"]]) {
    await grid.filter({ hasText: name }).click();
    assert.equal(await find("#hood").inputValue(), hood, name + " wears the hat of their own program");
  }
  const original = await pixels("#hero");
  const first = await grid.allTextContents();
  await grid.nth(4).click();
  assert.equal(await find("#name").textContent(), "Sol");
  const sol = await pixels("#hero");
  assert.notEqual(sol, original);
  await find("#hood").selectOption("Claude");
  const crab = await pixels("#hero");
  assert.notEqual(crab, sol);
  await find("#pose").selectOption("Waiting");
  assert.notEqual(await pixels("#hero"), crab);
  await grid.first().focus();
  await page.keyboard.press("Enter");
  assert.equal(await pixels("#hero"), original);
  await find("#dye").selectOption("Green");
  assert.notEqual(await pixels("#hero"), original);
  const director = await pixels("#director");
  await find("#outfit").selectOption("Performance");
  await find("#director").screenshot({path:"artifacts/performance.png"});
  assert.notEqual(await pixels("#director"), director);
  await find("#theme").selectOption("Velvet");
  await find("#size").click();
  assert.equal((await find("#choir canvas").first().boundingBox()).width, 48);
  await snapshot("compact");
  await find("#roll").click();
  assert.notDeepEqual(await grid.allTextContents(), first);
  const rolled = await grid.allTextContents();
  await find("#back").click();
  assert.equal(
    await grid.first().evaluate((el) => el === document.activeElement),
    true,
  );
  assert.deepEqual(await grid.allTextContents(), rolled);
  await find("#reset").click();
  assert.deepEqual(await grid.allTextContents(), first);
  for (const width of [1024, 820, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await grid.last().click();
    assert.equal(await find("#name").textContent(), "Max");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "overflow at " + width,
    );
    if (width === 390) await snapshot("narrow");
    await find("#back").click();
    assert.equal(
      await grid.last().evaluate((el) => el === document.activeElement),
      true,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "Passed pointer, keyboard, reroll, identity, poses, outfits, theme and narrow layout checks.",
  );
} finally {
  await browser.close();
}
