// The portrait that looks up when a message is taken, on the phone page, with
// made-up singers and a pretend Mac.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { faceId, faceSvg } from "../../../../shared/choir/faces.js";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const face = (skin, hair, style, hood) => faceSvg(faceId({ skin, hair, style, glasses: false, beard: false, moustache: false }, hood, "idle", "#603995"));
const faces = { wren: face(1, 2, 1, "claude"), rook: face(4, 5, 3, "codex") };
const lines = (n) => Array.from({ length: n }, (_, i) => ({ by: i % 2 ? "Wren" : "Cami", text: "Line " + i + " about the supper plan, long enough to wrap." }));

/** `real` keeps the true movement. Otherwise a stand-in counts when it starts and stops. */
async function open(more = {}, { width = 390, height = 700, size, motion = "no-preference", real = false, scale = 1 } = {}) {
  const world = { name: "Wren", face: "api/faces/wren.svg", status: "idle", canSend: true, canQueue: false, draftKey: "one", key: "key", turns: lines(24), posts: [], answer: 200, faces: 0, ...more };
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: scale, reducedMotion: motion });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://chorale.test/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: (await readFile("artifacts/phone/index.html", "utf8")).replace("const { glance, resting", "let { glance, resting") });
    const wanted = /\/api\/faces\/(\w+)\.svg$/.exec(path)?.[1];
    if (wanted) {
      world.faces++;
      return faces[wanted] ? route.fulfill({ contentType: "image/svg+xml", body: faces[wanted] }) : route.fulfill({ status: 404 });
    }
    if (path.endsWith("/api/agents")) return route.fulfill({ json: { agents: [{ address: "t2", name: world.name, face: world.face, status: world.status, where: "~ / 2" }] } });
    if (!/\/api\/agents\/t\d$/.test(path)) return route.fulfill({ status: 404 });
    if (request.method() === "POST") {
      const post = request.postDataJSON();
      world.posts.push(post);
      await world.taking;
      if (world.answer === "lost") return route.abort();
      if (world.answer !== 200) return route.fulfill({ status: world.answer });
      if (!post.queue) world.turns = [...world.turns, { by: "Cami", text: post.text }];
      return route.fulfill({ json: { ok: true, ...(post.queue ? { queued: true } : {}) } });
    }
    const { name, face, status, canSend, canQueue, canSendAnyway, stop, draftKey, key, turns } = world;
    return route.fulfill({ json: { name, face, status, canSend, canQueue, canSendAnyway, stop, draftKey, key, turns, address: "t2", app: "claude-code", photos: true, transcript: true, queue: { waiting: [], aside: [], received: [], note: "", problem: "" } } });
  });
  await page.goto("https://chorale.test/chorale/?view=live&agent=t2");
  await page.locator("article").last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (!real)
    await page.evaluate(() => {
      window.told = { looks: 0, stops: 0, at: [] };
      glance = (img) => {
        told.looks++;
        told.at.push(img === document.querySelector("a.me > img.avatar"));
        return () => told.stops++;
      };
    });
  const told = () => page.evaluate(() => [told.looks, told.stops]);
  const send = async (text = "Shall we start with soup?") => {
    await page.locator("textarea").fill(text);
    await page.locator("#send").tap();
  };
  const says = (words) => page.locator("#notice", { hasText: words }).waitFor();
  return { page, world, context, told, send, says, async close() { assert.deepEqual(errors, []); await context.close(); } };
}
/** Holds the Mac's answer back until it is let go. */
const holding = (world) => {
  let go;
  world.taking = new Promise((done) => (go = done));
  return go;
};
const hide = (page, hidden) => page.evaluate((hidden) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}, hidden);
const settled = (page) => page.waitForTimeout(250);

