import "./build.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const out = (name) => new URL("../../../artifacts/" + name, import.meta.url);
const html = await readFile(out("together.html"), "utf8");
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
async function open(width = 390, size = 20) {
  const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true }), page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(html);
  await page.evaluate((size) => document.documentElement.style.setProperty("--size", size + "px"), size);
  const press = (name) => page.getByRole("button", { name }).tap();
  return { page, press, shown: () => page.locator("#shown").innerText(), next: () => press("See what happens next"), close: () => context.close() };
}
const cases = {
  async "work shows who is on it, and leaves an unanswered ask without a face"() {
    const { page, shown, next, close } = await open();
    assert.match(await shown(), /Bea has this\. Try the first pose on the phone\.\s+For Theo\./);
    assert.match(await shown(), /Not picked up\. Count the cups\.\s+Mina asked Pip\./);
    assert.equal(await page.locator(".empty").count(), 1);
    await next();
    await next();
    assert.match(await page.locator("#happened").innerText(), /^The tea shelf\. Pip picked up: Count the cups\.$/);
    assert.equal(await page.locator(".empty").count(), 0);
    assert.match(await shown(), /Pip has this/);
    await close();
  },
  async "a singer's side keeps where they left off, beside what changed since"() {
    const { page, press, shown, next, close } = await open();
    for (let i = 0; i < 3; i++) await next();
    await press("Singers");
    await press(/^Theo/);
    const words = await shown();
    assert.match(words, /Theo left off here\s+Compare two poses[^]+Since then[^]+Bea shipped “Try the first pose on the phone”: The first pose is on the phone\.[^]+In the margin\s+Could the book hang over the edge\?/);
    assert.equal(await page.evaluate(() => document.activeElement.id), "who");
    await press("All singers");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.name), "Theo");
    await close();
  },
  async "a singer who is working but hasn't said on what is never guessed at"() {
    const { page, press, close } = await open();
    await press("Singers");
    assert.match(await page.getByRole("button", { name: /^Leon/ }).innerText(), /^Leon\s+Hasn’t said\s+Working now$/);
    assert.equal(await page.getByRole("button", { name: "Sol. Nothing open. Not working now.", exact: true }).count(), 1);
    await close();
  },
  async "done says who did what, and whether any of it is still going"() {
    const { press, shown, next, close } = await open();
    await press("Done");
    assert.match(await shown(), /^The umbrella rack\s+Iris and Sol\. Nothing here is still open\./);
    await next();
    assert.match(await shown(), /The reading pose\s+Max\. Some of it is still going\./);
    await close();
  },
  async "what a singer was asked is never shown as their own words"() {
    const { press, shown, close } = await open();
    await press("Singers");
    await press(/^Bea/);
    assert.match(await shown(), /Bea picked this up\s+Theo asked: Try the first pose on the phone\./);
    assert.doesNotMatch(await shown(), /left off here/);
    await close();
  },
  async "an opened list of steps stays with its own piece when the order changes"() {
    const { page, next, close } = await open();
    await page.locator("summary").first().tap();
    const opened = () => page.locator("details[open]").evaluateAll((all) => all.map((d) => d.dataset.about));
    await next();
    await next();
    assert.equal(await page.locator("h2").first().innerText(), "The tea shelf");
    assert.deepEqual(await opened(), ["The reading pose"]);
    await close();
  },
  async "everything fits at 320 pixels with the largest text"() {
    for (const [width, size] of [[390, 20], [320, 30]]) {
      const { page, press, close } = await open(width, size);
      for (const [view, then] of [["Work"], ["Singers"], ["Singers", /^Theo/], ["Done"]]) {
        await press(view);
        if (then) await press(then);
        for (const summary of await page.locator("summary").all()) await summary.tap();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), view + " overflows at " + width);
        assert.ok(await page.locator("button:visible,summary:visible").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 44 && b.scrollWidth <= b.clientWidth)));
        for (const summary of await page.locator("summary").all()) await summary.tap();
        await page.screenshot({ path: out(`together-${view}${then ? "-one" : ""}-${width}.png`).pathname, fullPage: true });
      }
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
