// The singer who sits on the message box and looks up when a message is taken, on the phone page, with made-up singers and a pretend Mac.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { faceSvg } from "../../../../shared/choir/faces.js";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const faceOf = (pose, who = "120000-claude") => `api/faces/${who}-${pose}-603995.svg`;
const lines = (n) => Array.from({ length: n }, (_, i) => ({ by: i % 2 ? "Wren" : "Cami", text: "Line " + i + " about the supper plan, long enough to wrap." }));
const busy = { status: "working", canSend: false, canQueue: true };
let made = 0;
const said = (text, by = "Cami") => ({ id: "s" + ++made, by, text });
const pictures = "artifacts/ledge";
await mkdir(pictures, { recursive: true });

async function open(more = {}, { width = 390, height = 700, size, motion = "no-preference", mobile = true, scale = 2, aloud = false, seated = true } = {}) {
  const world = { name: "Wren", face: faceOf("done"), status: "idle", canSend: true, canQueue: false, draftKey: "one", turns: lines(24).map((turn, i) => ({ ...turn, id: "m" + i })), waiting: [], aside: [], faces: [], ...more };
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: scale, reducedMotion: motion });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  if (aloud) await context.addInitScript(() => localStorage.setItem("choraleAloud", JSON.stringify({ on: true })));
  // Records every step the figure draws.
  await context.addInitScript(() => {
    window.seen = [];
    const wipe = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...at) {
      if (this.canvas.id === "nook") seen.push("step");
      return wipe.apply(this, at);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://chorale.test/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html", "utf8") });
    const wanted = /\/api\/faces\/([\w-]+)\.svg$/.exec(path)?.[1];
    if (wanted) {
      world.faces.push(wanted);
      if (/-idle-/.test(wanted)) await world.resting;
      const svg = world.missing?.test(wanted) ? null : faceSvg(wanted);
      return svg ? route.fulfill({ contentType: "image/svg+xml", body: svg }) : route.fulfill({ status: 404 });
    }
    if (path.endsWith("/api/agents/queue")) {
      const { remove } = request.postDataJSON();
      world.waiting = world.waiting.filter((one) => one.id !== remove);
      return route.fulfill({ json: { ok: true } });
    }
    if (!/\/api\/agents\/t\d$/.test(path)) return route.fulfill({ json: { agents: [] } });
    if (request.method() === "POST") {
      const post = request.postDataJSON();
      if (!post.queue) world.turns = [...world.turns, said(post.text)];
      else world.waiting = [...world.waiting, { id: "k." + ++made, text: post.text, photos: 0 }];
      return route.fulfill({ json: { ok: true, ...(post.queue ? { queued: true } : {}) } });
    }
    const { name, face, status, canSend, canQueue, draftKey, turns, waiting, aside, readOnly } = world;
    return route.fulfill({ json: { readOnly, request:world.request, left:world.left, name, face, status, canSend, canQueue, draftKey, key: "key", turns, address: "t2", app: "claude-code", photos: true, transcript: true, queue: { waiting, aside, received: [], note: "", problem: "" } } });
  });
  await page.goto("https://chorale.test/chorale/?view=live&agent=t2");
  if (world.turns.length) await page.locator("article").last().waitFor();
  else await page.waitForFunction(() => current.key !== null);
  await page.evaluate(() => document.fonts.ready);
  if (seated) await page.locator("#nook").waitFor();
  // Sitting down is the first drawing, and no part of looking up.
  await page.evaluate(() => (window.seen.length = 0));
  const send = async (text = "Shall we start with soup?") => {
    await page.locator("textarea").fill(text);
    await page.locator("#send").click();
    await page.locator("#notice", { hasText: /Sent|Queued/ }).waitFor();
  };
  const seen = () => page.evaluate(() => window.seen);
  const steps = (n) => page.waitForFunction((n) => window.seen.filter((one) => one === "step").length >= n, n);
  const looked = (times = 1) => steps(7 * times);
  return { page, world, send, seen, steps, looked, async close() { assert.deepEqual(errors, []); await context.close(); } };
}
/** Where the figure is, beside everything it must not cover. */
const layout = (page) => page.evaluate(() => {
  const box = (one) => { const { left, top, right, bottom } = one.getBoundingClientRect(); return { left, top, right, bottom }; };
  const words = document.createRange();
  words.selectNodeContents(document.querySelector("#notice"));
  const figure = box(document.querySelector("#nook"));
  // The feet are the only part that hangs below the ledge, so they are measured by themselves.
  const scale = (figure.right - figure.left) / 88, body = { ...figure, bottom: figure.bottom - 17 * scale }, legs = { ...figure, left: figure.left + 33 * scale, right: figure.left + 62 * scale };
  const covers = (a, b) => b.right > b.left && b.bottom > b.top && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const controls = [...document.querySelectorAll("footer button, footer summary, footer #tray img")].filter((one) => one.offsetWidth && getComputedStyle(one).visibility !== "hidden");
  return {
    figure, body, scale, typing: box(document.querySelector("textarea")), foot: box(document.querySelector("footer")),
    last: box([...document.querySelectorAll("article")].at(-1) ?? document.querySelector("header")),
    covered: [...controls.filter((one) => [body, legs].some((part) => covers(part, box(one)))).map((one) => one.id || one.textContent), ...([...words.getClientRects()].some((one) => covers(body, one)) ? ["notice"] : [])],
    wide: document.documentElement.scrollWidth > innerWidth, screen: innerWidth,
  };
});
/** How much of the picture is drawn, as an empty one takes the same room. */
const inked = (page) => page.evaluate(() => {
  const nook = document.querySelector("#nook"), { data } = nook.getContext("2d").getImageData(0, 0, nook.width, nook.height);
  return data.filter((one, i) => i % 4 === 3 && one).length;
});
const still = async (view, words) => {
  await view.page.waitForTimeout(300);
  assert.deepEqual(await view.seen(), [], words);
  assert.equal(await view.page.locator("#nook").count(), 1, words);
};
/** Ends a look part way and checks that nothing else moves. */
const stills = async ({ page, seen }) => {
  await page.waitForTimeout(50);
  const count = (await seen()).length;
  await page.waitForTimeout(700);
  assert.equal((await seen()).length, count, "nothing moves any more");
};
const glances = (page) => page.evaluate(() => {
  window.glanced = 0;
  new MutationObserver(() => window.glanced++).observe(document.querySelector("a.me > img"), { attributeFilter: ["style"] });
});

