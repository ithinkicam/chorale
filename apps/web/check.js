import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { parseView } from "./src/app/preview/view-spec.ts";

const root = fileURLToPath(new URL(".", import.meta.url));
const engine = process.env.WEB_BROWSER ?? "chromium";
// Screenshots on record are Chromium’s. Other engines write to a throwaway folder.
const shots = fileURLToPath(new URL(engine === "chromium" ? "../../docs/experiments/react-shadcn/" : "dist/shots-" + engine + "/", import.meta.url));
let server, browser, origin;

// A plain static server, as the phone server would be: one public path, built files only, the shell for anything else.
const base = "/chorale/react/";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
function serve(req, res) {
  const path = new URL(req.url, "http://web").pathname;
  if (path === "/chorale/check-access") return res.writeHead(200).end("ok");
  // The phone server has the Home Screen file, which WebKit asks for on every page.
  if (path === "/chorale/manifest.webmanifest") return res.writeHead(200, { "Content-Type": "application/manifest+json" }).end("{}");
  if (!path.startsWith(base)) return res.writeHead(404).end();
  let file = join(root, "dist/client", normalize(path.slice(base.length)));
  if (!extname(file)) file = join(root, "dist/client/index.html");
  try {
    const body = readFileSync(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}

before(async () => {
  mkdirSync(shots, { recursive: true });
  server = createServer(serve);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

/** A fresh page that records everything it asks for and every error it logs. */
async function open(width = 390, height = 740, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, ...options });
  const page = await context.newPage();
  const asked = [], errors = [];
  page.on("request", (request) => asked.push(request.url()));
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(origin + base + "preview");
  await page.getByRole("status").getByText("At the latest").waitFor();
  return { page, context, asked, errors };
}

const viewport = (page) => page.getByRole("region", { name: "Conversation with Fern" });
const top = (page) => viewport(page).evaluate((el) => el.scrollTop);
const gap = (page) => viewport(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
const settle = (page) => page.waitForTimeout(500);
const reply = (page) => page.getByRole("button", { name: "Fern replies" }).click();
const readEarlier = async (page) => {
  await viewport(page).hover();
  await page.mouse.wheel(0, -500);
  await settle(page);
};

test("the view vocabulary refuses anything it doesn’t know", () => {
  const good = { version: 1, by: "Fern", title: "T", blocks: [{ type: "text", text: "hi" }] };
  assert.equal(parseView(good).ok, true);
  for (const bad of [
    null,
    [],
    { ...good, version: 2 },
    { ...good, onClose: "x" },
    { ...good, blocks: [] },
    { ...good, blocks: Array(9).fill(good.blocks[0]) },
    { ...good, blocks: [{ type: "html", html: "<b>" }] },
    { ...good, blocks: [{ type: "constructor" }] },
    { ...good, blocks: [{ type: "__proto__" }] },
    { ...good, blocks: [{ type: "text", text: "hi", href: "https://example.invalid" }] },
    { ...good, blocks: [{ type: "text", text: "x".repeat(401) }] },
    { ...good, blocks: [{ type: "progress", label: "p", value: "50" }] },
    { ...good, blocks: [{ type: "choice", label: "c", options: [1] }] },
  ])
    assert.equal(parseView(bad).ok, false, JSON.stringify(bad));
});

for (const [width, height] of [[320, 640], [390, 740], [1280, 820]]) {
  test(`fits and stays usable at ${width}`, async () => {
    const { page, context, asked, errors } = await open(width, height);
    const fits = async () => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page scrolls sideways");
      const wide = await page.locator("button, textarea, aside, [data-slot=bubble-content]").evaluateAll((all) =>
        all.filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.textContent));
      assert.deepEqual(wide, []);
      // Every view's name is whole, on one line and in sight, with nothing to scroll to.
      const broken = await page.locator("nav[aria-label='Singer views']").evaluateAll((navs) =>
        navs.filter((nav) => nav.checkVisibility()).flatMap((nav) => [
          ...(nav.scrollWidth > nav.clientWidth ? ["the row scrolls sideways"] : []),
          ...[...nav.querySelectorAll("button, span")].filter((el) => el.checkVisibility({ visibilityProperty: true })).flatMap((el) => {
            const words = document.createRange();
            words.selectNodeContents(el);
            const lines = new Set([...words.getClientRects()].filter((box) => box.width > 1).map((box) => Math.round(box.top)));
            return lines.size > 1 ? [`${el.textContent} wraps`] : [];
          }),
        ]));
      assert.deepEqual(broken, []);
    };
    await fits();
    await settle(page);
    assert.ok((await gap(page)) < 2, "opens at the end");
    const small = await page.locator("button, textarea").evaluateAll((all) =>
      all.filter((el) => el.checkVisibility({ opacityProperty: true }) && !el.closest("[inert]"))
        .map((el) => [el.getAttribute("aria-label") ?? el.textContent, el.getBoundingClientRect()])
        .filter(([, box]) => box.width < 43.5 || box.height < 43.5).map(([name]) => name));
    assert.deepEqual(small, [], "touch targets under 44px");
    await page.screenshot({ path: `${shots}conversation-${width}.png` });
    await page.getByRole("button", { name: "Set list", exact: true }).click();
    await page.getByRole("complementary").waitFor();
    await settle(page);
    await fits();
    const room = await viewport(page).evaluate((el) => el.clientHeight);
    assert.ok(room >= 80, `conversation keeps only ${room}px beside the view`);
    await page.screenshot({ path: `${shots}view-${width}.png` });
    assert.deepEqual(errors, []);
    assert.deepEqual(asked.filter((url) => !url.startsWith(origin) && !url.startsWith("data:")), []);
    await context.close();
  });
}

test("a reader who scrolls up is left there, and can return", async () => {
  const { page, context } = await open();
  await reply(page);
  await settle(page);
  assert.ok((await gap(page)) < 2, "follows while at the end");
  await readEarlier(page);
  const before = await top(page);
  await reply(page);
  await settle(page);
  assert.equal(await top(page), before);
  await page.getByRole("status").getByText("1 new line below").waitFor();
  await page.screenshot({ path: `${shots}reading-390.png` });
  await page.getByRole("button", { name: "Scroll to end" }).click();
  await page.getByRole("status").getByText("At the latest").waitFor();
  await settle(page);
  assert.ok((await gap(page)) < 2);
  await context.close();
});

test("bookmarks keep a line or just the selected words, and survive a reload", async () => {
  const { page, context } = await open();
  await page.getByRole("button", { name: /^Bookmark line from Fern: Lullaby, march/ }).click();
  const line = page.locator("[data-message-id='7'] [data-slot=bubble-content]");
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((el) => {
    const text = el.firstChild, at = text.data.indexOf("two tall stools");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + "two tall stools".length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.getByRole("button", { name: "Bookmark selected words from Fern" }).click();
  assert.equal(await page.locator("mark").filter({ hasText: /^two tall stools$/ }).count(), 1);
  await page.screenshot({ path: `${shots}bookmark-390.png` });
  await page.reload();
  await page.getByRole("button", { name: "Bookmarks 2" }).click();
  await readEarlier(page);
  await page.getByRole("region", { name: "Bookmarks" }).getByRole("button", { name: "two tall stools" }).click();
  await settle(page);
  const [box, frame] = await Promise.all([line.boundingBox(), viewport(page).boundingBox()]);
  assert.ok(box.y >= frame.y - 1 && box.y < frame.y + frame.height, "the bookmarked line is in view");
  await context.close();
});

test("selected words stop the conversation moving under them", async () => {
  const { page, context } = await open();
  await page.locator("#nook").waitFor();
  await settle(page);
  const line = page.locator("[data-message-id='9'] [data-slot=bubble-content]");
  const box = await line.boundingBox();
  await page.mouse.move(box.x + 16, box.y + 18);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, box.y + 18, { steps: 8 });
  await page.mouse.up();
  assert.ok((await page.evaluate(() => getSelection().toString())).length > 0);
  const before = await top(page);
  // Pressed without a pointer, so the selection is still there when the reply lands.
  await page.getByRole("button", { name: "Fern replies" }).evaluate((el) => el.click());
  await settle(page);
  assert.equal(await top(page), before);
  await page.getByRole("status").getByText("1 new line below").waitFor();
  // Letting go of the words and jumping back picks up following again.
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.getByRole("button", { name: "Scroll to end" }).click();
  await page.getByRole("status").getByText("At the latest").waitFor();
  await settle(page);
  await reply(page);
  await settle(page);
  assert.ok((await gap(page)) < 2);
  await context.close();
});

test("a view is transient: closing forgets it and leaves the conversation alone", async () => {
  const { page, context } = await open();
  const draft = page.getByRole("textbox");
  await draft.fill("half a thought");
  await readEarlier(page);
  const before = await top(page);
  const opener = page.getByRole("button", { name: "Set list", exact: true });
  await opener.click();
  const view = page.getByRole("complementary");
  await view.getByRole("button", { name: "The march", exact: true }).click();
  await view.getByRole("checkbox", { name: "Blue blanket" }).check();
  await page.keyboard.press("Escape");
  await view.waitFor({ state: "detached" });
  assert.ok(await opener.evaluate((el) => el === document.activeElement), "focus returns to the opener");
  assert.equal(await draft.inputValue(), "half a thought");
  assert.equal(await top(page), before);
  await opener.click();
  assert.equal(await view.getByRole("button", { name: "The march", exact: true }).getAttribute("aria-pressed"), "false");
  assert.equal(await view.getByRole("checkbox", { name: "Blue blanket" }).isChecked(), false);
  // On a phone an open view hides the view buttons, so close before choosing another.
  await view.getByRole("button", { name: "Close view" }).click();
  await page.getByRole("button", { name: "A refused view" }).click();
  await view.getByText("“iframe” isn’t one of the pieces.").waitFor();
  assert.equal(await page.locator("iframe").count(), 0);
  // "disabled" finishes the card's fade-in first, or it's photographed half there.
  await page.screenshot({ path: `${shots}refused-390.png`, animations: "disabled" });
  await context.close();
});

test("works from the keyboard alone", async () => {
  const { page, context } = await open();
  const focused = () => page.evaluate(() => {
    const el = document.activeElement;
    const by = el?.getAttribute("aria-labelledby");
    return el?.getAttribute("aria-label") ?? (by ? document.getElementById(by)?.textContent?.trim() : el?.textContent?.trim());
  });
  const tabTo = async (name) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if ((await focused())?.startsWith(name)) return;
    }
    assert.fail(`Tab never reached ${name}`);
  };
  await tabTo("Set list");
  await page.keyboard.press("Enter");
  assert.equal(await focused(), "Lantern concert, before you choose");
  await tabTo("Lantern song, lights down");
  await page.keyboard.press("Space");
  await tabTo("Two tall stools");
  await page.keyboard.press("Escape");
  await page.getByRole("complementary").waitFor({ state: "detached" });
  assert.equal(await focused(), "Set list");
  // The message box is back and the singer sits down again, which moves the end. Wait for that before scrolling.
  await page.locator("#nook").waitFor();
  await settle(page);
  await tabTo("Conversation with Fern");
  const before = await top(page);
  await page.keyboard.press("PageUp");
  await settle(page);
  assert.ok((await top(page)) < before, "the conversation scrolls by key");
  await tabTo("Bookmark line from");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bookmarks 1" }).waitFor();
  await tabTo("Scroll to end");
  await page.screenshot({ path: `${shots}keyboard-390.png` });
  await page.keyboard.press("Enter");
  await page.getByRole("status").getByText("At the latest").waitFor();
  await context.close();
});

