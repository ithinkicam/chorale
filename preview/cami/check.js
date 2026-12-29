import "./build.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { clothes, poses, things } from "../../playroom/drawn/figure.js";

const out = (name) => new URL("../../artifacts/" + name, import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1152, height: 900 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(out("cami.html").href);
  const drawn = (id = "large") => page.locator("#" + id).evaluate((c) => c.toDataURL());
  const chosen = () => page.locator("input:checked").evaluateAll((all) => all.map((one) => one.parentElement.textContent));
  const pick = (name) => page.getByRole("radio", { name, exact: true }).check();
  const said = () => page.locator("#said").textContent();
  const still = async (why) => {
    const was = await drawn();
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(190);
      assert.equal(await drawn(), was, why);
    }
  };

  assert.deepEqual(await chosen(), ["Hand raised", "A baton", "Keep still", "Yellow hoodie"]);
  assert.equal(await said(), "", "nothing is announced on opening");
  assert.equal(await page.locator("#less").isVisible(), false);
  await still("it moved before she asked");
  const usual = await drawn();

  const seen = new Set();
  for (const pose of Object.keys(poses)) for (const thing of Object.keys(things)) {
    await pick(pose);
    await pick(thing);
    assert.deepEqual(await chosen(), [pose, thing, "Keep still", "Yellow hoodie"]);
    assert.equal(await drawn(), await drawn("small"));
    seen.add(await drawn());
    const label = await page.locator("#large").getAttribute("aria-label");
    assert.ok(label.includes(pose + ", holding " + (thing === "Nothing" ? "nothing" : thing.toLowerCase())), label);
    assert.ok(label.includes(await said()), await said());
  }
  assert.equal(seen.size, Object.keys(poses).length * Object.keys(things).length);
  await pick(Object.keys(clothes)[1]);
  assert.deepEqual((await chosen()).slice(0, 3), ["Both hands in front", "A potted plant", "Keep still"]);

  // The browser may tick her old choices again after Back.
  await pick("Waving");
  await page.goto("about:blank");
  await page.goBack();
  await page.waitForLoadState();
  const [doing, holding] = await chosen(), label = await page.locator("#large").getAttribute("aria-label");
  assert.ok(label.includes(doing + ", holding " + holding.toLowerCase()), [doing, holding, label].join(" / "));
  await pick("Both hands in front");

  // Neither the hour nor a day away changes anything.
  await pick("Nothing");
  const kept = await drawn();
  await page.clock.setFixedTime(new Date(2027, 6, 1, 23));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  assert.equal(await drawn(), kept);

  await pick("Move a little");
  await page.waitForFunction((was) => document.querySelector("#large").toDataURL() !== was, kept);
  await pick("Keep still");
  assert.equal(await drawn(), kept, "it ends where it began");
  await still("it went on moving");
  await pick("Move a little");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#less").waitFor();
  assert.equal(await drawn(), kept);
  await still("it moved though the device asks for less");
  assert.ok((await chosen()).includes("Move a little"), "her choice is kept");
  await pick("Yellow hoodie");
  await pick("Hand raised");
  await pick("A baton");
  assert.equal(await drawn(), usual);

  await page.locator("summary").first().click();
  await page.locator("summary").last().click();
  for (const [width, height, size] of [[1152, 900, 16], [390, 844, 16], [320, 693, 16], [320, 693, 30], [320, 393, 30]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((px) => (document.documentElement.style.fontSize = px + "px", scrollTo(0, 0)), size);
    const where = width + " by " + height + " at " + size;
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + where);
    const cut = await page.locator("label, summary, p:not(#said), legend, h1, figcaption").evaluateAll((all) =>
      all.filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
    assert.deepEqual(cut, [], "cut off at " + where);
    assert.ok(await page.locator("label, summary").evaluateAll((all) => all.every((el) => el.getBoundingClientRect().height >= 44)), "small target at " + where);
    for (const scale of await page.locator("canvas").evaluateAll((all) => all.map((c) => c.getBoundingClientRect().width / 48)))
      assert.ok(Number.isInteger(scale), "soft pixels at " + where);
    if (height > 420) {
      await page.locator("fieldset").nth(1).scrollIntoViewIfNeeded();
      await page.locator("input").nth(9).focus();
      const both = await page.evaluate(() => {
        const [stage, one] = [".stage", "label:has(:focus)"].map((s) => document.querySelector(s).getBoundingClientRect());
        return [stage.top >= 0 && stage.bottom <= innerHeight, one.top >= stage.bottom && one.bottom <= innerHeight];
      });
      assert.deepEqual(both, [true, true], "the figure and the choice aren't both in view at " + where);
    }
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: out(`cami-${width}-${size}.png`).pathname });
  }
  assert.deepEqual(errors, []);
  console.log("Passed choices, stillness, sizes and the largest text.");
} finally {
  await browser.close();
}
