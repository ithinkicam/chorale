// The Playroom, from the bar at the bottom of the page and back again, in
// Chrome. The singers are made up, and the answers are the pages as built.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { groups } from "../../../../playroom/list.js";
import { playroom } from "../../../../playroom/places.js";
import { cast } from "../../../../shared/choir/cast.js";
import { portrait } from "../../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../../shared/choir/svg.js";
import { dyes } from "../../../../shared/choir/themes.js";

const built = (file) => readFile(new URL("../../../../artifacts/phone/" + file, import.meta.url));
const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const items = groups.flatMap((group) => group.items);
const rules = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
const base = "https://chorale.test/chorale/";

async function open(path, { width = 390, height = 760, size = 20, still = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: still ? "reduce" : "no-preference" });
  const page = await context.newPage(), errors = [], lost = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((size) => {
    try {
      if (size !== "none") localStorage.setItem("choraleSize", size);
    } catch {}
  }, String(size));
  await page.route("**", async (route) => {
    const at = new URL(route.request().url()).pathname.replace("/chorale/", "");
    const [, name, inside] = /^previews\/([a-z-]*)(\/page)?$/.exec(at) ?? [];
    if (at === "") return route.fulfill({ contentType: "text/html; charset=utf-8", body: await built("index.html") });
    if (at === "api/agents") return route.fulfill({ json: { agents: [{ address: "t2", name: "Wren", face: null, status: "working", where: "" }], queue: { counts: {}, unsent: [], problem: "" } } });
    if (at === "api/room") return route.fulfill({ json: { notes: [], more: false } });
    if (at.startsWith("api/")) return route.fulfill({ status: 404 });
    if (name === undefined) return at.startsWith("previews/") && lost.push(at), route.fulfill({ status: 404 });
    const policy = (inside ? "sandbox allow-scripts allow-forms; frame-ancestors 'self'" : "frame-src 'self'; frame-ancestors 'none'") + "; " + rules;
    return route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "Content-Security-Policy": policy }, body: await built("previews/" + (inside ? name + ".page" : name || "index") + ".html") });
  });
  await page.goto(base + path);
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual([errors, lost], [[], []]);
    await context.close();
  };
  return { page, close, bar: page.getByRole("navigation", { name: "Main" }) };
}
const sizes = [[390, 20], [390, 30], [320, 20], [320, 30]];

