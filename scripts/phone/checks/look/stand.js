// npm run build:phone && node --test scripts/phone/checks/look/stand.js
// STAND_BROWSER=webkit tries the iPhone's engine.
// The stand and its bookmarks on the real page, with the real store and server part.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { chromium, webkit } from "playwright";
import { faceSvg } from "../../../../shared/choir/faces.js";
import { bookmarkStore } from "../../../../shared/choir/room/bookmarks/store.js";
import { temporary } from "../../../../tests/tidy/temporary.js";
import { bookmarksApi } from "../../answers/bookmarks.js";

const shots = "artifacts/stand/";
await mkdir(shots, { recursive: true });
const browser = await (process.env.STAND_BROWSER === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
after(() => browser.close());
const home = "https://chorale.test/chorale/";
const draft = "A half-written thought";
const lyrics = "**Altos** first, then:\n\n- warm up\n- `sing` the carol\n\nThe far hand holds the page.";
const turns = [
  { id: "old/0", by: "Cami", text: "What if the book hung over the edge a little?" },
  ...Array.from({ length: 14 }, (_, i) => ({ id: `r${i}/0`, by: i % 2 ? "Cami" : "Wren", text: `Reply ${i}. ` + "The altos want biscuits and the kettle is on. ".repeat(3) })),
  { id: "list/0", by: "Wren", text: lyrics },
  { id: "last/0", by: "Cami", text: "I want to see the socks. Obviously." },
];
const left = { line: "The program is laid out.", next: "", needs: "", suggests: "", at: 1, progress: "ended" };

/** Wren at t2 and Blake at t3, each with a conversation, and one phone. */
async function open(width, size, more = {}) {
  const store = bookmarkStore(join(temporary("stand-"), "bookmarks"));
  const world = { turns, sessions: { t2: "wren", t3: "blake" }, left, status: "idle", ...more };
  const source = (address) => ({
    keeping: () => ({ session: world.sessions[address], draftKey: world.sessions[address], folders: ["/work"] }),
    message: async (id) => [...turns, ...world.turns, ...(more.turns ?? [])].find((turn) => turn.id === id) ?? null,
  });
  const server = createServer(bookmarksApi({ host: "chorale.test", login: "cami", granted: () => true, store, open: async (address) => source(address), isPrivate: async () => !!world.private })).listen(0, "127.0.0.1");
  await once(server, "listening");
  // A check that fails part way leaves this behind, and nothing should wait for it.
  server.unref();
  const context = await browser.newContext({ viewport: { width, height: width === 320 ? 640 : 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await context.addInitScript((size) => localStorage.setItem("choraleSize", String(size)), size);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  const html = await readFile("artifacts/phone/index.html");
  await page.route("https://chorale.test/**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  await page.route("**/api/faces/**", (route) => {
    const id = /([^/]+)\.svg$/.exec(new URL(route.request().url()).pathname)?.[1], svg = id && faceSvg(id);
    return route.fulfill(svg ? { contentType: "image/svg+xml", body: svg } : { status: 404 });
  });
  const singer = (address) => ({ name: address === "t2" ? "Wren" : "Blake", address, face: "api/faces/120000-claude-idle-603995.svg", status: world.status, canSend: true, transcript: true });
  await page.route("**/api/agents**", (route) => {
    const address = new URL(route.request().url()).pathname.split("/agents/")[1];
    if (!address) return route.fulfill({ json: { agents: [singer("t2"), singer("t3")] } });
    const theirs = address === "t2" ? world.turns : world.turns.map((turn) => ({ ...turn, by: turn.by === "Wren" ? "Blake" : turn.by }));
    return route.fulfill({ json: { ...singer(address), key: "key", draftKey: world.sessions[address], left: world.left, turns: theirs } });
  });
  world.asked = [];
  await page.route("**/api/bookmarks**", async (route) => {
    const asked = route.request(), url = new URL(asked.url());
    world.asked.push([asked.method(), asked.postData()]);
    if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
    if (world.fails) return route.fulfill({ status: world.fails });
    const { fetch: ask } = globalThis;
    const headers = { "x-test": "1", ...(asked.method() === "POST" && { "x-chorale": "1", "content-type": "application/json" }) };
    const answer = await ask(`http://127.0.0.1:${server.address().port}/api/bookmarks${url.pathname.split("/api/bookmarks")[1]}${url.search}`, { method: asked.method(), headers, body: asked.postData() ?? undefined }).catch((error) => error);
    return route.fulfill({ status: answer.status, body: Buffer.from(await answer.arrayBuffer()), contentType: "application/json" });
  });
  // Tailscale adds these on the way. Host can't be set by fetch, so the server's copy is.
  const [handle] = server.listeners("request");
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    Object.assign(req.headers, { host: "chorale.test", "tailscale-user-login": "cami" });
    if (req.method === "POST") req.headers.origin = "https://chorale.test";
    delete req.headers["sec-fetch-site"];
    handle(req, res);
  });
  const go = async (address) => {
    await page.goto(home + "?view=live&agent=" + address);
    await page.locator("article").last().waitFor();
    await page.locator("#toStand").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator(".speaker[role]").first().waitFor({ state: "attached" });
  };
  await go("t2");
  return {
    page, world, store, go,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
      server.close();
    },
  };
}
/** Selects words in the message that holds them, as her finger would. */
const select = (page, from, to = from) =>
  page.evaluate(([from, to]) => {
    const find = (words) => {
      for (const p of [...document.querySelectorAll("article p")].reverse()) {
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) if (walk.currentNode.data.includes(words)) return [walk.currentNode, walk.currentNode.data.indexOf(words)];
      }
    };
    const range = document.createRange(), [a, i] = find(from), [b, j] = find(to);
    range.setStart(a, i);
    range.setEnd(b, j + to.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, [from, to]);
const marked = (page) => page.evaluate(() => [...(CSS.highlights.get("kept") ?? [])].map(String).join());
const sideways = (page) =>
  page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main, header, footer, dialog[open]")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + "#" + e.id));
const pins = (page) => page.locator("#stand .pin .words").allTextContents();

for (const [width, size] of [[320, 30], [390, 20], [430, 23]])
  describe(`at ${width} wide and ${size} px`, () => {
    test("a passage is kept for one singer, exactly, and leads back to its place", async () => {
      const { page, world, close } = await open(width, size);
      await page.locator("textarea").fill(draft);
      assert.equal(await page.locator("#ribbon").isVisible(), false, "nothing shows until words are selected");
      await select(page, "Altos", "sing");
      const ribbon = page.locator("#ribbon");
      await ribbon.waitFor();
      await page.screenshot({ path: `${shots}ribbon-${width}.png` });
      const [box, compose] = [await ribbon.boundingBox(), await page.locator("footer").boundingBox()];
      assert.ok(box.width >= 44 && box.height >= 44 && box.y + box.height <= compose.y && box.x + box.width > width - 24, "on the ledge, at the right");
      await ribbon.tap();
      const exact = "Altos first, then:\nwarm up\nsing";
      assert.equal(await page.locator("#keeping blockquote").textContent(), exact);
      await page.screenshot({ path: `${shots}keeping-${width}.png` });
      await page.getByRole("button", { name: "Just Wren and me" }).tap();
      await page.locator("#keeping").waitFor({ state: "hidden" });
      assert.equal(await page.locator("#toStand span").textContent(), "1");
      await ribbon.waitFor({ state: "hidden" });
      const top = await page.locator("main").evaluate((m) => m.scrollTop);
      await page.locator("#toStand").tap();
      await page.locator("#stand .pin").waitFor();
      assert.deepEqual(await pins(page), [exact]);
      assert.match(await page.locator("#stand").textContent(), /Where we left offThe program is laid out\./);
      assert.deepEqual(await sideways(page), []);
      await page.screenshot({ path: `${shots}stand-${width}.png` });
      await page.locator("#standClose").tap();
      assert.ok(Math.abs((await page.locator("main").evaluate((m) => m.scrollTop)) - top) <= 1, "closing it moves nothing");
      await page.locator("main").evaluate((m) => (m.scrollTop = 0));
      await page.locator("#toStand").tap();
      await page.locator("#stand .pin .words").tap();
      await page.locator("#stand").waitFor({ state: "hidden" });
      assert.equal(await marked(page), "Altos first, then:warm upsing");
      const row = await page.locator("article p", { hasText: "first, then" }).boundingBox();
      assert.ok(row.y > 0 && row.y < compose.y, "its message is on screen");
      assert.match(await page.evaluate(() => document.activeElement.textContent), /^Altos first/, "and a screen reader is there too");
      await page.waitForTimeout(4300);
      assert.equal(await marked(page), "Altos first, then:warm upsing", "a look at the Mac leaves it be");
      assert.equal(await page.locator("textarea").inputValue(), draft);
      assert.deepEqual(world.asked.filter(([method]) => method === "POST").length, 1);
      await close();
    });

    test("sharing shows the words first, and Cancel shares nothing", async () => {
      const { page, world, store, go, close } = await open(width, size);
      const socks = page.locator("article", { hasText: "the socks" });
      await page.locator("article:has-text('Reply 0') .speaker").tap();
      await page.locator("#keeping").getByRole("button", { name: "Whole choir…" }).tap();
      assert.match(await page.locator("#keepingTitle").textContent(), /everyone\?/);
      assert.match(await page.locator("#keeping blockquote").textContent(), /^Reply 0\. The altos[\s\S]*kettle is on\.$/);
      assert.equal(world.asked.some(([method]) => method === "POST"), false);
      await page.screenshot({ path: `${shots}share-${width}.png` });
      await page.getByRole("button", { name: "Cancel" }).tap();
      assert.deepEqual((await store.read("wren")).own, []);
      await socks.locator(".speaker").tap();
      await page.getByRole("button", { name: "Whole choir…" }).tap();
      await page.waitForTimeout(700);
      await page.getByRole("button", { name: "Share with the choir" }).tap();
      await page.locator("#keeping").waitFor({ state: "hidden" });
      await socks.locator(".speaker").tap();
      assert.deepEqual(await page.locator("#keeping div button").allTextContents(), ["Remove bookmark"]);
      await page.getByRole("button", { name: "Cancel" }).tap();
      await go("t3");
      await page.locator("#toStand").tap();
      await page.getByText("Shared from other conversations (1)").tap();
      assert.deepEqual(await pins(page), ["I want to see the socks. Obviously."]);
      assert.doesNotMatch(await page.locator("#stand").textContent(), /Wren/);
      await page.screenshot({ path: `${shots}elsewhere-${width}.png` });
      await page.getByRole("button", { name: /^Take down/ }).tap();
      await page.locator("#stand .pin").waitFor({ state: "detached" });
      assert.deepEqual(await store.read("wren"), { own: [], choir: [], unread: 0 });
      await close();
    });
  });

for (const [width, size] of [[320, 30], [390, 17], [390, 20], [390, 30], [600, 17], [600, 30], [820, 20], [1180, 20]])
  test(`a second tap on Whole choir never shares, and a press after reading does: ${width} wide, ${size} px`, async () => {
    const { page, world, store, close } = await open(width, size);
    const posts = () => world.asked.filter(([method]) => method === "POST").length;
    const share = page.getByRole("button", { name: "Share with the choir" });
    for (const twice of [(x, y) => page.touchscreen.tap(x, y).then(() => page.touchscreen.tap(x, y)), (x, y) => page.mouse.dblclick(x, y)]) {
      await page.locator("article").last().locator(".speaker").tap();
      const choir = page.getByRole("button", { name: "Whole choir…" });
      await choir.scrollIntoViewIfNeeded();
      const box = await choir.boundingBox();
      // The lowest part of the button is where the next one overlaps it most.
      await twice(box.x + box.width / 2, box.y + box.height - 4);
      await share.waitFor();
      await page.waitForTimeout(700);
      assert.equal(posts(), 0, "nothing was shared");
      assert.equal(await page.locator("#keeping").evaluate((sheet) => sheet.open), true, "and the question is still there");
      await page.getByRole("button", { name: "Cancel" }).tap();
    }
    // The keyboard, with Enter held a little too long.
    await page.locator("article").last().locator(".speaker").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Whole choir…" }).focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.waitForTimeout(700);
    assert.equal(posts(), 0);
    // Safari's Tab passes over buttons, unless Option is held.
    await page.keyboard.press(process.env.STAND_BROWSER === "webkit" ? "Alt+Tab" : "Tab");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Share with the choir");
    await page.keyboard.press("Enter");
    await page.locator("#keeping").waitFor({ state: "hidden" });
    assert.equal(posts(), 1);
    assert.equal((await store.read("wren")).choir.length, 1, "a deliberate press shares once");
    await close();
  });

/** How far Share is, up or down, from where Whole choir… was. Below nothing, they overlap. */
const between = (was, now) => Math.max(now.y - was.y - was.height, was.y - now.y - now.height);
const long = "The altos want biscuits and the kettle is on. ".repeat(40);
for (const [width, height, size] of [[320, 640, 17], [320, 640, 30], [390, 800, 17], [390, 800, 20], [390, 800, 30], [600, 800, 17], [600, 800, 30], [740, 360, 17], [740, 360, 30], [820, 1100, 20], [1180, 820, 20]])
  test(`Share never comes up where Whole choir was: ${width} by ${height}, ${size} px`, async () => {
    const { page, close } = await open(width, size, { turns: [...turns, { id: "long/0", by: "Wren", text: long }] });
    await page.setViewportSize({ width, height });
    for (const words of ["the socks", "Reply 13", "The altos want biscuits and the kettle is on. The altos want biscuits and the kettle is on. The altos want biscuits and the kettle is on. The altos"]) {
      await page.locator("article", { hasText: words }).last().locator(".speaker").tap();
      const choir = page.getByRole("button", { name: "Whole choir…" });
      await choir.scrollIntoViewIfNeeded();
      const was = await choir.boundingBox();
      await choir.tap();
      const share = page.getByRole("button", { name: "Share with the choir" });
      const apart = between(was, await share.boundingBox());
      assert.ok(apart >= 20, `${words.slice(0, 12)}: ${Math.round(apart)}px apart`);
      assert.equal(await page.locator("#keeping").evaluate((sheet) => sheet.scrollTop), 0, "the words come first");
      await share.scrollIntoViewIfNeeded();
      const box = await share.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= height, "and Share can still be reached");
      assert.deepEqual(await sideways(page), []);
      if (words === "Reply 13") await page.screenshot({ path: `${shots}apart-${width}-${size}.png` });
      const cancel = page.getByRole("button", { name: "Cancel" });
      await cancel.scrollIntoViewIfNeeded();
      await cancel.tap();
    }
    await close();
  });

