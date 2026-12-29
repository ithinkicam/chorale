import "./build.js";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  channel: process.env.CHORALE_BROWSER || "chrome",
});
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 693 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("../../artifacts/confidant.html", import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);

  const fits = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "horizontal overflow detected",
    );

  const tappable = async () =>
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll("button, summary")]
          .filter((el) => el.getClientRects().length)
          .map((el) => [el.textContent.trim().slice(0, 24), el.getBoundingClientRect()])
          .filter(([, r]) => r.width < 44 || r.height < 44)
          .map(([label]) => label),
      ),
      [],
      "tap target smaller than 44x44",
    );

  const exchangeSnapshot = () =>
    page.evaluate(() => ({
      scrollY: window.scrollY,
      text: document.getElementById("exchange").innerText,
      tops: [...document.querySelectorAll("#exchange article")].map((el) =>
        Math.round(el.getBoundingClientRect().top),
      ),
    }));

  const modeButton = (name) =>
    page.locator("#modes button", { hasText: name });

  await fits();
  await tappable();

  // Confirm no promise of secrecy and no auto-starting animation.
  const bodyText = await page.locator("main").innerText();
  assert.match(bodyText, /not a secret/i);
  assert.doesNotMatch(bodyText, /\b(encrypted|completely private|nobody can read)\b/i);
  const animations = await page.evaluate(() => document.getAnimations().length);
  assert.equal(animations, 0);

  const baseline = await exchangeSnapshot();
  const renderedFaces = new Set();

  for (const label of ["Singer", "Confidant", "Words"]) {
    await modeButton(label).click();
    await fits();
    await tappable();
    const after = await exchangeSnapshot();
    assert.equal(after.text, baseline.text, `words changed in ${label}`);
    assert.deepEqual(after.tops, baseline.tops, `words moved in ${label}`);
    assert.equal(after.scrollY, baseline.scrollY, `scroll shifted in ${label}`);
    if (label !== "Words") {
      renderedFaces.add(
        await page.locator("#stage-face").evaluate((c) => c.toDataURL()),
      );
    } else {
      assert.equal(await page.locator("#stage-face").isVisible(), false);
    }
  }

  for (const sketchId of ["looking-out", "seated", "silhouette"]) {
    await page.locator(`#sketches button[data-sketch="${sketchId}"]`).click();
    await fits();
    renderedFaces.add(
      await page.locator("#stage-face").evaluate((c) => c.toDataURL()),
    );
  }
  assert.equal(renderedFaces.size, 4, "expected singer plus 3 distinct confidant sketches");

  // Confirm desktop width also fits cleanly without moving words.
  await page.setViewportSize({ width: 1152, height: 900 });
  await modeButton("Confidant").scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  const desktopBase = await exchangeSnapshot();
  await modeButton("Singer").click();
  await modeButton("Words").click();
  await modeButton("Confidant").click();
  const desktopAfter = await exchangeSnapshot();
  await fits();
  assert.deepEqual(desktopAfter.tops, desktopBase.tops);
  assert.equal(desktopAfter.scrollY, desktopBase.scrollY);
  assert.equal(desktopAfter.text, desktopBase.text);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
