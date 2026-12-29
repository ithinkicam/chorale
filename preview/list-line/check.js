import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import "./build.js";

const file = new URL("../../artifacts/list-line/index.html", import.meta.url).href;
const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());

async function open({ width = 390, height = 700, size = 20, waiting = "" } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage(), errors = [], asked = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => /^(file|data|blob):/.test(r.url()) || asked.push(r.url()));
  await page.addInitScript((size) => {
    localStorage.setItem("choraleSize", size);
    // The page looks every five seconds, which is a long time to wait here.
    const later = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => later(run, ms === 5000 ? 400 : ms, ...rest);
    window.told = [];
    addEventListener("DOMContentLoaded", () => {
      const said = document.querySelector("#said");
      new MutationObserver(() => said.textContent && told.push(said.textContent)).observe(said, { childList: true });
    });
  }, String(size));
  // Someone who needs her before the page's first look.
  if (waiting)
    await page.addInitScript((name) => {
      let answer;
      Object.defineProperty(window, "fetch", {
        get: () => answer,
        set: (made) => (answer = (...asked) => (name && madeUp.need(name), (name = ""), made(...asked))),
      });
    }, waiting);
  await page.goto(file);
  await page.locator(".agent").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const line = page.locator("#needLine");
  /** The next look at the made-up Mac, without waiting for its turn. */
  const look = async () => {
    const before = await page.evaluate(() => madeUp.looks);
    await page.waitForFunction((n) => madeUp.looks > n, before);
    await page.waitForTimeout(200);
  };
  const need = (...names) => page.evaluate((names) => names.forEach((name) => madeUp.need(name)), names);
  const answer = (name) => page.evaluate((name) => madeUp.answer(name), name);
  const tops = () => page.locator(".agent, main, .places").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
  const words = async () => (await line.innerText()).replace(/\s+/g, " ").trim();
  const close = async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(asked, [], "nothing is fetched from anywhere");
    await context.close();
  };
  return { page, line, look, need, answer, tops, words, close, order: () => page.locator(".agent b").allInnerTexts() };
}