describe("stray taps that go on after Whole choir", () => {
  const ask = async (width = 820, size = 20) => {
    const opened = await open(width, size), { page, world } = opened;
    await page.locator("article").last().locator(".speaker").tap();
    const box = await page.getByRole("button", { name: "Whole choir…" }).boundingBox();
    const at = [box.x + box.width / 2, box.y + box.height - 4];
    return { ...opened, at, async kept() {
      await page.waitForTimeout(700);
      assert.deepEqual(world.asked.filter(([method]) => method === "POST"), [], "nothing was shared");
      await page.getByRole("button", { name: "Share with the choir" }).tap();
      await page.locator("#keeping").waitFor({ state: "hidden" });
      assert.equal(world.asked.filter(([method]) => method === "POST").length, 1, "a deliberate press still shares");
      await opened.close();
    } };
  };
  for (const [taps, apart] of [[5, 300], [9, 150]])
    test(`${taps} taps ${apart} ms apart share nothing`, async () => {
      const { page, at, kept } = await ask();
      for (let i = 0; i < taps; i++) {
        await page.touchscreen.tap(...at);
        await page.waitForTimeout(apart);
      }
      await kept();
    });
  for (const [later, stuck] of [[150, 900], [750, 1000], [1200, 1500]])
  test(`a second tap ${later} ms into a ${stuck} ms freeze shares nothing`, async () => {
    const { page, at, kept } = await ask();
    await page.evaluate((stuck) => document.addEventListener("click", () => setTimeout(() => {
      const from = performance.now();
      while (performance.now() - from < stuck);
    }), { once: true }), stuck);
    await page.touchscreen.tap(...at);
    await new Promise((done) => setTimeout(done, later));
    await page.touchscreen.tap(...at);
    await kept();
  });
  for (const [width, size] of [[390, 17], [820, 20]])
    test(`a tap in a freeze that starts just after the question is drawn shares nothing: ${width} wide`, async () => {
      const { page, at, kept } = await ask(width, size);
      await page.evaluate(() => document.addEventListener("click", () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
        const from = performance.now();
        while (performance.now() - from < 1000);
      }, 100))), { once: true }));
      await page.touchscreen.tap(...at);
      await new Promise((done) => setTimeout(done, 400));
      await page.touchscreen.tap(...at);
      await kept();
    });
  test("a second press that is held shares nothing", async () => {
    const { page, at, kept } = await ask();
    await page.mouse.click(...at);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await kept();
  });
});

