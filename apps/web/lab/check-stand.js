// npm run check:stand. The React stand in a real browser, with the real bookmark store and the server's own answers.
// Every singer and word is invented, and the bookmarks go in a temporary folder.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { bookmarksApi } from "../../../scripts/phone/answers/bookmarks.js";
import { bookmarkStore } from "../../../shared/choir/room/bookmarks/store.js";

const engine = process.env.LAB_BROWSER ?? "chromium";
const built = fileURLToPath(new URL("dist/stand/", import.meta.url));
// The same page with React's development build, where StrictMode runs every effect twice.
const strict = fileURLToPath(new URL("dist/stand-strict/", import.meta.url));
const shots = fileURLToPath(new URL(`dist/shots-stand-${engine}/`, import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "react-stand-"));
const base = "/chorale/react/";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
let browser;
before(async () => {
  mkdirSync(shots, { recursive: true });
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  rmSync(temp, { recursive: true, force: true });
});

const turns = [
  { id: "old/0", by: "Cami", text: "What if the book hung over the edge a little?" },
  ...Array.from({ length: 14 }, (_, i) => ({ id: `r${i}/0`, by: i % 2 ? "Cami" : "Wren", text: `Reply ${i}. ` + "The altos want biscuits and the kettle is on. ".repeat(3) })),
  { id: "list/0", by: "Wren", text: "**Altos** first, then:\nwarm up\nsing the carol\nThe far hand holds the page. The kettle, then the kettle again." },
  { id: "last/0", by: "Cami", text: "I want to see the socks. Obviously." },
  { by: "Wren", text: "A line with no way back to it." },
];
const left = { line: "The program is laid out.", next: "Pick the last song.", needs: "", suggests: "", at: 1, progress: "ended" };

/** Wren at t2 and Blake at t3, one phone, and a stand-in for what Tailscale adds on the way. */
async function open({ width = 390, height = 800, size, query = "", device = {}, dir = built, offered = true, before, ...more } = {}) {
  const store = bookmarkStore(mkdtempSync(join(temp, "b-")));
  const world = { turns, sessions: { t2: "wren", t3: "blake" }, left, asked: [], ...more };
  const api = bookmarksApi({
    host: "chorale.test", login: "cami", granted: () => true, store, isPrivate: async () => !!world.private,
    open: async (address) => ({
      keeping: () => ({ session: world.sessions[address], draftKey: world.sessions[address], folders: ["/work"] }),
      message: async (id) => [...turns, ...world.turns].find((turn) => turn.id === id) ?? null,
    }),
  });
  const server = createServer(async (req, res) => {
    const path = req.url.replace(/^\/chorale\/react/, "");
    const singer = /^\/api\/agents\/(\w+)$/.exec(path)?.[1];
    if (singer) {
      const name = singer === "t2" ? "Wren" : "Blake";
      return res.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ name, draftKey: world.sessions[singer], left: world.left, turns: world.turns.map((turn) => ({ ...turn, by: turn.by === "Wren" ? name : turn.by })) }));
    }
    if (path.startsWith("/api/bookmarks")) {
      world.asked.push([req.method, path]);
      const { fails, slow } = world;
      if (slow) await new Promise((done) => setTimeout(done, slow));
      if (fails) return res.writeHead(fails).end();
      Object.assign(req.headers, { host: "chorale.test", "tailscale-user-login": "cami" });
      if (req.method === "POST") req.headers.origin = "https://chorale.test";
      delete req.headers["sec-fetch-site"];
      req.url = path;
      // Held back after the work is done, so the change has happened but the page hasn't heard.
      const { late } = world, end = res.end.bind(res);
      if (late) res.end = (...args) => (setTimeout(() => end(...args), late), res);
      return api(req, res);
    }
    let file = join(dir, normalize(path.split("?")[0]));
    if (!extname(file)) file = join(dir, "index.html");
    try {
      res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  await before?.(store, world);
  const context = await browser.newContext({ viewport: { width, height }, ...device });
  if (size) await context.addInitScript((size) => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = size + "px")), size);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  const go = async (address, ready = true) => {
    await page.goto(`http://127.0.0.1:${server.address().port}${base}?agent=${address}${query}`);
    await page.locator("[data-turn]").last().waitFor();
    if (ready) await speakers(page).first().waitFor({ state: "attached" });
    // The rows find their real heights just after loading, and a press shouldn't land while they move.
    await wait(page, 300);
  };
  await go("t2", offered && !more.private && !more.fails);
  return {
    page, world, store, go,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
      server.close();
    },
  };
}