describe("A line that says who needs her", { concurrency: 4, timeout: 60000 }, () => {
  for (const view of [{}, { width: 320, size: 30 }])
    test(`The line names a singer who is out of sight, and nothing moves${view.size ? ", at 320 pixels with the largest text" : ""}`, async () => {
      const { page, line, look, need, tops, words, close } = await open(view);
      await look();
      assert.equal(await words(), "Nobody needs you");
      const before = await tops(), box = await line.boundingBox();
      assert.ok(box.height >= 44);
      await need("Fern");
      await look();
      assert.equal(await words(), "Fern needs you");
      const row = await page.locator(".agent", { hasText: "Fern" }).boundingBox();
      if (view.size) assert.ok(row.y > (await page.locator(".places").boundingBox()).y, "Fern's row is out of sight");
      assert.deepEqual(await tops(), before);
      assert.deepEqual(await line.boundingBox(), box);
      await need("Moss", "Rook");
      await look();
      assert.equal(await words(), "Fern needs you, and 2 more");
      assert.deepEqual(await line.boundingBox(), box);
      assert.deepEqual(await tops(), before);
      for (const change of [{ status: "idle" }, { status: "done" }, { status: "error" }, { status: "working", stopped: true }]) {
        await page.evaluate((change) => madeUp.agents.forEach((a) => Object.assign(a, change)), change);
        await look();
        assert.deepEqual(await tops(), before, JSON.stringify(change));
      }
      await page.evaluate(() => madeUp.agents.forEach((a) => (a.stopped = false)));
      await need("Fern", "Moss", "Rook");
      await look();
      const gap = (await page.locator("main").boundingBox()).y - box.y - box.height;
      assert.ok(gap >= 8, "rows scroll away a little below the line");
      assert.ok(await line.evaluate((el) => [...el.querySelectorAll("span, b")].every((part) => part.scrollWidth <= part.clientWidth + 1)), "every word fits");
      await close();
    });

  test("A very long name is cut short, and needs you stays whole", async () => {
    const { page, line, look, need, close } = await open({ width: 320, size: 30 });
    await page.evaluate(() => (madeUp.agents.at(-1).name = "Wilhelmina Featherstonehaugh"));
    await need("Wilhelmina Featherstonehaugh", "Rook");
    await look();
    const box = await line.boundingBox();
    assert.ok(await line.locator("span").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(box.x >= 0 && box.x + box.width <= 320);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await close();
  });

  test("The line leads to the singer it names, and names the next one once they are answered", async () => {
    const { page, line, look, need, words, close } = await open();
    await need("Fern");
    await look();
    await need("Rook");
    await look();
    await line.tap();
    await page.getByRole("heading", { name: "Fern", exact: true }).waitFor();
    await page.getByRole("button", { name: "Yes", exact: true }).tap();
    await page.waitForFunction(() => madeUp.agents.every((a) => a.name !== "Fern" || a.status !== "blocked"));
    await page.goBack();
    await look();
    assert.equal(await words(), "Rook needs you");
    await close();
  });

  test("Each singer is said once, when they first need her, and again only if they need her again", async () => {
    const { page, look, need, answer, close } = await open();
    await look();
    const told = () => page.evaluate(() => told.splice(0));
    assert.deepEqual(await told(), []);
    await need("Fern");
    await look();
    await look();
    assert.deepEqual(await told(), ["Fern needs you."]);
    await need("Moss", "Rook");
    await look();
    assert.deepEqual(await told(), ["Rook and Moss need you."]);
    await page.evaluate(() => go("?view=live&agent=" + madeUp.agents[0].address));
    await need("Lark");
    await page.waitForTimeout(500);
    assert.deepEqual(await told(), [], "she is in a conversation");
    await page.goBack();
    await look();
    await look();
    assert.deepEqual(await told(), ["Lark needs you."], "only what is new since she left");
    await answer("Fern");
    await look();
    await need("Fern");
    await look();
    assert.deepEqual(await told(), ["Fern needs you."]);
    await close();
  });

  test("Someone already waiting when the page opens is in the line, and isn't said", async () => {
    const { page, look, words, close } = await open({ waiting: "Fern" });
    await look();
    assert.equal(await words(), "Fern needs you");
    assert.deepEqual(await page.evaluate(() => told), []);
    await close();
  });

  test("The line doesn't change who it leads to under a finger", async () => {
    const { page, line, look, need, answer, words, close } = await open();
    await need("Fern");
    await look();
    await need("Rook");
    await look();
    const box = await line.boundingBox(), cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 60, y: box.y + 20 }] });
    await answer("Fern");
    await look();
    assert.equal(await words(), "Fern needs you, and 1 more");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await page.waitForFunction(() => document.querySelector("#needLine").textContent.includes("Rook"), null, { timeout: 2000 });
    await close();
  });

  test("Jumps is today's list, with no line, and the made-up singers carry over", async () => {
    const { page, line, look, need, order, close } = await open();
    await look();
    const names = await order();
    await need("Fern");
    await look();
    assert.deepEqual(await order(), names);
    await page.getByRole("button", { name: "Jumps" }).tap();
    assert.equal(await line.count(), 0);
    assert.equal((await order())[0], "Fern");
    await need("Moss");
    await look();
    assert.deepEqual((await order()).slice(0, 2), ["Moss", "Fern"]);
    assert.equal(await page.getByRole("button", { name: "Jumps" }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "Stays still" }).tap();
    assert.match(await line.innerText(), /and 1 more/);
    await close();
  });

  test("The button she pressed stays put and keeps focus when a singer needs her", async () => {
    const { page, close } = await open();
    const button = await page.locator("#tryNeed").elementHandle();
    await button.focus();
    await button.tap();
    await page.locator("#needLine.waiting").waitFor();
    assert.equal(await button.evaluate((el) => el.isConnected && document.activeElement === el), true);
    assert.equal(await button.innerText(), "Someone needs you");
    // She may have left and come back while waiting.
    await button.tap();
    await page.evaluate(() => go("?view=live&agent=" + madeUp.agents[0].address));
    await page.waitForTimeout(200);
    await page.goBack();
    await page.waitForFunction(() => document.querySelector("#tryNeed")?.textContent === "Someone needs you");
    await close();
  });

  test("One button makes singers need her a few seconds later, then answers everyone", async () => {
    const { page, look, words, close } = await open({ width: 320, size: 30 });
    const button = page.locator("#tryNeed");
    for (const expected of ["Fern needs you", "Fern needs you, and 1 more", "Fern needs you, and 2 more"]) {
      await button.tap();
      await page.waitForFunction((text) => document.querySelector("#needLine").innerText.replace(/\s+/g, " ").trim() === text, expected, { timeout: 12000 });
    }
    assert.equal(await button.innerText(), "Everyone is answered");
    await button.tap();
    await look();
    assert.equal(await words(), "Nobody needs you");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await close();
  });
});