describe("Looking up", { concurrency: 3, timeout: 50000 }, () => {
  test("The portrait looks up once when a message is taken, and not before or again", async () => {
    const { page, world, told, send, says, close } = await open();
    const taken = holding(world);
    await send();
    await says("Sending…");
    await settled(page);
    assert.deepEqual(await told(), [0, 0], "nothing yet, as nobody has taken it");
    taken();
    await says("Sent.");
    await settled(page);
    assert.deepEqual(await told(), [1, 0]);
    assert.deepEqual(await page.evaluate(() => window.told.at), [true], "it is the portrait at the top");
    // Two more looks at the Mac, and a reply.
    world.turns = [...world.turns, { by: "Wren", text: "Soup it is." }];
    await page.getByText("Soup it is.").waitFor();
    await page.evaluate(() => poll(current));
    assert.deepEqual(await told(), [1, 0]);
    await send("And bread?");
    await says("Sent.");
    await settled(page);
    assert.deepEqual(await told(), [2, 1], "the next message gets its own, and the last one ends first");
    await close();
  });

  test("Send anyway goes straight to the singer too, so the portrait looks up", async () => {
    const { page, told, close } = await open({ status: "error", canSend: false, canSendAnyway: true, stop: { until: null } });
    await page.locator("textarea").fill("Are you back?");
    await page.locator("#anyway").tap();
    await page.locator("#notice", { hasText: "Sent." }).waitFor();
    await settled(page);
    assert.deepEqual(await told(), [1, 0]);
    await close();
  });

  test("A queued, refused or lost message gets no look, and keeps its draft unless it was queued", async () => {
    for (const [more, words, draft] of [
      [{ status: "working", canSend: false, canQueue: true }, "Queued.", ""],
      [{ answer: 409 }, "This chat changed.", "Shall we start with soup?"],
      [{ answer: 503 }, "Send not confirmed.", "Shall we start with soup?"],
      [{ answer: "lost" }, "Send not confirmed.", "Shall we start with soup?"],
    ]) {
      const { page, told, send, says, close } = await open(more);
      await send();
      await says(words);
      await settled(page);
      assert.deepEqual(await told(), [0, 0], words);
      assert.equal(await page.locator("textarea").inputValue(), draft, words);
      await close();
    }
  });

  test("Nothing moves with reduced motion, a hidden page, or while she reads further up", async () => {
    for (const [what, options, before] of [
      ["reduced motion", { motion: "reduce" }, () => {}],
      ["hidden", {}, (page) => hide(page, true)],
      ["reading back", {}, async (page) => {
        await page.locator("main").evaluate((m) => (m.scrollTop = 40));
        await page.locator("#latest").waitFor();
      }],
      ["Settings open", {}, (page) => page.evaluate(() => document.querySelector("#options").showModal())],
      ["the profile", {}, (page) => page.evaluate(() => go("?view=profile&agent=t2"))],
      ["the list", {}, (page) => page.evaluate(() => go("?"))],
    ]) {
      const { page, world, told, send, says, close } = await open({}, options);
      const taken = holding(world);
      await send();
      await says("Sending…");
      await before(page);
      taken();
      await page.waitForFunction(() => ![...chats.values()][0].pending);
      await settled(page);
      assert.deepEqual(await told(), [0, 0], what);
      await close();
    }
  });

  test("A singer with a letter, or a picture that never came, just takes the message", async () => {
    for (const face of [null, "api/faces/missing.svg"]) {
      const { page, told, send, says, close } = await open({ face });
      await page.locator("a.me > span.avatar").waitFor();
      await send();
      await says("Sent.");
      await settled(page);
      assert.deepEqual(await told(), [0, 0]);
      await close();
    }
  });

  test("Someone else in that terminal never looks up for a message meant for the last one", async () => {
    const { page, world, told, send, close } = await open();
    const taken = holding(world);
    await send();
    Object.assign(world, { draftKey: "two", name: "Rook", face: "api/faces/rook.svg", turns: [{ by: "Rook", text: "Hello, I’m new." }] });
    await page.evaluate(() => poll(current));
    await page.getByText("Hello, I’m new.").waitFor();
    taken();
    await page.locator("#notice", { hasText: "Sent to the earlier session." }).waitFor();
    await settled(page);
    assert.deepEqual(await told(), [0, 0]);
    await close();
  });

  test("A look ends at once when she leaves, the page is hidden, the singer changes or motion is turned off", async () => {
    for (const [what, act] of [
      ["leaving", (page) => page.evaluate(() => go("?"))],
      ["hidden", (page) => hide(page, true)],
      ["another singer", async (page, world) => {
        Object.assign(world, { draftKey: "two", name: "Rook", face: "api/faces/rook.svg", turns: [{ by: "Rook", text: "Hello, I’m new." }] });
        await page.evaluate(() => poll(current));
      }],
      ["reduced motion", (page) => page.emulateMedia({ reducedMotion: "reduce" })],
    ]) {
      const { page, world, told, send, says, close } = await open();
      await send();
      await says("Sent.");
      await settled(page);
      assert.deepEqual(await told(), [1, 0], what);
      await act(page, world);
      await settled(page);
      assert.deepEqual(await told(), [1, 1], what);
      await hide(page, false);
      await settled(page);
      assert.deepEqual(await told(), [1, 1], what + ", and it doesn’t start again");
      await close();
    }
  });

  test("The real look moves nothing else, asks for nothing, and leaves the portrait as it was", async () => {
    await mkdir("artifacts/glance", { recursive: true });
    for (const [width, size, name] of [[390, 20, "phone"], [320, 30, "narrow"], [900, 26, "wide"]]) {
      const { page, world, send, says, close } = await open({}, { width, size, real: true, scale: 3 });
      const shape = () => page.evaluate(() => {
        const box = (el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height].map(Math.round); };
        const img = document.querySelector("a.me > img.avatar");
        return { boxes: ["header", "a.me h1", ".aa", "main", "footer", "textarea", "#send"].map((s) => box(document.querySelector(s))), room: [img.offsetLeft, img.offsetTop, img.offsetWidth, img.offsetHeight], wide: document.documentElement.scrollWidth, count: document.querySelectorAll("header *").length };
      });
      const portrait = () => page.locator("header").screenshot();
      await send();
      const start = page.locator("a.me > img.avatar"), was = await start.getAttribute("src");
      await says("Sent.");
      const seen = [], shapes = [];
      for (let i = 0; i < 14; i++) {
        const picture = await portrait();
        await page.screenshot({ path: `artifacts/glance/${name}-${String(i).padStart(2, "0")}.png`, clip: { x: 0, y: 0, width: Math.min(width, 390), height: 110 } });
        seen.push(picture.toString("base64"));
        shapes.push(JSON.stringify(await shape()));
      }
      await page.waitForTimeout(1500);
      const rest = (await portrait()).toString("base64");
      assert.ok(seen.some((one) => one !== rest), name + ": it moves");
      assert.equal(new Set([...shapes, JSON.stringify(await shape())]).size, 1, name + ": nothing else does");
      assert.equal(await start.getAttribute("src"), was);
      assert.equal(await start.evaluate((img) => img.getAnimations().length), 0);
      assert.equal(world.faces, 1, "the face is asked for once");
      await close();
    }
  });

  test("What she types next is kept while the portrait looks up", async () => {
    const { page, send, says, close } = await open({}, { real: true });
    await send();
    await says("Sent.");
    await page.locator("textarea").pressSequentially("And then the pudding", { delay: 30 });
    await page.waitForTimeout(1200);
    assert.equal(await page.locator("textarea").inputValue(), "And then the pudding");
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "TEXTAREA");
    assert.equal(await page.evaluate(() => saved.get("one")), "And then the pudding");
    await close();
  });
});
