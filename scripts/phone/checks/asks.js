// The top of the list of agents, and rows that stay where they are.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
await mkdir("artifacts", { recursive: true });
const html = await readFile(new URL("../../../artifacts/phone/index.html", import.meta.url), "utf8");
const request = { id: "a".repeat(32), heading: "Fern is asking for permission", text: "Move a made-up candle?", cut: false, choices: ["Yes", "No"] };
const names = ["June", "Rook", "Lark", "Finch", "Wilhelmina Featherstonehaugh", "Ilse", "Sage", "Fern", "Ash"];

async function open({ width = 390, height = 700, size = 20, change = () => {}, first = () => {} } = {}) {
  const agents = names.map((name, i) => ({
    address: name === "Ash" ? "mini/t9" : "t" + (i + 1), name, face: null, where: "~ / tea rota",
    status: i % 3 ? "working" : "done", pinned: name === "June", remote: name === "Ash",
  }));
  const named = (name) => agents.find((a) => a.name === name);
  const world = {
    agents, down: 0, looks: 0, held: 0, asked: [], hold: null,
    ask: (...who) => who.forEach((name) => Object.assign(named(name), { status: "blocked", request })),
    stop: (...who) => who.forEach((name) => Object.assign(named(name), { status: "blocked", request: undefined })),
    set: (name, more) => Object.assign(named(name), more),
  };
  first(world);
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((size) => {
    localStorage.setItem("choraleSize", size);
    // The page looks every five seconds, which is a long time to wait here.
    const later = window.setTimeout;
    window.setTimeout = (run, ms, ...rest) => later(run, ms === 5000 ? 300 : ms, ...rest);
    // Whether a request is still open is asked again after fifteen.
    const now = Date.now.bind(Date);
    window.ahead = 0;
    Date.now = () => now() + window.ahead;
  }, String(size));
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (world.down) return route.fulfill({ status: world.down });
    if (pathname.endsWith("/api/agents")) {
      const json = { agents: agents.map(({ request, ...a }) => a), queue: { counts: {}, unsent: [], problem: "" } };
      const { holdList, late } = world;
      if (holdList) world.held++;
      await holdList;
      await route.fulfill(holdList && late ? { status: late } : { json }).catch(() => {});
      return void world.looks++;
    }
    const agent = pathname.endsWith("/api/june") ? agents[0] : agents.find((a) => pathname.endsWith("/api/agents/" + a.address));
    if (!agent) return route.fulfill({ status: 404 });
    world.asked.push(agent.name);
    const { name, status, request: asks } = agent;
    await world.hold;
    return route.fulfill({ json: { name, status, face: null, key: "key", draftKey: "one", canSend: true, transcript: true, turns: [{ by: name, text: "Hello." }], ...(status === "blocked" && asks ? { request: asks } : {}), ...world.more } });
  });
  await change(page);
  await page.goto("https://chorale.test/chorale/");
  await page.locator(".agent").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const line = page.locator("#asking");
  return {
    page, world, line,
    says: (words) => page.waitForFunction((w) => document.querySelector("#asking")?.innerText.replace(/\s+/g, " ").trim() === w, words),
    look: async (more = 2) => {
      const from = world.looks + more;
      while (world.looks < from) await page.waitForTimeout(50);
      await page.waitForTimeout(150);
    },
    word: (name) => page.locator(".agent", { has: page.locator("b", { hasText: name }) }).locator(".status").innerText(),
    order: () => page.locator(".agent b").allInnerTexts(),
    tops: () => page.locator("#asking, main, .agent, nav").evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return [r.top, r.height]; })),
    focus: () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent),
    fits: async () => assert.deepEqual(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main, header, nav, #asking, #asking b, dialog[open], #openRequests a")].filter((el) => el.getClientRects().length && el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.tagName)), []),
    close: async () => (assert.deepEqual(errors, []), context.close()),
  };
}
const row = (page, name) => page.locator(".agent", { has: page.locator("b", { hasText: name }) });