/** Selects from the first words to the last, in the latest message that holds them, as a finger or a mouse would. */
const select = (page, from, to = from) =>
  page.evaluate(([from, to]) => {
    const find = (words) => {
      for (const row of [...document.querySelectorAll("[data-turn], textarea")].reverse()) {
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) if (walk.currentNode.data.includes(words)) return [walk.currentNode, walk.currentNode.data.lastIndexOf(words)];
      }
    };
    const [a, i] = find(from), [b, j] = find(to);
    getSelection().setBaseAndExtent(a, i, b, j + to.length);
  }, [from, to]);
const speakers = (page) => page.getByRole("button", { name: /\. Bookmark this message$/ });
const speaker = (page, words) => page.locator("[data-slot=message]", { hasText: words }).getByRole("button");
const ribbon = (page) => page.getByRole("button", { name: "Bookmark", exact: true });
const standButton = (page) => page.getByRole("button", { name: /’s stand/ });
const dialog = (page) => page.getByRole("dialog");
const gone = (page) => dialog(page).waitFor({ state: "detached" });
const press = (page, name, options) => page.getByRole("button", { name, ...options }).click();
const pins = (page) => dialog(page).locator("li").allInnerTexts();
const marked = (page) => page.evaluate(() => [...(CSS.highlights.get("kept") ?? [])].map(String).join());
const scrolled = (page) => page.getByRole("region").evaluate((el) => el.scrollTop);
const posts = (world) => world.asked.filter(([method]) => method === "POST").length;
const wait = (page, ms = 200) => page.waitForTimeout(ms);
const focused = (page) => page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent);

/**
 * Rows above find their real height once scrolling brings them near, and WebKit doesn't hold the page still for it.
 * Each step nearer can bring in more of them, so this goes on until the name stays put.
 */
async function settled(page, words) {
  const name = speaker(page, words).last();
  for (let last = null, y; (y = (await name.boundingBox()).y) !== last; last = y) {
    await name.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await wait(page, 200);
  }
}