describe("On the ledge", { concurrency: 3, timeout: 120000 }, () => {
  for (const [name, options] of Object.entries({
    phone: { scale: 3 }, narrow: { width: 320, height: 568 }, "largest text": { size: 30 }, "narrow largest": { width: 320, height: 568, size: 30 }, landscape: { width: 700, height: 360 }, desktop: { width: 1200, height: 800, mobile: false, scale: 1 },
  }))
    test(`The singer sits on the message box, looks up once and stays, covering nothing: ${name}`, async () => {
      const view = await open({}, options), { page, seen, looked, steps, send } = view;
      assert.ok((await inked(page)) > 1500, "somebody is there before anything happens");
      const before = await layout(page), dots = before.scale * (options.scale ?? 2);
      assert.ok(Math.abs(dots - Math.round(dots)) < 0.01 && dots >= 1, "in whole pixels of the screen: " + dots);
      assert.ok(Math.abs(before.body.bottom - before.typing.top) <= 2, "sits on the box: " + JSON.stringify(before));
      assert.ok(before.figure.left >= before.typing.left, "nowhere but on the box");
      assert.ok(before.last.bottom <= before.figure.top, "the last words are clear: " + JSON.stringify(before));
      assert.deepEqual([before.covered, before.wide], [[], false]);
      await page.screenshot({ path: `${pictures}/${name.replace(" ", "-")}.png` });
      await send();
      await steps(4);
      const during = await layout(page);
      await page.screenshot({ path: `${pictures}/${name.replace(" ", "-")}-look.png` });
      assert.deepEqual([during.covered, during.wide], [[], false], "beside Sent.");
      assert.ok(during.last.bottom <= during.figure.top);
      assert.deepEqual([during.figure.left, during.figure.top], [before.figure.left, before.figure.top], "nobody hops");
      await looked();
      await page.waitForTimeout(400);
      assert.equal((await seen()).length, 7, "once, and back to the page");
      assert.equal(await page.locator("#nook").count(), 1);
      await view.close();
    });

  test("The singer has one face, and Cami keeps hers", async () => {
    const view = await open(), { page } = view;
    const faces = () => page.evaluate(() => ["a.me > .avatar", ".by:not(.Cami) .avatar", ".by.Cami .avatar"].map((one) => [...document.querySelectorAll(one)].some((el) => el.offsetWidth)));
    assert.deepEqual(await faces(), [false, false, true]);
    assert.equal(await page.locator("h1").innerText(), "Wren");
    assert.ok((await page.locator("a.me").boundingBox()).height >= 44, "the name is still easy to tap");
    await plain(page);
    assert.equal(await page.locator("#nook").count(), 0);
    assert.deepEqual(await faces(), [false, false, false]);
    await page.locator("#wordsOnly").tap();
    await page.locator("#nook").waitFor();
    assert.deepEqual(await faces(), [false, false, true]);
    Object.assign(view.world, { readOnly: true });
    await look(page);
    assert.equal(await page.locator("#nook").count(), 0, "there is no box to sit on");
    assert.deepEqual(await faces(), [true, true, true]);
    await view.close();
  });

  test("Words pass behind the singer, and scrolling to the end brings them clear", async () => {
    const view = await open(), { page } = view, main = page.locator("main");
    await main.evaluate((el) => (el.scrollTop -= 230));
    await page.locator("#latest").waitFor();
    assert.deepEqual((await layout(page)).covered, [], "Latest is beside them");
    assert.ok((await layout(page)).last.bottom > (await layout(page)).figure.top);
    await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await page.locator("#latest").waitFor({ state: "hidden" });
    assert.ok((await layout(page)).last.bottom <= (await layout(page)).figure.top);
    await view.close();
  });

  for (const [what, prepare] of Object.entries({ "she is caught up": () => {}, "she is reading further up": (page) => page.evaluate(() => (document.querySelector("main").scrollTop -= 400)) }))
    test(`A picture that comes late moves nothing she is reading when ${what}`, async () => {
      let arrive;
      const view = await open({ resting: new Promise((done) => (arrive = done)) }, { seated: false }), { page } = view;
      assert.equal(await page.locator("a.me > img").isVisible(), true, "until then the portrait stands in");
      await prepare(page);
      await page.waitForTimeout(100);
      // The first message showing whole keeps its place, or the end stays the end.
      const at = () => page.evaluate(() => {
        const main = document.querySelector("main"), top = main.getBoundingClientRect().top;
        window.kept ??= [...document.querySelectorAll("article p")].find((el) => el.getBoundingClientRect().top >= top);
        return current.follow ? main.scrollHeight - main.clientHeight - main.scrollTop : window.kept.getBoundingClientRect().top;
      });
      const before = await at();
      arrive();
      await page.locator("#nook").waitFor();
      assert.ok((await inked(page)) > 1500);
      assert.ok(Math.abs((await at()) - before) < 3, before + " became " + (await at()));
      await view.close();
    });

  test("Whatever is above the box, the singer sits over it and covers no control", async () => {
    const request = { id: "a".repeat(32), heading: "Permission", text: "Read this file?", choices: ["Allow", "Cancel"] };
    for (const [what, more, act, options] of [
      ["Read", {}, null, { aloud: true }],
      ["a waiting list", { ...busy, waiting: [{ id: "k.1", text: "And bread?", photos: 0 }] }],
      ["a request", { status: "blocked", request }],
      ["a photo", {}, async (page) => { await page.locator("#files").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: await page.screenshot() }); await page.locator("#tray img").waitFor(); }],
      ["long words", {}, (page) => page.evaluate(() => { current.notice = "Send not confirmed. Your draft is kept. Check the conversation before sending again. ".repeat(2); repaint(current); })],
    ]) {
      const view = await open(more, { height: 844, ...options }), { page } = view;
      await act?.(page);
      const { body, foot, covered, last, figure, wide } = await layout(page);
      await page.screenshot({ path: `${pictures}/over-${what.replace(/ /g, "-")}.png` });
      assert.deepEqual([covered, wide], [[], false], what);
      assert.ok(Math.abs(body.bottom - foot.top) <= 2, what + ": on the rule above it");
      assert.ok(last.bottom <= figure.top, what);
      await view.close();
    }
  });

  test("A button that floats at the right of the ledge doesn't make the singer hop", async () => {
    const view = await open(), { page } = view, before = await layout(page);
    await page.evaluate(() => {
      const button = Object.assign(document.createElement("button"), { textContent: "Keep" });
      button.style.cssText = "position:absolute;right:12px;bottom:calc(100% + 6px);width:48px;height:48px";
      document.querySelector("footer").prepend(button);
      repaint(current);
    });
    assert.deepEqual(await layout(page), before);
    await view.close();
  });

  test("The singer stays put while she writes, and a long draft never runs under their feet", async () => {
    const view = await open(), { page } = view, box = page.locator("textarea");
    await box.tap();
    await box.pressSequentially("Soup");
    await still(view, "writing");
    await box.fill("A long draft that wraps. ".repeat(40));
    const { figure, body, typing } = await layout(page);
    assert.ok(Math.abs(body.bottom - typing.top) <= 2, "the box grew and they rose with it");
    const [border, height, wanted] = await box.evaluate((el) => [el.clientTop, el.clientHeight, el.scrollHeight]);
    assert.ok(wanted > height, "the draft scrolls");
    assert.ok(typing.top + border >= figure.bottom - 5, "its words start below the feet");
    await view.close();
  });

  test("With hardly any room for the conversation, the singer leaves it to the words", async () => {
    const view = await open(), { page } = view;
    await page.setViewportSize({ width: 390, height: 250 });
    await page.locator("#nook").waitFor({ state: "detached" });
    assert.equal(await page.locator("a.me > img").isVisible(), true);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.locator("#nook").waitFor();
    assert.ok((await inked(page)) > 1500);
    await view.close();
  });

  test("The singer goes on looking when a reply comes and the status changes", async () => {
    const view = await open(), { page, world, seen, send, steps, looked } = view;
    await send();
    await steps(3);
    Object.assign(world, { ...busy, face: faceOf("working"), turns: [...world.turns, said("Soup it is.", "Wren")] });
    await look(page);
    await page.getByText("Soup it is.").waitFor();
    const { figure, last } = await layout(page);
    assert.ok(figure.top >= last.bottom);
    await looked();
    assert.equal((await seen()).length, 7);
    await view.close();
  });

  const hide = (page) => page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  for (const [what, act, there = 1] of [
    ["she types", ({ page }) => page.locator("textarea").pressSequentially("A")],
    ["she reads back", ({ page }) => page.evaluate(() => (document.querySelector("main").scrollTop -= 200))],
    ["she opens Settings", ({ page }) => page.evaluate(() => { document.querySelector(".aa").click(); repaint(current); })],
    ["she leaves", ({ page }) => page.evaluate(() => go("?view=agents")), 0],
    ["the page is hidden", ({ page }) => hide(page)],
    ["motion is turned off", ({ page }) => page.emulateMedia({ reducedMotion: "reduce" })],
    ["someone else takes that terminal", ({ page, world }) => (Object.assign(world, { name: "Rook", draftKey: "two", face: faceOf("idle", "450000-codex"), turns: [said("Hello."), said("Good evening.", "Rook")] }), look(page))],
    ["the room runs out", ({ page }) => page.setViewportSize({ width: 390, height: 250 }), 0],
  ])
    test(`The singer stops looking at once when ${what}`, async () => {
      const view = await open();
      const picture = () => view.page.locator("#nook").evaluate((el) => el.toDataURL());
      const first = await picture();
      await view.send();
      await view.steps(3);
      await act(view);
      if (what === "someone else takes that terminal") {
        await view.page.waitForTimeout(500);
        assert.equal(await view.page.locator("h1").innerText(), "Rook");
        assert.notEqual(await picture(), first, "Rook sits there now");
      }
      await stills(view);
      assert.equal(await view.page.locator("#nook").count(), there);
      if (what === "she types") assert.equal(await view.page.locator("textarea").inputValue(), "A");
      await view.close();
    });

  test("A second message starts one new look, never two at once", async () => {
    const view = await open();
    await view.send();
    await view.steps(3);
    // Writing ends the first, with one drawing of the singer at rest.
    await view.send("And bread?");
    await view.page.waitForTimeout(3000);
    const count = (await view.seen()).length;
    assert.ok(count >= 11 && count <= 14, String(count));
    assert.equal(await view.page.locator("#nook").count(), 1);
    await view.close();
  });

  test("The singer sits still with reduced motion, for a queued message, or while she reads further up", async () => {
    const calm = await open({}, { motion: "reduce" });
    await calm.send();
    await still(calm, "reduced motion");
    await calm.close();
    const queued = await open(busy);
    await queued.send();
    await still(queued, "queued");
    await queued.close();
    const back = await open();
    await back.page.evaluate(() => (document.querySelector("main").scrollTop = 0));
    await back.page.waitForFunction(() => !current.follow);
    await back.send();
    await still(back, "reading back");
    await back.close();
  });

  test("With no room, no resting picture or a face it can't draw, the portrait looks up instead", async () => {
    for (const [more, options] of [[{ missing: /-idle-/ }], [{ face: "api/faces/wren.svg", missing: /none/ }], [{}, { height: 250 }]]) {
      const view = await open(more, { ...options, seated: false }), { page } = view;
      if (more.face) {
        // A portrait from somewhere else has no resting picture to sit there.
        assert.equal(await page.locator("#nook").count(), 0);
        assert.equal(await page.locator("a.me > .avatar").isVisible(), true);
        await view.close();
        continue;
      }
      await page.waitForTimeout(200);
      assert.equal(await page.locator("#nook").count(), 0);
      assert.equal(await page.locator("a.me > img").isVisible(), true);
      await glances(page);
      await page.evaluate(() => (window.seen.length = 0));
      await view.send();
      await page.waitForFunction(() => window.glanced > 0);
      assert.deepEqual(await view.seen(), []);
      await view.close();
    }
  });

  test("The figure is silent, takes no taps, and asks for its picture once", async () => {
    const view = await open(), { page, world } = view;
    await view.send();
    await view.looked();
    await look(page);
    assert.equal(world.faces.filter((one) => one === "120000-claude-idle-603995").length, 1);
    const { figure } = await layout(page);
    assert.deepEqual(await page.evaluate(([x, y]) => [document.querySelector("#nook").getAttribute("aria-hidden"), document.elementFromPoint(x, y).id === "nook"], [figure.left + 44, figure.top + 50]), ["true", false]);
    await view.close();
  });

  test("With reading aloud on, the Read button waits until the singer has looked", async () => {
    const view = await open({}, { aloud: true }), { page } = view, read = page.locator("#read");
    await read.waitFor();
    await page.locator("textarea").tap();
    await read.waitFor({ state: "hidden" });
    await view.send();
    await view.steps(4);
    assert.equal(await read.isVisible(), false);
    await view.looked();
    // The box has to be left before Read shows, as ever.
    await page.evaluate(() => document.activeElement.blur());
    await read.waitFor();
    assert.deepEqual((await layout(page)).covered, []);
    await view.close();
  });
});