test("a private bookmark isn't in another singer's stand, or in the next conversation", async () => {
  const { page, world, store, go, close } = await open(390, 20);
  await store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" });
  await go("t3");
  await page.locator("#toStand").tap();
  await page.getByText("Select a passage or tap a name").waitFor();
  assert.deepEqual(await pins(page), []);
  await go("t2");
  await page.locator("#toStand").tap();
  await page.locator("#stand .pin").waitFor();
  world.sessions.t2 = "wren-later";
  await page.locator("#stand .pin").waitFor({ state: "detached", timeout: 9000 });
  assert.equal(await page.locator("#toStand span").textContent(), "");
  await close();
});

test("a message from further back opens by itself, and the stand is one tap back", async () => {
  const { page, store, close } = await open(390, 20, { turns: turns.slice(5) });
  await store.keep("wren", { source: "old/0", start: 12, end: 21, text: "book hung" });
  await page.locator("#toStand").tap();
  await page.locator("#stand .pin .words").tap();
  await page.getByText("From Cami, earlier").waitFor();
  assert.equal(await page.locator("#stand article").textContent(), turns[0].text);
  assert.equal(await marked(page), "book hung");
  await page.screenshot({ path: shots + "earlier.png" });
  await page.getByRole("button", { name: "‹ Stand" }).tap();
  assert.deepEqual(await pins(page), ["book hung"]);
  await close();
});