describe("Getting her bearings", { concurrency: 4, timeout: 60000 }, () => {
  for (const [width, height, size] of [[390, 700, 20], [320, 568, 30], [1100, 800, 20], [700, 320, 26]])
    test(`Rows and the summary keep their place and height through every status, at ${width} by ${height} with ${size} pixel text`, async () => {
      const { page, world, says, look, order, tops, fits, close } = await open({ width, height, size });
      await says("No open requests Nobody is waiting");
      const before = await tops();
      assert.deepEqual(await order(), names);
      await fits();
      for (const change of [
        () => world.ask("Fern"),
        () => world.ask("Rook", "Wilhelmina Featherstonehaugh", "June", "Lark", "Finch", "Ilse", "Sage"),
        () => world.stop("Rook", "Ash"),
        ...["idle", "error", "done", "odd", "working"].map((status) => () => world.agents.forEach((a) => (a.status = status))),
        () => world.agents.forEach((a) => (a.stopped = true)),
      ]) {
        change();
        await look();
        assert.deepEqual(await tops(), before);
        assert.deepEqual(await order(), names);
        await fits();
      }
      world.agents.forEach((a) => (a.stopped = false));
      world.ask("Rook", "Fern");
      world.stop("Ash");
      await says("2 open requests 1 more waiting");
      await page.screenshot({ path: `artifacts/bearings-${width}-${size}.png` });
      await page.locator("#asking").tap();
      await fits();
      await page.screenshot({ path: `artifacts/bearings-sheet-${width}-${size}.png` });
      await close();
    });

  test("A request is counted only when its choices were read, and other stops are only waiting", async () => {
    const { world, says, word, close } = await open({ first: (w) => w.stop("Fern", "Ash") });
    await says("2 waiting Can’t tell what for");
    assert.equal(await word("Fern"), "Waiting");
    world.ask("Rook");
    await says("1 open request 2 more waiting");
    assert.equal(await word("Rook"), "Asking");
    world.set("Rook", { request: { ...request, choices: [] } });
    world.set("Fern", { status: "working" });
    world.set("Ash", { status: "working" });
    await says("1 waiting Can’t tell what for");
    await close();
  });

  test("Errors, usage stops, finished work and a request already answered are never open requests", async () => {
    const { world, says, look, line, page, close } = await open({
      first: (w) => {
        w.agents.forEach((a) => (a.status = "done"));
        w.set("Rook", { status: "error" });
        w.ask("Lark");
        w.set("Lark", { stopped: true });
      },
    });
    await says("No open requests Nobody is waiting");
    await look();
    assert.deepEqual(world.asked, [], "nobody's conversation is opened without a reason");
    assert.equal(await page.locator(".agent.waiting").count(), 0);
    world.set("Fern", { status: "blocked", request: { ...request, choices: [], answered: true } });
    await says("1 waiting Can’t tell what for");
    assert.doesNotMatch(await line.getAttribute("class") ?? "", /open/);
    await close();
  });

  test("Out of reach, refused or asleep, the page doesn't say who has a request", async () => {
    const { page, world, says, word, close } = await open({ first: (w) => w.ask("Fern") });
    await says("1 open request Fern");
    for (const down of [503, 403]) {
      world.down = down;
      await says("Not up to date Can’t check requests");
      assert.equal(await page.locator(".agent.waiting").count(), 0);
      assert.equal(await word("Fern"), "Waiting");
      await page.locator("#asking").tap();
      assert.equal(await page.locator("#openRequests a").count(), 0);
      assert.match(await page.locator("#openRequests").innerText(), /can’t say who is waiting/);
      await page.locator("#openRequests button").tap();
      world.down = 0;
      await says("1 open request Fern");
    }
    let go;
    world.holdList = new Promise((done) => (go = done));
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      ahead += 60000;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await says("Checking… One moment");
    assert.equal(await page.locator(".agent.waiting").count(), 0);
    go();
    await says("1 open request Fern");
    await close();
  });

  test("Every request has a link of its own, and Back finds the list where it was", async () => {
    const { page, world, line, says, close } = await open({ first: (w) => (w.ask("Fern", "June"), w.stop("Ash", "Rook")) });
    await says("2 open requests 2 more waiting");
    await page.locator("main").evaluate((el) => (el.scrollTop = 120));
    const at = await page.locator("main").evaluate((el) => el.scrollTop);
    await line.tap();
    assert.deepEqual(await page.locator("#openRequests b").allInnerTexts(), ["June", "Fern", "Rook", "Ash"]);
    assert.deepEqual(await page.locator("#openRequests a").evaluateAll((all) => all.map((a) => a.getAttribute("href"))), ["?view=live", "?view=live&agent=t8", "?view=live&agent=t2"]);
    assert.match(await page.locator("#openRequests div > div").innerText(), /Answer in Terminal/);
    assert.ok((await page.locator("#openRequests a, #openRequests button").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height))).every((h) => h >= 48));
    await page.locator("#openRequests a", { hasText: "Fern" }).tap();
    await page.getByRole("heading", { name: "Fern", exact: true }).waitFor();
    await page.getByRole("button", { name: "Yes", exact: true }).waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    world.set("Fern", { status: "working" });
    await page.goBack();
    await says("1 open request 2 more waiting");
    assert.equal(await page.locator("main").evaluate((el) => el.scrollTop), at);
    await close();
  });

  test("By keyboard the summary opens, closes and gives focus back, and news never takes it", async () => {
    const { page, world, line, says, look, focus, close } = await open();
    await says("No open requests Nobody is waiting");
    await line.focus();
    world.ask("Fern");
    await says("1 open request Fern");
    assert.equal(await focus(), "asking");
    await page.keyboard.press("Enter");
    assert.equal(await focus(), "openTitle");
    world.ask("Rook");
    await look();
    assert.deepEqual(await page.locator("#openRequests b").allInnerTexts(), ["Fern"], "nothing changes under a finger");
    await page.keyboard.press("Escape");
    assert.equal(await focus(), "asking");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Rook", exact: true }).waitFor();
    assert.equal(await focus(), "Rook");
    await page.goBack();
    const sage = row(page, "Sage");
    await sage.focus();
    world.ask("Sage");
    await says("3 open requests Rook, Sage, Fern");
    assert.match(await focus(), /Sage/);
    await close();
  });

  test("A tap that began before a status changed still opens its conversation", async () => {
    const { page, world, says, look, close } = await open();
    await says("No open requests Nobody is waiting");
    const spot = await row(page, "Lark").locator(".who b").boundingBox(), cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: spot.x + 5, y: spot.y + 5 }] });
    world.ask("Lark", "Fern", "Sage");
    await look();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.getByRole("heading", { name: "Lark", exact: true }).waitFor();
    await close();
  });

  test("A slow look at one agent never counts it, and only an open one is looked at every time", async () => {
    let go;
    const { page, world, says, look, close } = await open({ first: (w) => (w.ask("Fern"), (w.hold = new Promise((done) => (go = done)))) });
    await look();
    assert.equal(await row(page, "Fern").locator(".status").innerText(), "Waiting");
    go();
    world.hold = null;
    await says("1 open request Fern");
    world.asked.length = 0;
    await look(3);
    assert.ok(world.asked.length > 1);
    world.stop("Fern");
    await says("1 waiting Can’t tell what for");
    world.asked.length = 0;
    await look(6);
    assert.deepEqual(world.asked, []);
    await page.evaluate(() => (ahead += 16000));
    await look(3);
    assert.deepEqual(world.asked, ["Fern"]);
    await close();
  });

  test("A look that lands after she has been away says nothing about the request there now", async () => {
    let go;
    const { page, world, says, look, word, close } = await open({ first: (w) => (w.ask("Fern"), (w.hold = new Promise((done) => (go = done)))) });
    await look();
    const list = await page.evaluate(() => (window.first = asks.seen, asks.seen.size));
    assert.equal(list, 1);
    world.hold = null;
    await row(page, "Fern").tap();
    await page.getByRole("heading", { name: "Fern", exact: true }).waitFor();
    world.stop("Fern");
    world.holdList = new Promise((done) => setTimeout(done, 400));
    await page.goBack();
    go();
    await says("1 waiting Can’t tell what for");
    world.holdList = null;
    await look(4);
    assert.equal(await word("Fern"), "Waiting");
    await says("1 waiting Can’t tell what for");
    await close();
  });

  for (const late of [0, 503])
    test(`An older look at the list that lands last is ignored${late ? ", even when it failed" : ""}`, async () => {
      let go;
      const { page, world, says, tops, close } = await open({ first: (w) => w.stop("Fern") });
      await says("1 waiting Can’t tell what for");
      Object.assign(world, { late, holdList: new Promise((done) => (go = done)) });
      while (!world.held) await page.waitForTimeout(20);
      world.holdList = null;
      world.set("Fern", { status: "working" });
      await page.evaluate(() => {
        // No further look, so nothing puts right what the old one says.
        const later = window.setTimeout;
        window.setTimeout = (run, ms, ...rest) => (ms === 5000 ? 0 : later(run, ms, ...rest));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await says("No open requests Nobody is waiting");
      const before = await tops();
      go();
      await page.waitForTimeout(400);
      await says("No open requests Nobody is waiting");
      assert.deepEqual(await tops(), before);
      await close();
    });

  test("A sheet left open through a sleep closes, and a short look away leaves it", async () => {
    const { page, says, line, focus, close } = await open({ first: (w) => w.ask("Fern") });
    await says("1 open request Fern");
    await line.tap();
    const wake = (ms) => page.evaluate((ms) => ((ahead += ms), document.dispatchEvent(new Event("visibilitychange"))), ms);
    await wake(1000);
    assert.equal(await page.locator("#openRequests[open]").count(), 1);
    await wake(3600000);
    assert.equal(await page.locator("#openRequests[open]").count(), 0);
    assert.equal(await focus(), "asking");
    await says("1 open request Fern");
    await close();
  });

  test("Back and an alert both close the sheet", async () => {
    const { page, says, line, close } = await open({ first: (w) => w.ask("Fern") });
    await page.evaluate(() => go("?view=room"));
    await page.evaluate(() => go("?view=agents"));
    await says("1 open request Fern");
    await line.tap();
    await page.goBack();
    await page.getByRole("heading", { name: "Green Room" }).waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.goForward();
    await says("1 open request Fern");
    await line.tap();
    await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "?view=live&agent=t3" }, ports: [new MessageChannel().port1] })));
    await page.getByRole("heading", { name: "Lark", exact: true }).waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await close();
  });

  test("An agent that comes back is where it was, and a new one goes to the end", async () => {
    const { world, order, look, says, close } = await open();
    await says("No open requests Nobody is waiting");
    const [lark] = world.agents.splice(2, 1);
    await look();
    world.agents.unshift({ ...lark, address: "t44", name: "Moss" }, lark);
    await look();
    assert.deepEqual(await order(), [...names, "Moss"]);
    await close();
  });
});