const look = (page) => page.evaluate(async () => { while (current.polling) await new Promise((r) => setTimeout(r, 10)); await poll(current); });
/** The Mac hands over what was waiting, and it shows in the singer's own conversation. */
const deliver = (world, words = "Shall we start with soup?") => Object.assign(world, { waiting: [], turns: [...world.turns, said(words)] });
const once = async (view, words) => {
  await view.looked();
  await look(view.page);
  await view.page.waitForTimeout(300);
  assert.equal((await view.seen()).length, 7, words);
};

describe("A queued message and the ledge", { concurrency: 3, timeout: 60000 }, () => {
  test("A queued message has the singer look up when it reaches them, once", async () => {
    const view = await open(busy), { page, world } = view;
    await view.send();
    await look(page);
    await still(view, "still waiting");
    deliver(world);
    await look(page);
    await view.steps(4);
    assert.equal(await page.locator("#notice").textContent(), "Sent.");
    const { figure, last } = await layout(page);
    assert.ok(figure.top >= last.bottom);
    await once(view);
    await view.close();
  });

  test("A queued message is noticed whichever the Mac tells of first, the list or the conversation", async () => {
    for (const first of ["list", "conversation"]) {
      const view = await open(busy), { page, world } = view;
      await view.send();
      await look(page);
      if (first === "list") world.waiting = [];
      else world.turns = [...world.turns, said("Shall we start with soup?")];
      await look(page);
      await still(view, "only half told: " + first);
      if (first === "list") world.turns = [...world.turns, said("Shall we start with soup?")];
      else world.waiting = [];
      await look(page);
      await view.steps(3);
      await view.close();
    }
  });

  test("A queued message is still noticed after a long turn has pushed the older messages off the page", async () => {
    const view = await open(busy), { page, world } = view;
    await view.send();
    await look(page);
    world.turns = lines(40).map(({ text }) => said(text, "Wren"));
    deliver(world);
    await look(page);
    await view.steps(3);
    await view.close();
  });

  test("Of two queued messages with the same words, one that is removed elsewhere gets no look", async () => {
    const view = await open(busy), { page, world } = view;
    await view.send("Yes");
    await view.send("Yes");
    await look(page);
    Object.assign(world, { waiting: world.waiting.slice(1), turns: [...world.turns, said("Yes")] });
    await look(page);
    await view.looked();
    world.waiting = [];
    await look(page);
    await once(view, "the first one's words don't count again");
    await view.close();
  });

  test("Two queued messages with the same words each get a look when they arrive", async () => {
    const view = await open(busy), { page, world } = view;
    await view.send("Yes");
    await view.send("Yes");
    await look(page);
    Object.assign(world, { waiting: world.waiting.slice(1), turns: [...world.turns, said("Yes")] });
    await look(page);
    await view.looked();
    assert.equal(await page.locator("#notice").textContent(), "Queued.", "one still waits");
    deliver(world, "Yes");
    await look(page);
    await view.looked(2);
    await view.close();
  });

  test("A queued message she removes and sends again gets one look", async () => {
    const view = await open(busy), { page, world } = view;
    await view.send("Yes");
    await look(page);
    await page.evaluate(() => changeQueue(current, "remove", current.queue.waiting[0]));
    Object.assign(world, { status: "idle", canSend: true, canQueue: false });
    await look(page);
    await view.send("Yes");
    await once(view);
    await view.close();
  });

  test("A queued message is noticed in a conversation that was empty", async () => {
    const view = await open({ ...busy, turns: [] }), { page, world } = view;
    await view.send();
    await look(page);
    deliver(world);
    await look(page);
    await view.steps(3);
    await view.close();
  });

  for (const [what, act] of Object.entries({
    "it was removed on another device": (view) => (view.world.waiting = []),
    "it was set aside unsent": ({ world }) => Object.assign(world, { aside: world.waiting, waiting: [] }),
    "she is writing another": async ({ page, world }) => { await page.locator("textarea").fill("And bread"); deliver(world); },
    "she is reading further up": async ({ page, world }) => { await page.evaluate(() => (document.querySelector("main").scrollTop = 0)); await page.waitForFunction(() => !current.follow); deliver(world); },
    "the page was away when it went": async ({ page, world }) => { deliver(world); await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 60000; }); },
    "motion is reduced": async ({ page, world }) => { await page.emulateMedia({ reducedMotion: "reduce" }); deliver(world); },
  }))
    test(`The singer sits still for a queued message when ${what}`, async () => {
      const view = await open({ ...busy, turns: [said("Shall we start with soup?"), said("Not yet.", "Wren")].concat(lines(24).map((turn, i) => ({ ...turn, id: "m" + i }))) });
      await view.send();
      await look(view.page);
      await act(view);
      await look(view.page);
      await still(view, what);
      await view.close();
    });
});

