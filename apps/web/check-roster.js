// The list of singers that can be answered, its header, profiles' way in and the bar at the bottom, in the built page.
// Everyone is invented, and the answers are made up here in the shape the server gives. check-talk.js uses the real one.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { faceId } from "../../shared/choir/faces.js";

const engine = process.env.WEB_BROWSER ?? "chromium";
const client = fileURLToPath(new URL("dist/client/", import.meta.url));
const shots = fileURLToPath(new URL(`dist/shots-roster-${engine}/`, import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const face = `api/faces/${faceId({ skin: 2, hair: 1, style: 0, glasses: false, beard: false, moustache: false }, "claude", "idle", "#5b3f8c")}.svg`;
const names = ["Wren", "Blake", "Marguerite-Antoinette", "Rowan", "Sage", "Ash", "Linden", "Fern", "Juniper", "Hazel", "Laurel", "Reed", "Clover", "Bryony"];
const statuses = ["idle", "working", "blocked", "done", "done", "done", "error", "idle"];
const everyone = () => names.map((name, i) => ({ address: `t${i + 1}`, name, face: i === 4 ? null : face, status: statuses[i] ?? "idle", pronouns: i % 3 ? "they/them" : null, ...(i === 3 && { stopped: true }), ...(i === 1 && { queued: { waiting: 2, aside: 0 } }) }));
const talk = (name) => ({
  name, status: "idle", transcript: true, face, key: "k", draftKey: "draft-" + name, canSend: true, canQueue: false, readOnly: false, terminalOnly: false, stopped: false, photos: true, queue: null, left: null,
  turns: [{ id: "a/0", by: name, text: `The invented song of ${name}.` }],
});

let browser, server, origin, world;
before(async () => {
  mkdirSync(shots, { recursive: true });
  server = createServer(async (req, res) => {
    const path = req.url.replace(/^\/chorale\/react/, "").split("?")[0];
    const json = (body) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (path.startsWith("/api/")) world.asked.push(`${req.method} ${path}`);
    if (path === "/api/talk/agents" && world.wait) await new Promise((done) => setTimeout(done, world.wait));
    if (path === "/api/talk/agents") return world.status === 200 ? json({ agents: world.agents, ...(world.unsent.length && { unsent: world.unsent }) }) : world.status ? res.writeHead(world.status).end() : res.destroy();
    if (path === "/api/talk/queue") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { remove } = JSON.parse(body);
      world.removed.push(body);
      if (world.refuse) return res.writeHead(world.refuse).end();
      world.unsent = world.unsent.map((one) => ({ ...one, items: one.items.filter(({ id }) => id !== remove) })).filter(({ items }) => items.length);
      if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
      return world.lost ? res.destroy() : json({ ok: true });
    }
    const one = /^\/api\/talk\/agents\/(\w+)$/.exec(path)?.[1];
    if (one && req.method === "POST") return setTimeout(() => json({ landed: "started" }), world.slow);
    if (one && world.wait) await new Promise((done) => setTimeout(done, world.wait));
    if (one && world.lost) return res.destroy();
    if (one) return world.status === 200 ? json({ ...talk(names[one.slice(1) - 1]), ...world.talk }) : res.writeHead(world.status || 503).end();
    if (path === "/api/reader") return json(req.url.includes("agent=") ? { id: "score", key: "abcde12345678900" } : { name: "score.md", text: "A quiet entrance.\n\n".repeat(60) });
    if (path === "/api/away" && world.away) {
      if (req.method === "GET") return typeof world.away === "number" ? res.writeHead(world.away).end() : json(world.away);
      let body = "";
      for await (const chunk of req) body += chunk;
      world.called.push(JSON.parse(body));
      if (world.hold) await world.hold;
      return world.no ? res.writeHead(world.no).end() : json(world.away);
    }
    if (path === "/api/talk/usage" && world.usageWait) await world.usageWait;
    if (path === "/api/talk/usage" && world.plans) return typeof world.plans === "number" ? res.writeHead(world.plans).end() : json(world.plans);
    if (path.startsWith("/api/") || req.url === "/chorale/check-access") return res.writeHead(404).end();
    // Where the bar leads. Only that the door opened matters here.
    if (!req.url.startsWith("/chorale/react")) return res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Elsewhere</title>");
    const file = join(client, extname(path) ? normalize(path) : "index.html");
    try {
      res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://localhost:${server.address().port}`;
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open({ query = "", width = 390, height = 740, size, ...more } = {}) {
  world = { status: 200, agents: everyone(), unsent: [], removed: [], asked: [], called: [], slow: 0, ...more };
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/chorale/react/${query && "?" + query.slice(1)}`);
  return {
    page,
    row: (name) => page.locator("li a:not([aria-label])").filter({ hasText: name }),
    portrait: (name) => page.getByRole("link", { name: `${name}’s profile` }),
    back: page.getByRole("button", { name: "All singers" }),
    focused: () => page.evaluate(() => document.activeElement.getAttribute("data-from") ?? document.activeElement.tagName),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const top = (page) => page.locator("ul[aria-label=Singers]").evaluate((el) => el.parentElement.scrollTop);

for (const [width, height, size] of [[320, 640, 17], [320, 640, 30], [390, 740, 20], [390, 740, 30], [1280, 820, 20]])
  test(`the list reads clearly and every target is big enough at ${width} wide, ${size} px`, async () => {
    const { page, row, close } = await open({ width, height, size });
    await row("Wren").waitFor();
    await page.screenshot({ path: `${shots}list-${width}-${size}.png` });
    const facts = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      return {
        wide: document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll("li, li span, nav, nav *, header, header *")].some((el) => box(el).right > innerWidth + 1),
        small: [...document.querySelectorAll("a, button")].filter((el) => box(el).width < 44 || box(el).height < 44).map((el) => el.textContent),
        list: box(document.querySelector("ul[aria-label=Singers]").parentElement).height / innerHeight,
        faces: document.querySelectorAll("li img").length,
        soft: [...document.querySelectorAll("li img")].filter((el) => box(el).width !== el.naturalWidth || getComputedStyle(el).imageRendering !== "pixelated").length,
        split: [...document.querySelectorAll("nav a, nav span")].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
      };
    });
    assert.ok(facts.list > 0.5, `the list has ${facts.list} of the screen`);
    delete facts.list;
    assert.deepEqual(facts, { wide: false, small: [], faces: 13, soft: 0, split: [] });
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
    await close();
  });

test("each row says who and what, without terminal IDs, done badges, a demo or open requests", async () => {
  const { page, row, close } = await open();
  await row("Wren").waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Chorale");
  assert.deepEqual(await page.locator("li [data-slot=doing]").allInnerTexts(), ["Idle", "Working", "Waiting", "Out of usage", "Idle", "Idle", "Stopped", ...Array(7).fill("Idle")]);
  assert.match(await row("Blake").innerText(), /they\/them\s+2 .*waiting/i);
  assert.doesNotMatch(await page.locator("body").innerText(), /\bt\d+\b|\bDone\b|Demo|Open requests|Live/);
  assert.deepEqual((await page.getByRole("button").allTextContents()), ["Links", "Settings"], "nothing else to press");
  assert.deepEqual([...new Set(world.asked)].filter((ask) => /agents/.test(ask)), ["GET /api/talk/agents"], "nobody is asked about one by one");
  await close();
});

test("rows keep their places when the Mac lists singers in another order, and a new one goes last", async () => {
  const { page, row, close } = await open();
  await row("Wren").waitFor();
  world.agents = [{ address: "t50", name: "Newcomer", face: null, status: "working", pronouns: null }, ...everyone().reverse().filter(({ name }) => name !== "Sage")];
  await page.getByText("Newcomer").waitFor({ timeout: 9000 });
  assert.deepEqual(await page.locator("li a:not([aria-label]) .font-semibold.block").allInnerTexts(), [...names.filter((name) => name !== "Sage"), "Newcomer"]);
  await close();
});

for (const way of ["tap", "keyboard"])
  test(`a conversation opens from the whole row by ${way}, and Back returns to the same row and place`, async () => {
    const { page, row, back, focused, close } = await open();
    const press = (target) => (way === "tap" ? target.tap() : target.press("Enter"));
    await row("Laurel").scrollIntoViewIfNeeded();
    await row("Laurel").focus();
    const was = await top(page);
    assert.ok(was > 0);
    await press(row("Laurel"));
    await page.getByText("The invented song of Laurel.").waitFor();
    assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Laurel");
    await page.waitForFunction(() => document.activeElement.matches("[aria-label='Conversation with Laurel']"));
    await press(back);
    await row("Laurel").waitFor();
    assert.deepEqual([await top(page), await focused()], [was, "t11"]);
    // The browser's own Back does the same.
    await press(row("Laurel"));
    await page.getByText("The invented song of Laurel.").waitFor();
    await page.goBack();
    await row("Laurel").waitFor();
    assert.deepEqual([await top(page), await focused(), new URL(page.url()).search], [was, "t11", ""]);
    await close();
  });

test("the portrait is its own target and opens the profile", async () => {
  const { page, row, portrait, back, focused, close } = await open();
  await portrait("Blake").tap();
  await back.waitFor();
  assert.match(page.url(), /agent=t2&profile=true$/);
  assert.equal(await page.locator("textarea").count(), 0);
  assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
  assert.equal(await focused(), "H1");
  await back.tap();
  await row("Blake").waitFor();
  assert.equal(await focused(), "t2 profile");
  await close();
});

test("a link straight to a conversation names the singer, and its way back leads to the list", async () => {
  const { page, row, back, close } = await open({ query: "&agent=t2" });
  await page.getByRole("heading", { name: "Blake" }).waitFor();
  await page.getByText("The invented song of Blake.").waitFor();
  await back.tap();
  await row("Blake").waitFor();
  await close();
  // Only something shaped like an address is taken from the link.
  const odd = await open({ query: "&agent=..%2Fqueue" });
  await odd.row("Blake").waitFor();
  assert.deepEqual([...new Set(world.asked)].filter((ask) => /agents|queue/.test(ask)), ["GET /api/talk/agents"]);
  await odd.close();
});

test("a dropped connection keeps the list and says so, and a refusal takes it away", async () => {
  const { page, row, close } = await open();
  await row("Wren").waitFor();
  world.status = 0;
  await page.getByText("Can’t reach the Mac. Trying again. This list may be out of date.").waitFor({ timeout: 9000 });
  assert.equal(await row("Wren").count(), 1);
  world.status = 403;
  await page.getByText("This device isn’t allowed").waitFor({ timeout: 9000 });
  assert.equal(await page.locator("li").count(), 0);
  await close();
});

test("with nobody there, or answering switched off, the page says which", async () => {
  const empty = await open({ agents: [] });
  await empty.page.getByText("No singers are running.").waitFor();
  await empty.close();
  const off = await open({ status: 404 });
  await off.page.getByText("Answering from here is switched off on the Mac.").waitFor();
  await off.close();
});

test("the bar opens each place inside the app, and only the Playroom leaves it", async () => {
  const { page, row, close } = await open({ size: 26 });
  await row("Laurel").scrollIntoViewIfNeeded();
  const was = await top(page), bar = page.getByRole("navigation", { name: "Main" });
  const loads = [];
  page.on("request", (request) => request.isNavigationRequest() && loads.push(request.url()));
  assert.deepEqual(await bar.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])),
    [["Green Room", "/chorale/react/room"], ["Projects", "/chorale/react/projects"], ["Playroom", "/chorale/previews/"]]);
  for (const [name, path] of [["Green Room", "room"], ["Projects", "projects"]]) {
    await bar.getByRole("link", { name }).press("Enter");
    await page.getByRole("heading", { level: 1, name }).waitFor();
    assert.deepEqual([new URL(page.url()).pathname, await page.title(), await bar.locator("[aria-current=page]").innerText()], ["/chorale/react/" + path, name + " · Chorale", name]);
    await page.waitForFunction(() => document.activeElement.tagName === "H1");
    assert.equal(await page.evaluate(() => document.documentElement.style.fontSize), "26px", "the size of the words stays");
  }
  await bar.getByRole("link", { name: "Singers" }).tap();
  await row("Laurel").waitFor();
  assert.deepEqual([await top(page), await page.title(), loads], [was, "Chorale", []]);
  // The browser's own Back goes through them in turn.
  await page.goBack();
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
  await close();
});

for (const [width, size] of [[320, 20], [320, 30], [390, 20], [390, 30]])
  test(`the frame around another place fits at ${width} wide, ${size} px, with its settings open`, async () => {
    const { page, row, close } = await open({ width, size, height: 640 });
    await row("Wren").waitFor();
    for (const name of ["Green Room", "Projects"]) {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).tap();
      await page.getByRole("heading", { level: 1, name }).waitFor();
      await page.getByRole("button", { name: "Settings" }).tap();
      await page.getByRole("region", { name: "Settings" }).waitFor();
      const facts = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll("header *, nav *, main *")].some((el) => el.getBoundingClientRect().right > innerWidth + 1),
        small: [...document.querySelectorAll("a, button")].filter((el) => el.getBoundingClientRect().width < 44 || el.getBoundingClientRect().height < 44).map((el) => el.textContent),
        bar: document.querySelector("nav").getBoundingClientRect().bottom <= innerHeight + 1,
        under: document.querySelector("main").scrollHeight > document.querySelector("main").clientHeight + 1,
      }));
      assert.deepEqual(facts, { wide: false, small: [], bar: true, under: false }, "nothing runs under the bar");
      const { violations } = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
      await page.screenshot({ path: `${shots}${name.split(" ")[0]}-${width}-${size}.png` });
      await page.getByRole("button", { name: "Settings" }).tap();
    }
    await close();
  });

test("a place opened by its address names itself, and leaves the keyboard where the browser put it", async () => {
  const { page, focused, close } = await open();
  await page.goto(`${origin}/chorale/react/projects`);
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
  assert.deepEqual([await page.title(), await focused()], ["Projects · Chorale", "BODY"]);
  await close();
});

const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
test("a photo not yet sent survives moving about, and the bar asks before losing it", async () => {
  const { page, row, back, focused, close } = await open();
  const waiting = () => page.getByRole("button", { name: /remove image/i }).count();
  await row("Wren").tap();
  await page.getByText("The invented song of Wren.").waitFor();
  await page.locator("input[type=file]").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: photo });
  await page.getByRole("button", { name: /remove image/i }).waitFor();
  await back.tap();
  // Other places in the app leave it alone.
  for (const name of ["Projects", "Green Room", "Singers"]) await page.getByRole("link", { name, exact: true }).tap();
  const out = page.getByRole("link", { name: "Playroom" });
  await out.press("Enter");
  const asks = page.getByRole("dialog", { name: "Leave the photo behind?" });
  await asks.getByText("Opening the Playroom clears the photo you haven’t sent. Your words are kept.").waitFor();
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(violations.map(({ id }) => id), []);
  await page.screenshot({ path: `${shots}leaving-390.png` });
  await page.keyboard.press("Escape");
  await asks.waitFor({ state: "detached" });
  assert.equal(await focused(), "A", "back on the link that asked");
  await row("Wren").tap();
  await page.getByText("The invented song of Wren.").waitFor();
  assert.equal(await waiting(), 1);
  await back.tap();
  await out.tap();
  await asks.getByRole("button", { name: "Clear it and open the Playroom" }).tap();
  await page.waitForURL("**/chorale/previews/");
  await close();
});

test("the bar waits for a message that is still on its way", async () => {
  const { page, row, back, close } = await open({ slow: 2500 });
  await row("Wren").tap();
  await page.getByRole("textbox").fill("Hello");
  await page.getByRole("button", { name: "Send to Wren" }).tap();
  await back.tap();
  await page.getByRole("link", { name: "Playroom" }).tap();
  const asks = page.getByRole("dialog", { name: "A message is still on its way" });
  await asks.waitFor();
  assert.equal(await asks.getByRole("button").count(), 1);
  await asks.getByRole("button", { name: "Stay here" }).tap();
  await close();
});

// Two singers who had the same name, and have both gone.
const goneTwice = () => [
  { name: "Rook", items: [{ id: "aaaa1111.1", text: "<b>kettle</b> please\nand the unbrokenwordunbrokenwordunbrokenwordunbrokenword", photos: 2, why: "Terminal closed" }, { id: "aaaa1111.2", text: "The same words", photos: 0 }] },
  { name: "Rook", items: [{ id: "bbbb2222.2", text: "The same words", photos: 0, why: "May have been sent · check Terminal" }, { id: "bbbb2222.3", text: "", photos: 1, sending: true }] },
];
const notSent = (page) => page.locator("details").filter({ hasText: "not sent" });
/** A press straight after the list has moved is ignored, so this waits as a person would. */
const settled = (page) => page.waitForTimeout(750);

for (const [width, size] of [[320, 20], [320, 30], [390, 20], [390, 30]])
  test(`messages for singers who have gone fit and read well at ${width} wide, ${size} px`, async () => {
    const { page, close } = await open({ width, size, unsent: goneTwice() });
    const entry = notSent(page), summary = entry.locator("summary");
    await summary.waitFor();
    assert.equal(await summary.innerText(), "4 messages not sent");
    assert.equal(await entry.getByText("The same words").first().isVisible(), false, "it stays closed until it is wanted");
    await summary.tap();
    await entry.getByText("Terminal closed").waitFor();
    assert.equal(await entry.locator("b").count(), 0, "words are never markup");
    assert.deepEqual(await entry.evaluate((el) => [...el.querySelectorAll("button, summary")].filter((e) => {
      const { width, height } = e.getBoundingClientRect();
      return width < 44 || height < 44;
    }).length), 0);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("main *")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display === "block" && !e.classList.contains("sr-only"))), false, "nothing runs off the side");
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), []);
    await entry.evaluate((el) => el.scrollIntoView());
    await page.screenshot({ path: shots + `unsent-${width}-${size}.png` });
    await close();
  });

test("with nothing left unsent there is no entry, and it comes and goes with the messages", async () => {
  const { page, row, close } = await open();
  await row("Wren").waitFor();
  assert.equal(await notSent(page).count(), 0);
  world.unsent = goneTwice().slice(1);
  await notSent(page).waitFor({ timeout: 7000 });
  world.unsent = [];
  await notSent(page).waitFor({ state: "detached", timeout: 7000 });
  await close();
});

test("removing takes one message by its ID, even beside the same name and words, and nothing is ever sent", async () => {
  const { page, close } = await open({ unsent: goneTwice() });
  const entry = notSent(page);
  await entry.locator("summary").tap();
  assert.deepEqual(await entry.getByRole("heading").allInnerTexts(), ["Not sent to Rook", "Not sent to Rook"]);
  assert.deepEqual(await entry.getByRole("button").allInnerTexts(), ["Copy", "Remove", "Copy", "Remove", "Copy", "Remove"], "a message on its way has no buttons, and none can be sent");
  await settled(page);
  const second = entry.locator("section").nth(1).getByRole("button", { name: "Remove: The same words" });
  // The second press falls where another message may now be.
  await second.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByRole("status").filter({ hasText: "Removed." }).waitFor();
  await entry.getByText("3 messages not sent").waitFor();
  assert.deepEqual(world.removed, ['{"remove":"bbbb2222.2"}']);
  assert.equal(await entry.getByText("The same words").count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "SUMMARY");
  // The list has just moved, so a tap that was already on its way does nothing.
  await entry.getByRole("button", { name: /^Remove/ }).first().tap();
  assert.equal(world.removed.length, 1);
  assert.deepEqual([...new Set(world.asked)].filter((ask) => ask.startsWith("POST")), ["POST /api/talk/queue"]);
  await close();
});

test("removing the last message takes the entry away and leaves the keyboard at the top", async () => {
  const { page, close } = await open({ unsent: [{ name: "Rook", items: [{ id: "aaaa1111.1", text: "One", photos: 0 }] }] });
  await notSent(page).locator("summary").tap();
  await settled(page);
  await page.getByRole("button", { name: "Remove: One" }).tap();
  await notSent(page).waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1");
  await close();
});

test("copying gives the exact words, says so, and leaves the message there", async () => {
  const { page, close } = await open({ unsent: goneTwice() });
  await page.evaluate(() => {
    window.taken = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => { if (window.blocked) throw Error("no"); taken.push(words); } } });
  });
  await notSent(page).locator("summary").tap();
  await page.getByRole("button", { name: /^Copy: <b>kettle/ }).tap();
  await page.getByRole("button", { name: /^Copied: <b>kettle/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.taken), [goneTwice()[0].items[0].text]);
  await page.evaluate(() => (window.blocked = true));
  await page.getByRole("button", { name: "Copy: The same words" }).first().tap();
  await page.getByRole("status").filter({ hasText: "Couldn’t copy." }).waitFor();
  assert.deepEqual(world.removed, []);
  await close();
});

test("a removal that fails keeps the message and says so, and one whose answer is lost isn't tried again", async () => {
  const { page, close } = await open({ unsent: goneTwice(), refuse: 409 });
  // Counted in the page, because a browser can repeat a request itself when its connection drops.
  let pressed = 0;
  page.on("request", (one) => one.method() === "POST" && pressed++);
  await notSent(page).locator("summary").tap();
  const first = page.getByRole("button", { name: /^Remove: <b>kettle/ }), says = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  await settled(page);
  await first.tap();
  await says("That message has gone, or is on its way.");
  world.refuse = 503;
  await first.tap();
  await says("Not confirmed. Check the list before trying again.");
  assert.equal(await notSent(page).locator("li").count(), 4);
  Object.assign(world, { refuse: 0, lost: true });
  await first.tap();
  await notSent(page).getByText("3 messages not sent").waitFor();
  assert.equal(pressed, 3);
  assert.deepEqual([...new Set(world.removed)], ['{"remove":"aaaa1111.1"}']);
  assert.equal(await page.getByText("Not confirmed").count(), 0, "the list has answered it");
  await close();
});

test("a refusal takes the unsent words away, and a dropped connection leaves them", async () => {
  const { page, close } = await open({ unsent: goneTwice() });
  await notSent(page).locator("summary").tap();
  world.status = 0;
  await page.getByRole("alert").filter({ hasText: "may be out of date" }).waitFor({ timeout: 7000 });
  assert.equal(await page.getByText("Terminal closed").count(), 1);
  world.status = 403;
  await page.getByText("This device isn’t allowed to read conversations.").waitFor({ timeout: 7000 });
  assert.equal(await notSent(page).count(), 0);
  assert.equal((await page.content()).includes("kettle"), false);
  assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("kettle")), false);
  await close();
});

test("a tap that lands just after singers join above removes nothing", async () => {
  const { page, close } = await open({ agents: everyone().slice(0, 2), unsent: goneTwice() });
  await notSent(page).locator("summary").tap();
  await settled(page);
  // Presses as soon as the list has grown, faster than a test can from outside.
  await page.evaluate(() => {
    new MutationObserver((_, watch) => {
      if (document.querySelectorAll("ul[aria-label=Singers] li").length < 4) return;
      watch.disconnect();
      requestAnimationFrame(() => {
        for (const one of document.querySelectorAll("details button[aria-label^=Remove]")) one.click();
        window.pressed = true;
      });
    }).observe(document.body, { childList: true, subtree: true });
  });
  world.agents = everyone().slice(0, 4);
  await page.waitForFunction(() => window.pressed, null, { timeout: 7000 });
  await page.waitForTimeout(300);
  assert.deepEqual(world.removed, []);
  await settled(page);
  await page.getByRole("button", { name: "Remove: The same words" }).first().tap();
  await notSent(page).getByText("3 messages not sent").waitFor();
  assert.deepEqual(world.removed, ['{"remove":"aaaa1111.2"}'], "a moment later it works again");
  await close();
});

test("coming back from a conversation, unsent words wait for the Mac to allow them again", async () => {
  const { page, row, back, close } = await open({ unsent: goneTwice() });
  await notSent(page).waitFor();
  await row("Wren").tap();
  await page.getByText("The invented song of Wren.").waitFor();
  Object.assign(world, { status: 403, wait: 1000 });
  await back.tap();
  await row("Wren").waitFor();
  assert.equal(await notSent(page).count(), 0, "not from before the look that is on its way");
  await page.getByText("This device isn’t allowed to read conversations.").waitFor();
  assert.equal(await notSent(page).count(), 0);
  Object.assign(world, { status: 200, wait: 0 });
  await notSent(page).waitFor({ timeout: 7000 });
  await close();
});

test("a removal that finishes after access is refused doesn't bring the words back", async () => {
  const { page, close } = await open({ unsent: goneTwice(), slow: 6500 });
  await notSent(page).locator("summary").tap();
  await settled(page);
  await page.evaluate(() => {
    window.back = 0;
    new MutationObserver(() => {
      const refused = document.body.innerText.includes("isn’t allowed");
      if (refused) window.refused = true;
      if (window.refused && document.body.textContent.includes("kettle")) window.back++;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const done = page.waitForResponse((one) => one.url().endsWith("/talk/queue"), { timeout: 9000 });
  await page.getByRole("button", { name: "Remove: The same words" }).first().tap();
  world.status = 403;
  await page.getByText("This device isn’t allowed to read conversations.").waitFor({ timeout: 6000 });
  world.wait = 1000;
  await done;
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.back), 0);
  await close();
});

test("when a message goes by itself, the keyboard moves to what is left", async () => {
  const { page, close } = await open({ unsent: goneTwice() });
  await notSent(page).locator("summary").tap();
  await page.getByRole("button", { name: /^Copy: <b>kettle/ }).focus();
  const at = (tag) => page.waitForFunction((tag) => document.activeElement.tagName === tag, tag, { timeout: 7000 });
  world.unsent = goneTwice().slice(1);
  await at("SUMMARY");
  world.unsent = [];
  await at("H1");
  await close();
});

const rich = { turns: [{ id: "a/0", by: "Wren", text: "The invented song of Wren.\n\nSee docs/score.md and [the hall](https://example.test/hall).\n\n```\n" + "la ".repeat(200) + "\n```" }] };
/** Fails one look at the conversation and waits for the page to say so, then lets the Mac answer again. */
async function blip(page, during) {
  world.lost = true;
  await page.getByText("Can’t reach the Mac.").first().waitFor({ state: "attached", timeout: 9000 });
  await during?.();
  world.lost = false;
  await page.waitForFunction(() => !document.body.textContent.includes("Can’t reach the Mac."), null, { timeout: 9000 });
}

test("typing or a dropped look leaves code, links and focus in messages as they were", async () => {
  const { page, close } = await open({ query: "&agent=t1", talk: rich });
  const code = page.getByRole("group", { name: "Code block" }), link = page.getByRole("link", { name: "the hall" });
  await code.waitFor();
  await page.evaluate(() => {
    const block = document.querySelector("[aria-label='Code block']");
    window.scrolled = [block, ...block.querySelectorAll("*")].find((el) => (el.scrollLeft = 120) && el.scrollLeft > 0);
  });
  assert.equal(await page.evaluate(() => window.scrolled?.scrollLeft), 120);
  await page.getByRole("textbox").pressSequentially("Hi");
  assert.deepEqual(await page.evaluate(() => [window.scrolled.isConnected, window.scrolled.scrollLeft]), [true, 120]);
  await link.focus();
  await blip(page);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "the hall");
  await close();
});

test("a file stays open and in place through a dropped look, and closing it returns to its link", async () => {
  const { page, close } = await open({ query: "&agent=t1", talk: rich });
  const file = page.locator(".open-file"), sheet = page.getByRole("dialog");
  await file.press("Enter");
  await sheet.getByText("A quiet entrance.").first().waitFor();
  await sheet.evaluate((el) => (el.scrollTop = 200));
  await blip(page, async () => assert.equal(await sheet.evaluate((el) => el.scrollTop), 200));
  assert.equal(await sheet.evaluate((el) => el.scrollTop), 200);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "docs/score.md");
  await close();
});

test("a file closes for good when somebody else takes the singer's place, and the heading names them", async () => {
  const { page, close } = await open({ query: "&agent=t1", talk: rich });
  await page.getByRole("heading", { name: "Wren" }).waitFor();
  await page.locator(".open-file").press("Enter");
  await page.getByRole("dialog").getByText("A quiet entrance.").first().waitFor();
  world.talk = { ...rich, name: "Robin", draftKey: "draft-Robin" };
  await page.getByRole("textbox", { name: "Message Robin" }).waitFor({ state: "attached", timeout: 9000 });
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByRole("heading", { level: 1, name: "Robin" }).waitFor();
  world.talk = rich;
  await page.getByRole("heading", { level: 1, name: "Wren" }).waitFor({ timeout: 9000 });
  assert.equal(await page.getByRole("dialog").count(), 0);
  await close();
});

test("a refusal takes the usage row away too, and the tab is named Chorale", async () => {
  const { page, close } = await open({ plans: { plans: [{ name: "Codex", limits: [{ name: "Week", used: 10, resetsAt: null, minutes: 10080, at: Date.now() }] }] } });
  await page.locator("summary").filter({ hasText: "Usage" }).waitFor();
  assert.equal(await page.title(), "Chorale");
  world.status = 403;
  await page.getByText("This device isn’t allowed").waitFor({ timeout: 9000 });
  assert.equal(await page.locator("summary").count(), 0);
  await close();
});

test("once access is refused, a dropped connection doesn't bring anything back, in the list or a conversation", async () => {
  const look = async (part, words) => {
    await part.page.getByText(words).first().waitFor();
    world.status = 403;
    await part.page.getByText(words).first().waitFor({ state: "detached", timeout: 9000 });
    Object.assign(world, { status: 0, lost: true });
    await part.page.getByText("Can’t reach the Mac").first().waitFor({ timeout: 9000 });
    assert.equal(await part.page.getByText(words).count(), 0, words);
    await part.close();
  };
  const list = await open({ unsent: goneTwice() });
  await notSent(list.page).locator("summary").tap();
  await look(list, "The same words");
  await look(await open({ query: "&agent=t1" }), "The invented song of Wren.");
});

test("a refusal is said once and stays still while the Mac is asked again", async () => {
  // Slow answers, so there is time to see what the page says in between.
  for (const [query, every] of [["", 5000], ["&agent=t1", 4000]]) {
    const { page, close } = await open({ query, unsent: goneTwice(), wait: 300 });
    await page.getByText(query ? "The invented song of Wren." : "4 messages not sent").waitFor();
    world.status = 403;
    await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor({ timeout: 9000 });
    const before = world.asked.length;
    const changed = await page.evaluate((time) => new Promise((done) => {
      let count = 0;
      const watch = new MutationObserver((all) => (count += all.length));
      watch.observe(document.querySelector("main"), { childList: true, subtree: true, characterData: true });
      setTimeout(() => (watch.disconnect(), done(count)), time);
    }), every + 1000);
    assert.ok(world.asked.length > before, "it asked again");
    assert.equal(changed, 0, query || "the list");
    world.status = 200;
    await page.getByText("isn’t allowed").waitFor({ state: "detached", timeout: 9000 });
    await close();
  }
});

const gone = {
  singers: [{ id: "1893456000000-0123456789ab", name: "Invented Lark", canCall: true }, { id: "1893456000000-ba9876543210", name: "Invented Lark", canCall: false, command: "cd '/pretend/" + "long-folder/".repeat(8) + "' && claude --resume made-up" }],
  june: { running: false, command: "codex resume made-up" },
};
for (const [width, size] of [[390, 20], [320, 30]])
  test(`who has gone home is asked for only when opened, and each has a way back, at ${width} wide, ${size} px`, async () => {
    const { page, row, close } = await open({ width, size, away: gone });
    await row("Wren").waitFor();
    const fold = page.locator("summary").filter({ hasText: "Gone home" });
    assert.equal(world.asked.includes("GET /api/away"), false);
    await fold.tap();
    const list = page.getByRole("list", { name: "Gone home" });
    await list.getByText("June isn’t running right now.").waitFor();
    assert.equal(await list.getByRole("listitem").count(), 3);
    await page.getByText("codex resume made-up").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}gone-${width}-${size}.png` });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
    // Two who share a name are told apart by their own IDs.
    await page.getByRole("button", { name: "Call Invented Lark back" }).tap();
    await page.getByText("Invented Lark is on the way back. Press “Look again” in a moment.").waitFor();
    // The button has gone, so the place she was at is the words that took over from it.
    assert.match(await page.evaluate(() => document.activeElement.textContent), /on the way back/);
    assert.deepEqual(world.called, [{ id: gone.singers[0].id, act: "call" }]);
    assert.match(page.url(), /\/react\/$/);
    world.away = { singers: [], june: { running: true } };
    await page.getByRole("button", { name: "Look again" }).tap();
    await page.getByText("Nobody has gone home.").waitFor();
    assert.equal(await list.count(), 0);
    await close();
  });

test("a refusal takes away the list of who has gone, and trouble is said", async () => {
  const { page, row, close } = await open({ away: 503 });
  await row("Wren").waitFor();
  await page.locator("summary").filter({ hasText: "Gone home" }).tap();
  await page.getByText("The Mac can’t say who has gone home right now.").waitFor();
  world.away = gone;
  await page.getByRole("button", { name: "Look again" }).tap();
  await page.getByText("codex resume made-up").waitFor();
  world.away = world.status = 403;
  await page.getByRole("button", { name: "Look again" }).tap();
  await page.getByText("codex resume made-up").waitFor({ state: "detached" });
  await page.getByText("This device isn’t allowed to read conversations.").waitFor({ timeout: 8000 });
  await page.locator("summary").filter({ hasText: "Gone home" }).waitFor({ state: "detached" });
  await close();
});

const lark = gone.singers[0], opened = async (more) => {
  const stage = await open(more);
  await stage.row("Wren").waitFor();
  await stage.page.locator("summary").filter({ hasText: "Gone home" }).tap();
  return stage;
};
test("a call the Mac refuses takes the list and its commands away, and says so", async () => {
  const { page, close } = await opened({ away: gone, no: 403 });
  await page.getByRole("button", { name: "Call Invented Lark back" }).tap();
  await page.getByText("The Mac refused, so this list was put away. Press “Look again” to ask once more.").waitFor();
  assert.equal(await page.getByText(/resume/).count(), 0);
  // A look that then fails another way doesn't bring the old list back.
  world.away = 503;
  await page.getByRole("button", { name: "Look again" }).tap();
  await page.getByText("The Mac can’t say who has gone home right now.").waitFor();
  assert.equal(await page.getByText(/resume/).count(), 0);
  world.away = gone;
  world.no = 0;
  await page.getByRole("button", { name: "Look again" }).tap();
  await page.getByText("codex resume made-up").waitFor();
  await close();
});

test("nothing looks again while a call is on its way", async () => {
  let free;
  const { page, close } = await opened({ away: gone, hold: new Promise((done) => (free = done)) });
  await page.getByRole("button", { name: "Call Invented Lark back" }).tap();
  await page.getByText("Calling Invented Lark back…").waitFor();
  const looks = () => world.asked.filter((ask) => ask === "GET /api/away").length;
  // Pressed all the same, though it says it is unavailable.
  await page.getByRole("button", { name: "Look again" }).evaluate((el) => el.click());
  await page.waitForTimeout(300);
  assert.equal(looks(), 1);
  assert.equal(await page.getByRole("button", { name: "Call Invented Lark back" }).count(), 0);
  free();
  await page.getByText("Invented Lark is on the way back.").waitFor();
  await close();
});

test("what the Mac can't say about June, or about who is in a terminal, is said and never taken for an answer", async () => {
  const { page, close } = await opened({ away: { singers: [], june: null } });
  await page.getByText("The Mac can’t say right now whether June is running. Nobody else has gone home.").waitFor();
  world.away = { singers: [{ ...lark, canCall: false, unsure: true }, { ...lark, id: "1893456000000-aaaaaaaaaaaa", name: "June" }], june: null };
  await page.getByRole("button", { name: "Look again" }).tap();
  await page.getByText("Invented Lark went home, but the Mac can’t say whether their conversation is still open there.").waitFor();
  await page.getByText("Another singer called June has gone home.").waitFor();
  assert.match(await page.locator("details[open]").innerText(), /can’t say right now whether June is running/);
  assert.equal(await page.getByRole("button", { name: /^Call/ }).count(), 1);
  await close();
});

test("a refusal elsewhere on the page puts away the gone home list right away", async () => {
  let release;
  const { page, close } = await opened({ away: gone, plans: 403, usageWait: new Promise((done) => (release = done)) });
  await page.getByText("codex resume made-up").waitFor();
  await page.getByRole("button", { name: "Call Invented Lark back" }).focus();
  release();
  await page.getByText("codex resume made-up").waitFor({ state: "detached" });
  await page.getByText("The Mac can’t say who has gone home right now.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Gone home");
  assert.equal(await page.getByText(/resume/).count(), 0);
  world.status = 502;
  world.plans = 0;
  await page.waitForTimeout(200);
  assert.equal(await page.getByText(/resume/).count(), 0);
  await close();
});

test("collapsing Gone home or refusing a call returns focus to the summary", async () => {
  const { page, close } = await opened({ away: gone, no: 403 });
  const summary = page.locator("summary").filter({ hasText: "Gone home" });
  const copy = page.getByRole("button", { name: "Copy the command" }).first();
  await copy.waitFor();
  await copy.focus();
  await summary.click();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "SUMMARY");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Gone home");

  await summary.click();
  await page.getByRole("button", { name: "Call Invented Lark back" }).press("Enter");
  await page.getByText("The Mac refused, so this list was put away. Press “Look again” to ask once more.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "SUMMARY");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Gone home");
  await close();
});