test("an older passage is found after a diagram, and in a note another singer sent", async () => {
  const older = [
    { id: "drawn/0", by: "Wren", text: "First.\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nThe kettle sings now." },
    { id: "note/0", by: "Blake", note: true, text: "**Bold** words\n- one\n- new socks" },
  ];
  const { page, world, close } = await open(390, 20, { turns: [...turns, ...older] });
  await page.locator("article details summary").last().tap();
  for (const words of ["kettle sings", "- new socks"]) {
    // Closing the last sheet cleared the last selection.
    await page.locator("#ribbon").waitFor({ state: "hidden" });
    await select(page, words);
    await page.locator("#ribbon").tap();
    await page.getByRole("button", { name: "Just Wren and me" }).tap();
    await page.locator("#keeping").waitFor({ state: "hidden" });
  }
  await page.locator("main").evaluate((m) => (m.scrollTop = m.scrollHeight));
  world.turns = turns;
  await page.locator("article", { hasText: "sings now" }).waitFor({ state: "detached", timeout: 9000 });
  await page.locator("#toStand").tap();
  for (const [i, words] of ["kettle sings", "- new socks"].entries()) {
    await page.locator("#stand .pin .words").nth(i).tap();
    const back = page.getByRole("button", { name: "‹ Stand" });
    await back.waitFor();
    assert.equal(await marked(page), words);
    await back.tap();
  }
  await close();
});