for (const motion of ["no-preference","reduce"]) {
  test("The bookmark reader settles beside the name with motion set to " + motion, async () => {
    const left = {line:"The first proof is ready.",next:"Check the last page.",progress:"ended",at:Date.now()};
    const {page,close} = await open({left},{motion});
    await page.getByRole("button",{name:"Where we left off"}).tap();
    const drawing = page.locator("#noteTitle canvas");
    await page.waitForFunction(() => document.querySelector("#noteTitle canvas")?.getContext("2d").getImageData(0,0,50,42).data.some(Boolean));
    const initial = await drawing.evaluate(el=>el.toDataURL());
    if (motion === "no-preference") {
      await page.waitForFunction(first=>document.querySelector("#noteTitle canvas").toDataURL()!==first,initial);
      await page.screenshot({path:"artifacts/book-open.png"});
    } else {
      await page.clock.fastForward(1000);
      assert.equal(await drawing.evaluate(el=>el.toDataURL()),initial);
    }
    await page.getByRole("button",{name:"Read on"}).tap();
    await drawing.waitFor({state:"detached"});
    await close();
  });
}

async function plain(page) {
  await page.locator(".aa").tap();
  await page.locator("#plainConversation").check();
  const closed = page.evaluate(() => new Promise(resolve =>
    document.querySelector("#options").addEventListener("close", () => resolve(true), {once:true})));
  await page.locator("#finished").tap();
  await closed;
}