/** Nothing scrolls sideways, spills or is too small to touch. */
async function fits(page, where) {
  const wrong = await page.evaluate(() => {
    const top = document.querySelector("dialog[open]") ?? document.body;
    const wide = [document.documentElement, ...top.querySelectorAll("*"), top].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible" && !el.classList.contains("sr-only") && el.checkVisibility());
    const small = [...top.querySelectorAll("button, summary, [role=button]")].filter((el) => {
      const box = el.getBoundingClientRect();
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && (box.width < 43.5 || box.height < 43.5 || box.right > innerWidth + 1 || box.left < -1);
    });
    return [...wide.map((el) => "wide: " + el.tagName + el.className), ...small.map((el) => "small: " + el.textContent)];
  });
  assert.deepEqual(wrong, [], where);
}
async function clean(page, where) {
  // The dialog fades in, and half-faded words have too little contrast.
  await wait(page, 300);
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`), [], where);
}

// Each check has its own page, store and server, so a few can run at once.
describe("the React stand", { concurrency: 4 }, () => {
for (const [width, height, size, query] of [[320, 640, 36, ""], [390, 740, 18, "&theme=Velvet"], [1280, 820, 18, ""]])
  test(`every part fits and axe finds nothing: ${width} wide, ${size}px text`, async () => {
    const seen = (part) => page.screenshot({ path: `${shots}${part}-${width}.png` });
    const { page, close } = await open({
      width, height, size, query,
      before: async (store) => {
        await store.keep("wren", { source: "last/0", start: 0, end: 23, text: "I want to see the socks" });
        await store.keep("blake", { source: "r1/0", start: 0, end: 8, text: "Biscuits for the altos", choir: true });
      },
    });
    await select(page, "Altos", "sing the carol");
    await ribbon(page).waitFor();
    await fits(page, "ribbon");
    await clean(page, "ribbon");
    const [box, form] = [await ribbon(page).boundingBox(), await page.locator("form").boundingBox()];
    assert.ok(box.y + box.height <= form.y + 1 && box.x + box.width > form.x + form.width - size, "on the ledge, at the right");
    await seen("ribbon");
    await ribbon(page).click();
    await fits(page, "keeping");
    await clean(page, "keeping");
    await seen("keeping");
    await press(page, "Whole choir…");
    await fits(page, "sharing");
    const [words, frame] = [await dialog(page).locator("blockquote").boundingBox(), await dialog(page).boundingBox()];
    assert.ok(words.y > frame.y && words.y < frame.y + frame.height / 2, "the words come first, even at the largest text");
    await clean(page, "sharing");
    await seen("sharing");
    await press(page, "Cancel");
    await gone(page);
    await standButton(page).click();
    await page.getByText("Shared from other conversations (1)").click();
    await fits(page, "stand");
    await clean(page, "stand");
    await seen("stand");
    await press(page, "Read the note");
    await page.getByText("Pick the last song.").waitFor();
    await fits(page, "note");
    await clean(page, "note");
    await close();
  });

test("a passage is kept exactly, and leads back to its place without touching the draft", async () => {
  const { page, world, store, close } = await open();
  await page.getByRole("textbox").fill("A half-written thought");
  assert.equal(await ribbon(page).count(), 0, "nothing shows until words are selected");
  await select(page, "Altos", "sing the carol");
  await ribbon(page).click();
  const exact = "Altos first, then:\nwarm up\nsing the carol";
  assert.equal(await dialog(page).locator("blockquote").textContent(), exact);
  await press(page, "Just Wren and me");
  await gone(page);
  await page.getByRole("status").getByText("Bookmarked.").waitFor();
  assert.equal(await ribbon(page).count(), 0);
  const { own: [one] } = await store.read("wren");
  assert.deepEqual([one.source, one.start, one.text], ["list/0", 0, exact]);
  await page.getByRole("region").evaluate((el) => { el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 })); el.scrollTop = 0; });
  await wait(page);
  const top = await scrolled(page);
  await page.getByRole("button", { name: "Wren’s stand, 1 bookmark" }).click();
  await press(page, "Close stand");
  await gone(page);
  assert.equal(await scrolled(page), top, "opening and closing it moves nothing");
  assert.equal(await focused(page), "Wren’s stand, 1 bookmark");
  await standButton(page).click();
  await dialog(page).getByRole("button", { name: /^Altos first/ }).click();
  await gone(page);
  await wait(page, 500);
  assert.equal((await marked(page)).replaceAll("\n", ""), exact.replaceAll("\n", ""));
  const row = await page.locator("[data-turn='list/0']").boundingBox();
  const frame = await page.getByRole("region").boundingBox();
  assert.ok(row.y >= frame.y && row.y < frame.y + frame.height, "its message is on screen");
  assert.match(await focused(page), /^Altos first/, "and a screen reader is there too");
  const place = await scrolled(page);
  world.turns = [...turns, { id: "new/0", by: "Wren", text: "A new line." }];
  await wait(page, 900);
  assert.equal(await scrolled(page), place, "a new line leaves it there");
  assert.notEqual(await marked(page), "");
  assert.equal(await page.getByRole("textbox").inputValue(), "A half-written thought");
  assert.equal(posts(world), 1);
  await close();
});

for (const kept of [{ source: "r11/0", start: 0, end: 9, text: "Reply 11." }, { source: "last/0", start: 0, end: 6, text: "I want" }])
test(`${kept.text}: from the end of the conversation, new lines don’t pull the reader off a passage`, async () => {
  const { page, world, close } = await open({ before: (store) => store.keep("wren", kept) });
  await standButton(page).click();
  await dialog(page).getByRole("button", { name: kept.text, exact: true }).click();
  await gone(page);
  await wait(page, 400);
  const place = await scrolled(page);
  for (const id of ["n1", "n2"]) {
    world.turns = [...world.turns, { id, by: "Wren", text: "A new line." }];
    await wait(page, 600);
  }
  assert.equal(await scrolled(page), place);
  await close();
});

test("the second of two alike words is the one kept and marked", async () => {
  const { page, store, close } = await open();
  await select(page, "kettle");
  await ribbon(page).click();
  await press(page, "Just Wren and me");
  await gone(page);
  const { own: [one] } = await store.read("wren");
  await standButton(page).click();
  await dialog(page).getByRole("button", { name: "kettle", exact: true }).click();
  await gone(page);
  await wait(page);
  const after = await page.evaluate(() => { const [range] = CSS.highlights.get("kept"); return range.startContainer.data.slice(range.endOffset); });
  assert.equal(after, " again.");
  assert.equal(one.text, "kettle");
  await close();
});

test("a speaker’s name keeps the whole message, and the same words offer to remove it", async () => {
  const { page, store, close } = await open();
  await speaker(page, "the socks").click();
  assert.equal(await dialog(page).locator("blockquote").textContent(), "I want to see the socks. Obviously.");
  await press(page, "Just Wren and me");
  await gone(page);
  await speaker(page, "the socks").click();
  assert.deepEqual(await dialog(page).getByRole("button").allTextContents(), ["Whole choir…", "Remove bookmark", "Cancel"]);
  await press(page, "Remove bookmark");
  await gone(page);
  assert.deepEqual((await store.read("wren")).own, []);
  assert.equal(await page.locator("[data-turn='last/0']").count(), 1, "the message stays");
  assert.equal(await page.locator("[data-slot=message]", { hasText: "no way back" }).getByRole("button").count(), 0, "a line with no ID can't be kept");
  await close();
});

test("sharing shows the words and their readers first, and only the words travel", async () => {
  const { page, world, store, go, close } = await open();
  await speaker(page, "the socks").click();
  await press(page, "Whole choir…");
  await page.getByRole("dialog", { name: "Share these words with everyone?" }).getByText("Every singer can read these words.").waitFor();
  assert.equal(posts(world), 0);
  await press(page, "Cancel");
  await gone(page);
  assert.deepEqual((await store.read("wren")).own, []);
  await speaker(page, "the socks").click();
  await press(page, "Whole choir…");
  await wait(page, 700);
  await press(page, "Share with the choir");
  await gone(page);
  await speaker(page, "the socks").click();
  assert.deepEqual(await dialog(page).getByRole("button").allTextContents(), ["Remove bookmark", "Cancel"]);
  await go("t3");
  await standButton(page).click();
  await page.getByText("Shared from other conversations (1)").click();
  assert.deepEqual(await pins(page), ["I want to see the socks. Obviously.\n\nTake down"]);
  assert.doesNotMatch(await dialog(page).textContent(), /Wren/);
  await press(page, /^Take down/);
  await page.getByRole("status").getByText("Taken down.").waitFor();
  assert.deepEqual(await store.read("wren"), { own: [], choir: [], unread: 0 });
  await close();
});

test("a private bookmark isn’t in another singer’s stand, or in the next conversation", async () => {
  const { page, world, go, close } = await open({ before: (store) => store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" }) });
  await go("t3");
  await standButton(page).click();
  await page.getByText("Select a passage or tap a name").waitFor();
  assert.deepEqual(await pins(page), []);
  await go("t2");
  await page.getByRole("button", { name: "Wren’s stand, 1 bookmark" }).click();
  assert.equal((await pins(page)).length, 1);
  // The next conversation's own answer is held back, so only a leftover could show here.
  world.slow = 1200;
  world.sessions.t2 = "wren-later";
  await dialog(page).getByText("Looking…").waitFor();
  assert.deepEqual(await pins(page), []);
  assert.equal(await page.locator("header").getByLabel("Wren’s stand", { exact: true }).count(), 1, "no count is left either");
  await close();
});

test("a double-click or double-tap on Whole choir… shares nothing", async () => {
  for (const touch of [false, true]) {
    const { page, world, close } = await open({ width: 1280, device: { hasTouch: touch } });
    await speaker(page, "the socks").click();
    const box = await page.getByRole("button", { name: "Whole choir…" }).boundingBox();
    const at = [box.x + box.width / 2, box.y + box.height / 2];
    if (touch) for (let i = 0; i < 2; i++) await page.touchscreen.tap(...at);
    else await page.mouse.dblclick(...at);
    await page.getByText("Every singer can read these words.").waitFor();
    await wait(page, 700);
    assert.equal(posts(world), 0);
    await press(page, "Share with the choir");
    await gone(page);
    assert.equal(posts(world), 1, "a press after reading still shares");
    await close();
  }
});

for (const [name, stray] of Object.entries({
  "steady taps": async (page, at) => {
    for (let i = 0; i < 5; i++) {
      await page.touchscreen.tap(...at);
      await wait(page, 300);
    }
  },
  ...Object.fromEntries([[150, 900], [750, 1000], [1200, 1500]].map(([later, stuck]) => [`a second tap ${later} ms into a ${stuck} ms freeze`, async (page, at) => {
    await page.evaluate((stuck) => document.addEventListener("click", () => setTimeout(() => {
      const from = performance.now();
      while (performance.now() - from < stuck);
    }), { once: true }), stuck);
    await page.touchscreen.tap(...at);
    await new Promise((done) => setTimeout(done, later));
    await page.touchscreen.tap(...at);
  }])),
  "a tap in a freeze that starts just after the question is drawn": async (page, at) => {
    await page.evaluate(() => document.addEventListener("click", () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      const from = performance.now();
      while (performance.now() - from < 1000);
    }, 100))), { once: true }));
    await page.touchscreen.tap(...at);
    await new Promise((done) => setTimeout(done, 400));
    await page.touchscreen.tap(...at);
  },
  "a second press that is held": async (page, at) => {
    await page.mouse.click(...at);
    await page.mouse.down();
    await wait(page, 800);
    await page.mouse.up();
  },
}))
  test(`${name} after Whole choir… share nothing`, async () => {
    const { page, world, close } = await open({ width: 820, device: { hasTouch: true } });
    await speaker(page, "the socks").click();
    const box = await page.getByRole("button", { name: "Whole choir…" }).boundingBox();
    await stray(page, [box.x + box.width / 2, box.y + box.height - 6]);
    await wait(page, 700);
    assert.equal(posts(world), 0);
    await press(page, "Share with the choir");
    await gone(page);
    assert.equal(posts(world), 1);
    await close();
  });

for (const [width, height, size] of [[320, 640, 18], [320, 640, 36], [390, 740, 18], [390, 740, 36], [600, 800, 18], [740, 360, 18], [740, 360, 36], [820, 1100, 18], [1280, 820, 18]])
  test(`Share never comes up where Whole choir… was: ${width} by ${height}, ${size}px`, async () => {
    const long = { id: "long/0", by: "Wren", text: "The altos want biscuits and the kettle is on. ".repeat(40) };
    for (const [words, more] of [["the socks", {}], ["The altos want", { turns: [long] }]]) {
      const { page, close } = await open({ width, height, size, ...more });
      await settled(page, words);
      await speaker(page, words).last().click();
      const choir = page.getByRole("button", { name: "Whole choir…" });
      await choir.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      // The sheet slides in, and its place counts from when it has stopped.
      await wait(page, 300);
      const was = await choir.boundingBox();
      await choir.click();
      const share = page.getByRole("button", { name: "Share with the choir" }), now = await share.boundingBox();
      const apart = Math.max(now.y - was.y - was.height, was.y - now.y - now.height);
      assert.ok(apart >= 20, `${Math.round(apart)}px apart`);
      assert.equal(await dialog(page).evaluate((el) => el.scrollTop), 0, "the words come first");
      await share.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
      await fits(page, "sharing");
      if (words === "the socks") await page.screenshot({ path: `${shots}apart-${width}x${height}-${size}.png` });
      await close();
    }
  });

test("a save that succeeds after the conversation changed leaves the new one alone", async () => {
  const { page, world, store, close } = await open();
  await speaker(page, "the socks").click();
  world.late = 1500;
  await press(page, "Just Wren and me");
  await wait(page, 200);
  world.late = 0;
  world.sessions.t2 = "wren-later";
  await gone(page);
  await speakers(page).first().waitFor({ state: "attached" });
  await speaker(page, "the socks").click();
  await wait(page, 1800);
  assert.equal((await store.read("wren")).own.length, 1, "it was saved where it was asked");
  assert.equal(await dialog(page).count(), 1, "the new sheet stays open");
  assert.equal(await page.getByText("Bookmarked.").count(), 0);
  assert.equal(await page.locator("header").getByLabel("Wren’s stand", { exact: true }).count(), 1);
  assert.deepEqual((await store.read("wren-later")).own, []);
  await close();
});

test("the stand stays shut after a conversation has gone and another begins", async () => {
  const { page, world, close } = await open();
  await standButton(page).click();
  world.sessions.t2 = null;
  await gone(page);
  world.sessions.t2 = "wren-later";
  await standButton(page).waitFor();
  await wait(page);
  assert.equal(await dialog(page).count(), 0);
  await close();
});

test("two changes that answer out of order leave what the Mac has", async () => {
  const { page, world, store, close } = await open({ before: (store) => store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" }) });
  await standButton(page).click();
  world.late = 1200;
  await press(page, /^Remove/);
  await wait(page, 200);
  world.late = 0;
  await press(page, "Close stand");
  await speaker(page, "the socks").click();
  await press(page, "Just Wren and me");
  await gone(page);
  await wait(page, 1500);
  assert.equal((await store.read("wren")).own.length, 1);
  assert.equal(await page.getByRole("button", { name: "Wren’s stand, 1 bookmark" }).count(), 1);
  await close();
});

test("removing far down a long list keeps the place, and a refusal shows there", async () => {
  const { page, world, close } = await open({
    before: async (store) => { for (let i = 0; i < 30; i++) await store.keep("wren", { source: "r1/0", start: i, end: i + 1, text: "Pin " + i }); },
  });
  await standButton(page).click();
  const last = page.getByRole("button", { name: "Remove: Pin 25" });
  await last.scrollIntoViewIfNeeded();
  const place = () => dialog(page).evaluate((el) => el.scrollTop);
  // Pressed in the page, or the browser driver may scroll the list itself first.
  const remove = () => last.evaluate((el) => el.click());
  const before = await place();
  assert.ok(before > 1000);
  world.fails = 503;
  await remove();
  const said = page.getByText("Can’t reach the Mac");
  await said.waitFor();
  const box = await said.boundingBox();
  assert.ok(box.y > 0 && box.y < 800, "the refusal is on screen");
  world.fails = 0;
  await remove();
  await page.getByText("Bookmark removed.").waitFor();
  const moved = Math.abs((await place()) - before);
  assert.ok(moved < 200, `the list moved ${moved}px`);
  assert.equal(await focused(page), "Wren’s stand");
  await close();
});

for (const [width, height] of [[320, 640], [740, 360]])
test(`a refusal at the largest text is seen first and leaves room for the buttons: ${width} by ${height}`, async () => {
  const { page, world, close } = await open({ width, height, size: 36, before: (store) => store.keep("wren", { source: "r1/0", start: 0, end: 5, text: "Reply" }) });
  /** The refusal starts in sight, and once scrolled past, what stays on top takes under half the sheet. */
  const roomy = async (button) => {
    const said = page.getByText("Can’t reach the Mac");
    await said.waitFor();
    const sheet = await dialog(page).boundingBox(), words = await said.boundingBox();
    assert.ok(words.y >= sheet.y && words.y < sheet.y + sheet.height / 2, "the refusal is in sight");
    await fits(page, "refusal");
    await button.evaluate((el) => el.scrollIntoView({ block: "end" }));
    const covered = await dialog(page).evaluate((el) => {
      const { top, height, left, width } = el.getBoundingClientRect();
      let y = 1;
      while (y < height && document.elementFromPoint(left + width / 2, top + y)?.closest("[data-sheet-top]")) y += 2;
      return y / height;
    });
    assert.ok(covered < 0.5, `${Math.round(covered * 100)}% of the sheet is covered`);
  };
  world.fails = 503;
  await settled(page, "the socks");
  await speaker(page, "the socks").click();
  await press(page, "Whole choir…");
  await wait(page, 700);
  const share = page.getByRole("button", { name: "Share with the choir" });
  await share.click();
  await roomy(share);
  // It can be reached again. Pressing it would start another save, and Escape waits for one.
  await share.click({ trial: true });
  await page.keyboard.press("Escape");
  await gone(page);
  world.fails = 0;
  await standButton(page).click();
  const remove = page.getByRole("button", { name: /^Remove/ });
  await remove.waitFor();
  world.fails = 503;
  await remove.click();
  await roomy(remove);
  await close();
});

test("both sheets stay open under React’s StrictMode", async () => {
  const { page, close } = await open({ dir: strict });
  await standButton(page).click();
  await wait(page, 300);
  assert.equal(await dialog(page).count(), 1);
  await press(page, "Close stand");
  await gone(page);
  await speaker(page, "the socks").click();
  await wait(page, 300);
  assert.equal(await dialog(page).count(), 1);
  await page.keyboard.press("Escape");
  await gone(page);
  await close();
});

test("an older message is drawn as the conversation draws it, with its passage marked", async () => {
  const { page, close } = await open({ turns: turns.slice(-1), before: (store) => store.keep("wren", { source: "list/0", start: 0, end: 5, text: "Altos" }), offered: false });
  await standButton(page).click();
  await press(page, "Altos", { exact: true });
  await page.getByRole("dialog", { name: "From Wren, earlier" }).waitFor();
  assert.equal(await marked(page), "Altos");
  assert.doesNotMatch(await dialog(page).textContent(), /\*/);
  await close();
});

test("a message further back than the page opens by itself, and the stand is one step back", async () => {
  const { page, close } = await open({ turns: turns.slice(5), before: (store) => store.keep("wren", { source: "old/0", start: 12, end: 21, text: "book hung" }) });
  await standButton(page).click();
  await press(page, "book hung", { exact: true });
  await page.getByRole("dialog", { name: "From Cami, earlier" }).getByText(turns[0].text).waitFor();
  assert.equal(await marked(page), "book hung");
  await clean(page, "earlier");
  await press(page, "‹ Stand");
  assert.equal((await pins(page)).length, 1);
  assert.equal(await marked(page), "");
  await close();
});

test("a Mac that can’t be reached changes nothing, and says so", async () => {
  const { page, world, store, close } = await open({ width: 320, before: (store) => store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" }) });
  await standButton(page).click();
  world.fails = 503;
  await press(page, /^Remove/);
  await page.getByRole("status").getByText("Can’t reach the Mac").waitFor();
  assert.equal((await pins(page)).length, 1);
  world.fails = 0;
  await press(page, /^Remove/);
  await page.getByRole("status").getByText("Bookmark removed.").waitFor();
  assert.deepEqual((await store.read("wren")).own, []);
  assert.equal(await focused(page), "Wren’s stand", "focus isn't lost with the button");
  await press(page, "Close stand");
  await speaker(page, "the socks").click();
  world.fails = 503;
  await press(page, "Just Wren and me");
  await page.getByText("Can’t reach the Mac.").waitFor();
  world.fails = 0;
  await press(page, "Just Wren and me");
  await gone(page);
  assert.equal((await store.read("wren")).own.length, 1);
  await close();
});

test("a password is refused in words, and Escape waits for an answer", async () => {
  const secret = "ghp_" + "a1B2".repeat(9);
  const { page, world, close } = await open({ turns: [...turns, { id: "key/0", by: "Cami", text: "Use " + secret }] });
  await speaker(page, "Use ghp_").click();
  world.slow = 600;
  await press(page, "Just Wren and me");
  await page.getByRole("status").getByText("Saving…").waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("That looks like a password or key").waitFor();
  world.slow = 0;
  await page.keyboard.press("Escape");
  await gone(page);
  await close();
});

test("a first look that fails is tried again by itself", async () => {
  const { page, world, close } = await open({ fails: 503 });
  await wait(page, 500);
  assert.equal(await speakers(page).count(), 0, "nothing is offered until the Mac has answered");
  world.fails = 0;
  await speakers(page).first().waitFor({ state: "attached", timeout: 9000 });
  await close();
});

test("words in two messages, in the draft, or in a private conversation bring no ribbon", async () => {
  const { page, world, close } = await open({ before: (store) => store.keep("wren", { source: "last/0", start: 0, end: 6, text: "I want" }) });
  await select(page, "far hand", "the socks");
  await wait(page);
  assert.equal(await ribbon(page).count(), 0);
  await page.getByRole("textbox").fill("A draft");
  await page.getByRole("textbox").selectText();
  await wait(page);
  assert.equal(await ribbon(page).count(), 0);
  world.private = true;
  await standButton(page).click();
  await page.getByText("This conversation is private").waitFor();
  await press(page, "Close stand");
  await select(page, "the socks");
  await wait(page);
  assert.equal(await ribbon(page).count(), 0);
  assert.equal(await speakers(page).count(), 0);
  // What was kept before can still go.
  await standButton(page).click();
  await press(page, /^Remove/);
  await page.getByRole("status").getByText("Bookmark removed.").waitFor();
  await close();
});

test("with no conversation to keep from, there is no stand and nothing is asked", async () => {
  const { page, world, close } = await open({ sessions: { t2: null }, private: true });
  await select(page, "the socks");
  await wait(page);
  assert.equal(await standButton(page).count() + (await ribbon(page).count()) + (await speakers(page).count()), 0);
  assert.deepEqual(world.asked, []);
  await close();
});

describe("from the keyboard alone", () => {
  const tabTo = async (page, name) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if ((await focused(page))?.startsWith(name)) return;
    }
    assert.fail(`Tab never reached ${name}`);
  };
  test("a name keeps its message, and the stand opens, finds it and removes it", async () => {
    const { page, store, close } = await open();
    await tabTo(page, "Cami. Bookmark this message");
    await page.keyboard.press("Enter");
    assert.equal(await focused(page), "Bookmark");
    await tabTo(page, "Just Wren and me");
    await page.keyboard.press("Space");
    await gone(page);
    assert.equal(await focused(page), "Cami. Bookmark this message", "back where it was opened");
    await standButton(page).focus();
    await page.keyboard.press("Enter");
    assert.equal(await focused(page), "Wren’s stand");
    await tabTo(page, "What if the book");
    await page.keyboard.press("Enter");
    await gone(page);
    await wait(page);
    assert.match(await focused(page), /^What if the book/);
    await standButton(page).focus();
    await page.keyboard.press("Enter");
    await tabTo(page, "Remove: What if");
    await page.keyboard.press("Enter");
    await page.getByRole("status").getByText("Bookmark removed.").waitFor();
    assert.equal(await focused(page), "Wren’s stand");
    await page.keyboard.press("Escape");
    await gone(page);
    assert.equal(await focused(page), "Wren’s stand");
    assert.deepEqual((await store.read("wren")).own, []);
    await close();
  });
  test("selected words reach the ribbon, and focus lands on their message afterwards", async () => {
    const { page, store, close } = await open();
    await page.locator("[data-turn='last/0']").focus();
    await select(page, "the socks");
    await ribbon(page).waitFor();
    await tabTo(page, "Bookmark");
    await page.keyboard.press("Enter");
    await tabTo(page, "Just Wren and me");
    await page.keyboard.press("Enter");
    await gone(page);
    await wait(page);
    assert.match(await focused(page), /^I want to see the socks/);
    assert.equal((await store.read("wren")).own[0].text, "the socks");
    await close();
  });
});

test("iPhone size: a tap keeps the words even if the selection goes as the finger lands", async () => {
  const { viewport, ...device } = engines.devices["iPhone 13"];
  const { page, store, close } = await open({ ...viewport, device });
  await select(page, "the socks");
  await ribbon(page).waitFor();
  await ribbon(page).evaluate((el) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    getSelection().removeAllRanges();
  });
  await wait(page);
  await ribbon(page).evaluate((el) => el.click());
  await press(page, "Just Wren and me");
  await gone(page);
  assert.equal((await store.read("wren")).own[0].text, "the socks");
  // A finger that slides off lets go of the ribbon.
  await select(page, "Altos");
  await ribbon(page).evaluate((el) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    getSelection().removeAllRanges();
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
  await ribbon(page).waitFor({ state: "detached" });
  await close();
});

test("the rehearsal keeps bookmarks in the page and asks the server for nothing", async () => {
  const { page, world, close } = await open({ query: "&rehearsal" });
  await speaker(page, "Lullaby, march").click();
  await press(page, "Just Fern and me");
  await gone(page);
  await page.getByRole("button", { name: "Fern’s stand, 1 bookmark" }).click();
  await press(page, /^Remove/);
  await page.getByText("Select a passage or tap a name").waitFor();
  assert.deepEqual(world.asked, []);
  await close();
});
});