test("a first look that fails is tried again by itself", async () => {
  const { page, world, close } = await open(390, 20);
  world.fails = 503;
  await page.reload();
  await page.locator("article").last().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".speaker[role]").count(), 0);
  world.fails = undefined;
  // Even an answer slower than the wait between tries is worth having.
  world.slow = 9000;
  await page.locator(".speaker[role]").first().waitFor({ state: "attached", timeout: 24000 });
  await close();
});

test("removing asks the Mac, and a Mac that can't be reached changes nothing", async () => {
  const { page, world, store, close } = await open(320, 30);
  await store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" });
  await page.locator("#toStand").tap();
  world.fails = 503;
  await page.getByRole("button", { name: /^Remove/ }).tap();
  await page.locator("#standSaid", { hasText: "Can’t reach the Mac" }).waitFor();
  assert.deepEqual(await pins(page), ["I want"]);
  world.fails = undefined;
  await page.getByRole("button", { name: /^Remove/ }).tap();
  await page.locator("#stand .pin").waitFor({ state: "detached" });
  assert.deepEqual((await store.read("wren")).own, []);
  assert.match(await page.locator("article").last().textContent(), /the socks/, "the message stays");
  world.fails = 503;
  await page.locator("#standClose").tap();
  await page.locator("article").last().locator(".speaker").tap();
  await page.getByRole("button", { name: "Just Wren and me" }).tap();
  await page.getByText("Can’t reach the Mac.").waitFor();
  world.fails = undefined;
  await page.getByRole("button", { name: "Just Wren and me" }).tap();
  await page.locator("#keeping").waitFor({ state: "hidden" });
  assert.equal((await store.read("wren")).own.length, 1);
  await close();
});

test("words across two messages, in the draft, or in a private conversation bring no ribbon", async () => {
  const { page, world, close } = await open(390, 20);
  await select(page, "far hand", "the socks");
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#ribbon").isVisible(), false);
  await page.locator("textarea").fill(draft);
  await page.locator("textarea").selectText();
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#ribbon").isVisible(), false);
  world.private = true;
  await page.locator("#toStand").tap();
  await page.getByText("This conversation is private").waitFor();
  await page.locator("#standClose").tap();
  await select(page, "the socks");
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#ribbon").isVisible(), false);
  assert.equal(await page.locator(".speaker[role]").count(), 0);
  await close();
});