test("Names and words only keeps the recipient, place and draft on this phone", async () => {
  const {page,world,close} = await open({left:{line:"Print the page.",at:Date.now()}},{width:320,size:30});
  const toggle = page.locator("#wordsOnly");
  assert.equal(await toggle.isVisible(),false);
  const box = page.locator("textarea");
  await box.fill("A thought");
  await box.evaluate(el=>el.setSelectionRange(2,5));
  await page.locator("main").evaluate(el=>el.scrollTop=500);
  const first = await page.evaluate(()=>[...document.querySelectorAll("article p")].findIndex(el=>el.getBoundingClientRect().bottom>document.querySelector("main").getBoundingClientRect().top));
  const y = () => page.locator("article p").nth(first).evaluate(el=>el.getBoundingClientRect().top);
  const top = await y();
  await plain(page);
  assert.deepEqual(await box.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd,el===document.activeElement]),["A thought",2,5,true]);
  assert.ok(Math.abs(top-await y())<3);
  assert.equal(await page.locator(".avatar:visible").count(),0);
  assert.equal(await page.locator("h1").innerText(),"Wren");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:"artifacts/words-phone.png"});
  await page.locator("#bookmark").tap();
  assert.equal(await page.locator("#noteTitle canvas").count(),0);
  await page.locator("#handoff button").tap();
  await page.reload();
  await page.locator("article").first().waitFor();
  assert.equal(await toggle.isVisible(),true);
  world.draftKey = "a different conversation";
  await page.locator("article .avatar").first().waitFor();
  assert.equal(await toggle.isVisible(),false);
  await close();
});