describe("The Playroom", { concurrency: 4, timeout: 60000 }, () => {
  test("The bar has three rooms in every one of them, at every size, with nothing cut off", async () => {
    await Promise.all(sizes.map(async ([width, size]) => {
      for (const [path, here] of [["", "Agents"], ["?view=room", "Green Room"], ["previews/", playroom]]) {
        const { page, close, bar } = await open(path, { width, size, height: 640 });
        const links = bar.getByRole("link");
        assert.deepEqual(await links.allInnerTexts(), ["Agents", "Green Room", playroom]);
        assert.deepEqual(await bar.locator("[aria-current=page]").allInnerTexts(), [here]);
        for (const link of await links.all()) {
          const box = await link.boundingBox();
          assert.ok(box.height >= 44 && box.width >= 44, here);
          assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 640, here + " fits at " + width);
          assert.equal(await link.evaluate((el) => {
            const words = document.createRange();
            words.selectNodeContents(el);
            const [out, inside] = [el.getBoundingClientRect(), words.getBoundingClientRect()];
            return inside.left >= out.left && inside.right <= out.right && el.scrollWidth <= el.clientWidth;
          }), true, "words fit in " + here + " at " + width + " and " + size);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await close();
      }
    }));
  });

  test("From the list of agents she can go to the Playroom, into something, back to it, and home", async () => {
    const { page, close, bar } = await open("");
    await page.getByText("Wren").waitFor();
    await bar.getByRole("link", { name: playroom }).tap();
    await page.getByRole("heading", { level: 1, name: playroom }).waitFor();
    const last = items.at(-1);
    await page.getByRole("link", { name: last.title }).tap();
    await page.locator("iframe").waitFor();
    await page.getByRole("link", { name: playroom }).tap();
    const card = page.getByRole("link", { name: last.title });
    await card.waitFor();
    await page.waitForTimeout(200);
    const box = await card.boundingBox();
    assert.ok(box.y >= 0 && box.y < 700, "it comes back to where she was");
    await bar.getByRole("link", { name: "Green Room" }).tap();
    await page.getByRole("heading", { level: 1, name: "Green Room" }).waitFor();
    await close();
  });

  test("Swiping back to the Playroom lands where she was, however she had come to it", async () => {
    await Promise.all(sizes.map(async ([width, size]) => {
      const { page, close, bar } = await open("previews/", { width, size });
      const main = page.getByRole("main"), place = () => main.evaluate((el) => el.scrollTop);
      const leave = async (link, arrived) => {
        await link.scrollIntoViewIfNeeded();
        const before = await place();
        await link.tap();
        await arrived.waitFor();
        await page.goBack();
        await page.getByRole("heading", { level: 1, name: playroom }).waitFor({ state: "attached" });
        await page.waitForTimeout(200);
        assert.ok(Math.abs((await place()) - before) <= 2, `back to ${before}, not ${await place()}, at ${width} and ${size}`);
        return before;
      };
      const card = (n) => page.getByRole("link", { name: items.at(n).title, exact: true }), frame = page.locator("iframe");
      assert.ok((await leave(card(-1), frame)) > 500);
      // The way back by its link puts a card's name in the address, which must not win later.
      await card(-1).tap();
      await frame.waitFor();
      await page.getByRole("link", { name: playroom }).tap();
      await card(3).waitFor();
      await leave(card(3), frame);
      await main.evaluate((el) => el.scrollTo(0, 700));
      await leave(bar.getByRole("link", { name: "Green Room" }), page.getByRole("heading", { level: 1, name: "Green Room" }));
      // An alert takes the page elsewhere without a link being tapped.
      await main.evaluate((el) => el.scrollTo(0, 900));
      const before = await place();
      await page.goto(base + "?view=room");
      await page.goBack();
      await card(3).waitFor();
      await page.waitForTimeout(200);
      assert.ok(Math.abs((await place()) - before) <= 2, `back from an alert to ${before}, not ${await place()}`);
      await close();
    }));
  });

  test("The Playroom groups sketches without asking for decisions and follows her text size", async () => {
    for (const [width, size] of sizes) {
      const { page, close } = await open("previews/", { width, size });
      assert.deepEqual(await page.getByRole("heading", { level: 2 }).allInnerTexts(), groups.map((group) => group.title));
      assert.deepEqual(await page.getByRole("heading", { level: 3 }).allInnerTexts(), items.filter(item=>!["new-reply","list-line","coming-back"].includes(item.name)).map(item => item.title));
      assert.doesNotMatch(await page.locator("main").innerText(), /waiting for your answer|tell any singer/i);
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), size + "px");
      assert.equal(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
      assert.equal(await page.locator("main img:not([alt=''])").count(), 0, "pictures are for looks, and stay silent");
      for (const link of await page.locator("main a").all()) assert.ok((await link.boundingBox()).height >= 44);
      await close();
    }
  });

  /** Every piece of text on show in a preview, with its size, and any that is cut off. */
  const words = async (name, size) => {
    const { page, close } = await open("previews/" + name, { width: 320, height: 640, size });
    const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
    await frame.locator("h1, h2, button").first().waitFor();
    await page.waitForTimeout(300);
    const found = await frame.evaluate(() => {
      const sizes = {}, cut = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        const el = node.parentElement, text = node.data.trim(), range = document.createRange();
        range.selectNodeContents(node);
        const boxes = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
        if (!text || !boxes.length || el.closest("script, style, option") || getComputedStyle(el).clipPath !== "none") continue;
        sizes[text] = parseFloat(getComputedStyle(el).fontSize);
        if (boxes.some((box) => box.left < -1 || box.right > innerWidth + 1)) cut.push(text);
        // A box that hides what doesn't fit, and doesn't scroll, can cut a line in half.
        for (let box = el; box !== document.body; box = box.parentElement) {
          const over = getComputedStyle(box).overflowY;
          if (/auto|scroll/.test(over)) break;
          if (!/hidden|clip/.test(over)) continue;
          const { top, bottom } = box.getBoundingClientRect();
          if (boxes.some((line) => line.top < top - 1 || line.bottom > bottom + 1)) cut.push("in a box: " + text);
        }
      }
      for (const el of document.querySelectorAll("button, select, label")) {
        const around = el.parentElement, room = around.getBoundingClientRect().right - parseFloat(getComputedStyle(around).paddingRight);
        if (el.getClientRects().length && el.getBoundingClientRect().right > room + 1) cut.push("past its column: " + (el.id || el.innerText));
      }
      const pen = document.createElement("canvas").getContext("2d");
      for (const menu of document.querySelectorAll("select")) {
        const style = getComputedStyle(menu), arrow = 16;
        pen.font = style.font;
        const room = menu.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - arrow;
        for (const { text } of menu.options) if (menu.getClientRects().length && pen.measureText(text).width > room) cut.push("in a menu: " + text);
      }
      for (const el of document.querySelectorAll("button, select, label, summary"))
        if (el.getClientRects().length && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline") cut.push(el.id || el.innerText);
      return { sizes, cut, sideways: document.documentElement.scrollWidth > innerWidth };
    });
    await close();
    return found;
  };

  // The live page keeps the word on its back button at one size, and Just words copies it.
  const steady = { "just-words": ["Agents"] };

  test("Everything in the Playroom opens at her text size, and still fits a narrow phone", async (t) => {
    for (let i = 0; i < items.length; i += 4)
      await Promise.all(items.slice(i, i + 4).map(({ name }) => t.test(name, async () => {
        const [plain, large] = [await words(name, "none"), await words(name, 30)];
        const shared = Object.keys(plain.sizes).filter((text) => text in large.sizes);
        assert.ok(shared.length > 2);
        assert.deepEqual(shared.filter((text) => large.sizes[text] <= plain.sizes[text] && !steady[name]?.includes(text)), [], "didn’t grow");
        assert.ok(Math.max(...Object.values(large.sizes)) >= 30);
        assert.deepEqual([large.cut, large.sideways], [[], false], "cut off");
      })));
  });

  test("A preview takes only one of the five sizes from the page around it", async () => {
    const { page, close } = await open("previews/reactions", { size: 26 });
    const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
    await frame.locator("h1").waitFor();
    assert.equal(await frame.evaluate(() => name + getComputedStyle(document.body).fontSize), "2626px");
    await page.locator("iframe").evaluate((frame) => {
      const other = frame.cloneNode();
      other.name = "31";
      frame.replaceWith(other);
    });
    const told = await (await page.locator("iframe").elementHandle()).contentFrame();
    await told.locator("h1").waitFor();
    assert.deepEqual(await told.evaluate(() => [name, getComputedStyle(document.body).fontSize]), ["31", "20px"]);
    await close();
    for (const size of ["31", "30px", "0"]) {
      const odd = await open("previews/reactions", { size });
      const inner = await (await odd.page.locator("iframe").elementHandle()).contentFrame();
      await inner.locator("h1").waitFor();
      assert.deepEqual(await inner.evaluate(() => [name, getComputedStyle(document.body).fontSize]), ["", "20px"]);
      await odd.close();
    }
  });

  test("The things to play with keep still under reduced motion", async () => {
    await Promise.all(groups[0].items.map(async ({ name }) => {
      const { page, close } = await open("previews/" + name, { still: true });
      const frame = page.frameLocator("iframe");
      await frame.locator("button").first().waitFor();
      await page.waitForTimeout(300);
      const before = await page.screenshot();
      await page.waitForTimeout(1500);
      assert.equal(before.equals(await page.screenshot()), true, name);
      await close();
    }));
  });

  test("The pictures on the Playroom's cards show real singers in their own programs' hats", async () => {
    const hats = { Agnes: "claude", June: "codex", Kit: "claude" };
    const page = String(await built("previews/index.html"));
    const real = items.filter(({ face }) => hats[face.name]);
    assert.deepEqual(new Set(real.map(({ face }) => face.name)), new Set(Object.keys(hats)));
    for (const { name, face: { robe, ...look } } of real) {
      const person = { ...cast().find((singer) => singer.name === look.name), ...look, hood: hats[look.name] };
      const svg = portraitSvg(portrait(person, robe ? { robe: dyes[robe] } : {}));
      assert.ok(page.split(`<li id="${name}">`)[1].split("</li>")[0].includes(Buffer.from(svg).toString("base64")), name);
    }
  });

  test("Everything new fits a narrow phone, sideways too", async () => {
    await Promise.all(groups[0].items.map(async ({ name }) => {
      const { page, close } = await open("previews/" + name, { width: 320, height: 640 });
      const frame = page.frames().find((f) => f.url().endsWith("/page")) ?? page.mainFrame().childFrames()[0];
      await frame.locator("button").first().waitFor();
      assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
      await close();
    }));
  });
});