test("reduced motion takes the movement out", async () => {
  for (const [reducedMotion, still] of [["no-preference", false], ["reduce", true]]) {
    const { page, context } = await open(390, 740, { reducedMotion });
    await readEarlier(page);
    const from = await top(page);
    await page.getByRole("button", { name: "Scroll to end" }).click();
    const soon = await gap(page);
    assert.equal(soon < 2, still, `${reducedMotion}: ${soon}px left right after the jump from ${from}`);
    await page.getByRole("button", { name: "Set list", exact: true }).click();
    const name = await page.getByRole("complementary").evaluate((el) => getComputedStyle(el).animationName);
    assert.equal(name, still ? "none" : "arrive");
    await context.close();
  }
});

test("large text still fits at 320", async () => {
  const { page, context } = await open(320, 640);
  await page.addStyleTag({ content: "html { font-size: 36px }" });
  await settle(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // No bar is squeezed until its buttons print over the next one.
  const spilled = await page.locator("header, nav, form").evaluateAll((bars) =>
    bars.flatMap((bar) => {
      const floor = bar.getBoundingClientRect().bottom;
      return [...bar.querySelectorAll("button, textarea")].filter((el) => el.getBoundingClientRect().bottom > floor + 1).map((el) => `${bar.tagName}: ${el.textContent}`);
    }));
  assert.deepEqual(spilled, []);
  await page.screenshot({ path: `${shots}large-text-320.png` });
  const room = await viewport(page).evaluate((el) => el.clientHeight);
  console.log(`large text at 320: conversation height ${room}px`);
  await context.close();
});

test("axe finds nothing in either theme, with a view open", async () => {
  for (const theme of ["Midnight", "Velvet"]) {
    const { page, context } = await open(1280, 820, { reducedMotion: "reduce" });
    if (theme === "Velvet") await page.getByRole("button", { name: "Theme: Midnight" }).click();
    await page.getByRole("button", { name: "Set list", exact: true }).click();
    await page.getByRole("button", { name: "The march", exact: true }).click();
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`), [], theme);
    if (theme === "Velvet") await page.screenshot({ path: `${shots}velvet-1280.png` });
    await context.close();
  }
});

test("the address can name a listed view and nothing else, and Back closes it", async () => {
  const { page, context, errors } = await open();
  await page.getByRole("button", { name: "Lullaby check", exact: true }).click();
  await page.getByRole("complementary").waitFor();
  assert.match(page.url(), /\/chorale\/react\/preview\?view=lullaby$/);
  await page.goBack();
  await page.getByRole("complementary").waitFor({ state: "detached" });
  await page.goto(`${origin}${base}preview?view=set-list`);
  await page.getByRole("complementary").waitFor();
  await page.getByRole("button", { name: "Close view" }).click();
  await page.getByRole("complementary").waitFor({ state: "detached" });
  await page.goto(`${origin}${base}preview?view=<img src=x>`);
  await page.getByRole("status").getByText("At the latest").waitFor();
  assert.equal(await page.getByRole("complementary").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("sent lines and the draft come back after a reload", async () => {
  const { page, context } = await open();
  await page.getByRole("textbox").fill("Bring the lamp");
  await page.getByRole("button", { name: "Send" }).click();
  await reply(page);
  await page.getByRole("textbox").fill("and then");
  await page.reload();
  await page.getByText("Bring the lamp", { exact: true }).waitFor();
  await page.getByText("Pip says a step up works", { exact: false }).waitFor();
  assert.equal(await page.getByRole("textbox").inputValue(), "and then");
  await context.close();
});

test("once loaded it works with the network gone", async () => {
  const { page, context, errors } = await open();
  await context.setOffline(true);
  await reply(page);
  await page.getByText("Pip says a step up works", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Set list", exact: true }).click();
  await page.getByRole("complementary").waitFor();
  assert.deepEqual(errors, []);
  await context.close();
});

const nook = (page) => page.locator("#nook");
const pixels = (page) => nook(page).evaluate((el) => el.toDataURL());
const faces = (page) => page.locator("img[data-face='Fern']").count();
const send = async (page, words) => {
  await page.getByRole("textbox").fill(words);
  await page.getByRole("button", { name: "Send" }).click();
};

for (const [name, width, height] of [["phone", 390, 740], ["narrow", 320, 640], ["desktop", 1280, 820]]) {
  test(`the singer on the ledge covers no control and the end scrolls clear: ${name}`, async () => {
    const { page, context, errors } = await open(width, height);
    await nook(page).waitFor();
    await settle(page);
    assert.equal(await faces(page), 0, "one face: the portraits step aside");
    assert.equal(await nook(page).getAttribute("aria-hidden"), "true");
    assert.equal(await nook(page).evaluate((el) => getComputedStyle(el).pointerEvents), "none");
    const figure = await nook(page).boundingBox();
    for (const control of await page.locator("form button, form textarea").all()) {
      const box = await control.boundingBox();
      // The textarea's thick top border is the ledge their feet hang over.
      const feetLine = figure.y + figure.height;
      const apart = box.x >= figure.x + figure.width || box.y >= figure.y + figure.height || box.y + box.height <= figure.y;
      assert.ok(apart || (await control.evaluate((el) => el.tagName)) === "TEXTAREA" && feetLine - box.y <= 17 * 2, "the figure covers a control");
    }
    const last = await page.locator("[data-message-id='9'] [data-slot=bubble-content]").boundingBox();
    assert.ok(last.y + last.height <= figure.y + 1, "the last words scroll clear of the figure");
    await page.screenshot({ path: `${shots}ledge-${name}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test("the singer looks up once when a send is confirmed, not when it is made or a reply comes", async () => {
  const { page, context } = await open();
  await nook(page).waitFor();
  const rest = await pixels(page);
  await reply(page);
  await page.waitForTimeout(500);
  assert.equal(await nook(page).getAttribute("data-looking"), null);
  await send(page, "Two stools, not three");
  assert.equal(await nook(page).getAttribute("data-looking"), null, "not before Herdr takes it");
  await page.locator("#nook[data-looking]").waitFor();
  await page.waitForTimeout(1000);
  assert.notEqual(await pixels(page), rest);
  await page.screenshot({ path: `${shots}ledge-looking.png` });
  await page.locator("#nook:not([data-looking])").waitFor({ timeout: 4000 });
  assert.equal(await pixels(page), rest);
  await send(page, "And the blanket");
  await page.locator("#nook[data-looking]").waitFor();
  await page.getByRole("textbox").pressSequentially("a");
  assert.equal(await nook(page).getAttribute("data-looking"), null, "typing ends the look");
  assert.equal(await pixels(page), rest);
  await context.close();
});

test("no look with reduced motion or while reading further up", async () => {
  for (const [reducedMotion, up] of [["reduce", false], ["no-preference", true]]) {
    const { page, context } = await open(390, 740, { reducedMotion });
    await nook(page).waitFor();
    if (up) await readEarlier(page);
    await send(page, "Quietly");
    await page.waitForTimeout(700);
    assert.equal(await nook(page).getAttribute("data-looking"), null);
    await context.close();
  }
});

test("nobody sits without room or a box, and the portraits come back", async () => {
  const { page, context } = await open();
  await nook(page).waitFor();
  await readEarlier(page);
  const before = await top(page);
  await page.setViewportSize({ width: 390, height: 360 });
  await nook(page).waitFor({ state: "detached" });
  // The portraits return a render after the figure goes.
  await page.locator("img[data-face='Fern']").first().waitFor();
  await page.setViewportSize({ width: 390, height: 740 });
  await nook(page).waitFor();
  assert.equal(Math.round(await top(page)), Math.round(before), "a reader further up isn't moved");
  await page.getByRole("button", { name: "Set list", exact: true }).click();
  await nook(page).waitFor({ state: "detached" });
  // The portraits return a render after the figure goes.
  await page.locator("img[data-face='Fern']").first().waitFor();
  await page.goto(`${origin}${base}preview?readonly=true`);
  await page.getByText("can’t be written to").waitFor();
  await settle(page);
  assert.equal(await nook(page).count(), 0);
  assert.ok((await faces(page)) > 0);
  await context.close();
});

// Emulation: an iPhone's size, touch and pixel ratio. It can't raise a real keyboard or drag real selection handles.
const iphone = () => {
  const { viewport, ...device } = engines.devices["iPhone 13"];
  return [viewport.width, viewport.height, device];
};
const select = (page, id, words) =>
  page.locator(`[data-message-id='${id}'] [data-slot=bubble-content]`).evaluate((el, words) => {
    const at = el.firstChild.data.indexOf(words);
    const range = document.createRange();
    range.setStart(el.firstChild, at);
    range.setEnd(el.firstChild, at + words.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, words);

test("iPhone size: a tap keeps exactly the selected words, and never words from two messages", async () => {
  const { page, context, errors } = await open(...iphone());
  await page.locator("#nook").waitFor();
  await select(page, "9", "silly one about the goose");
  await page.getByRole("button", { name: "Bookmark selected words from Fern" }).tap();
  assert.equal(await page.locator("mark").textContent(), "silly one about the goose");
  await page.evaluate(() => {
    const words = (id) => document.querySelector(`[data-message-id='${id}'] [data-slot=bubble-content]`).firstChild;
    getSelection().setBaseAndExtent(words("8"), 0, words("9"), 5);
  });
  await settle(page);
  assert.equal(await page.getByRole("button", { name: /Bookmark selected words/ }).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("iPhone size: with the keyboard up the box stays in sight and the reader's place holds", async () => {
  const [width, height, device] = iphone();
  const context = await browser.newContext({ viewport: { width, height }, ...device });
  // Stands in for iOS: the layout stays full height and only the visible part shrinks.
  await context.addInitScript(() => {
    const view = Object.assign(new EventTarget(), { height: 0, offsetTop: 0, scale: 1 });
    Object.defineProperty(view, "height", { get: () => window.keyboardLeaves ?? innerHeight });
    Object.defineProperty(window, "visualViewport", { value: view });
  });
  const page = await context.newPage();
  await page.goto(origin + base + "preview");
  await page.getByRole("status").getByText("At the latest").waitFor();
  const keyboard = async (leaves) => {
    await page.evaluate((leaves) => {
      window.keyboardLeaves = leaves;
      visualViewport.dispatchEvent(new Event("resize"));
    }, leaves);
    await settle(page);
  };
  const seen = height - 320;
  const inSight = async () => {
    for (const control of [page.getByRole("textbox"), page.getByRole("button", { name: "Send" })]) {
      const box = await control.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= seen + 1, `under the keyboard: ${box.y + box.height} of ${seen}`);
    }
  };
  await page.getByRole("textbox").fill("typing with the keyboard up");
  await keyboard(seen);
  await inSight();
  assert.ok((await gap(page)) < 2, "still at the latest");
  await page.screenshot({ path: `${shots}keyboard-up-iphone.png`, clip: { x: 0, y: 0, width, height: seen } });
  await keyboard(undefined);
  await viewport(page).evaluate((el) => {
    el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }));
    el.scrollTop -= 400;
  });
  await settle(page);
  const before = await top(page);
  await keyboard(seen);
  await inSight();
  assert.ok(Math.abs((await top(page)) - before) < 2, "a reader further up isn't moved");
  await keyboard(undefined);
  assert.ok(Math.abs((await top(page)) - before) < 2);
  assert.equal(await page.getByRole("textbox").inputValue(), "typing with the keyboard up");
  await context.close();
});

test("the iPhone scenarios are listed in the demo itself", async () => {
  const { page, context } = await open();
  await page.getByRole("button", { name: "iPhone checks" }).click();
  await page.getByRole("complementary").getByRole("checkbox", { name: "The message box and Send stay above the keyboard" }).waitFor();
  await context.close();
});

for (const [width, big] of [[390, false], [320, true], [1280, false]])
  test(`the preview always says in sight that it is invented, at ${width}${big ? " with 30 pixel text" : ""}`, async () => {
    const { page, context } = await open(width);
    if (big) await page.addStyleTag({ content: "html { font-size: 30px !important }" });
    const label = page.getByText("Invented", { exact: true });
    const inSight = async (where) => {
      await label.scrollIntoViewIfNeeded();
      const { x, y, width: wide, height } = await label.boundingBox();
      assert.ok(x >= 0 && y >= 0 && x + wide <= width && y + height <= 740, where);
    };
    if (!big) assert.ok((await label.boundingBox()).y < 740, "without scrolling");
    await inSight("at the end");
    await readEarlier(page);
    await inSight("further up");
    for (const view of ["set-list", "lullaby"]) {
      await page.goto(`${origin}${base}preview?view=${view}`);
      await page.getByRole("complementary").waitFor();
      await inSight(view);
    }
    await context.close();
  });