test("Names and words only keeps the photo and the permission request without submitting either", async () => {
  const request = {id:"a".repeat(32),heading:"Permission",text:"Read this file?",choices:["Allow","Cancel"]};
  const {page,close} = await open({status:"blocked",request});
  const posts = [];
  page.on("request", req => { if(req.method()==="POST") posts.push(req.url()); });
  await page.locator("#files").setInputFiles({name:"shot.png",mimeType:"image/png",buffer:await page.screenshot()});
  await page.locator("#tray img").waitFor();
  const toggle = page.locator("#wordsOnly");
  await plain(page);
  assert.equal(await toggle.isVisible(),true);
  assert.equal(await page.locator("#tray img").isVisible(),true);
  assert.match(await page.locator("#request").textContent(),/Read this file/);
  assert.equal(await page.locator(".avatar:visible").count(),0);
  await toggle.focus();
  await page.keyboard.press("Space");
  assert.equal(await toggle.isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.className),"aa");
  assert.equal(await page.locator("#tray img").isVisible(),true);
  assert.deepEqual(posts,[]);
  await close();
});

test("Names and words only stops a look already playing and keeps the next delivery still", async () => {
  const {page,send,seen,steps,close} = await open();
  await send();
  await steps(1);
  await plain(page);
  assert.equal(await page.locator("#nook").count(),0);
  const count = (await seen()).length;
  await send("Another question.");
  await page.waitForTimeout(300);
  assert.equal((await seen()).length,count);
  assert.equal(await page.locator("#nook").count(),0);
  await close();
});

test("Names and words only waits for a conversation it can be kept for", async () => {
  const {page,world,close} = await open({draftKey:null});
  const setting = page.locator("#plainConversation");
  await page.locator(".aa").tap();
  assert.equal(await setting.isDisabled(),true);
  world.draftKey = "a conversation";
  await page.waitForFunction(()=>!document.querySelector("#plainConversation").disabled);
  await setting.check();
  assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("chorale-words:"))),["chorale-words:a conversation"]);
  await close();
});

test("Settings leaves the portrait in place and bounds saved display choices", async () => {
  const {page,close} = await open({left:{line:"A note.",at:Date.now()}});
  await page.locator(".aa").tap();
  assert.equal(await page.locator("#nook").isVisible(),true);
  await page.locator("#finished").tap();
  await page.evaluate(()=>{ for(let n=0;n<120;n++) localStorage.setItem("chorale-words:"+n,"yes"); });
  await plain(page);
  assert.ok(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("chorale-words:")).length<=100));
  await close();
});
