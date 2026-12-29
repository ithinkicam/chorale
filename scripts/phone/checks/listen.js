// What a screen reader is told, and where it is left, as the phone page changes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const html = await readFile(new URL("../../../artifacts/phone/index.html", import.meta.url), "utf8");
const request = (n = "a", text = "Put supper on the made-up calendar?") => ({
  id: n.repeat(32), heading: "Wren is asking for permission", text, cut: true, choices: ["Yes", "Yes, and don’t ask again for calendars", "No"],
});
const item = (id, text, why) => ({ id, text, photos: 0, ...(why ? { why } : {}) });
const held = () => ({ waiting: [item("q.1", "Ask about bowls"), item("q.2", "Thank you")], aside: [item("q.3", "Never mind", "Terminal closed")], received: [], note: "", problem: "" });

// Keeps every change to a live area, with whether it was on the page beforehand.
function listen() {
  window.heard = [];
  const was = new Map();
  const look = () => {
    for (const el of document.querySelectorAll("[role=status]")) {
      const there = el.checkVisibility(), words = there ? el.textContent.trim() : "";
      if (words && was.get(el)?.words !== words) window.heard.push(words + (was.has(el) && !was.get(el).there ? " (area was hidden)" : ""));
      was.set(el, { words, there });
    }
  };
  addEventListener("DOMContentLoaded", () =>
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true, attributes: true }));
}
async function open(query = "?view=live&agent=t2", { more = {}, unsent = [], width = 390, height = 700, size } = {}) {
  const world = {
    down: false, more, unsent, after: "working",
    agents: [["t2", "Wren", "idle"], ["t3", "Rowan", "idle"], ["t4", "Sage", "working"]].map(([address, name, status]) => ({ address, name, status, face: null, where: "~" })),
    turns: [{ by: "Cami", text: "What is left?" }, { by: "Wren", text: "Bowls." }, { by: "Wren", text: "And the kettle." }],
  };
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(listen);
  if (size) await page.addInitScript((n) => localStorage.setItem("choraleSize", n), size);
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (world.down) return route.fulfill({ status: 503 });
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    if (pathname.endsWith("/api/cami")) return route.fulfill({ json: { version: "1".repeat(64), profile: { pronouns: null, about: "An alto.", keepsake: "", memories: [] } } });
    if (pathname.endsWith("/api/usage")) return route.fulfill({ json: { plans: [] } });
    if (pathname.endsWith("/api/room")) return route.fulfill({ json: { notes: [], more: false } });
    if (pathname.endsWith("/api/home")) return route.fulfill({ json: { singers: [] } });
    if (pathname.endsWith("/queue")) {
      const without = (list) => list.filter((i) => i.id !== body.remove);
      if (world.more.queue) world.more.queue = { ...world.more.queue, waiting: without(world.more.queue.waiting), aside: without(world.more.queue.aside) };
      if (body.remove) world.unsent = [];
      return route.fulfill({ json: { text: "Never mind", images: [] } });
    }
    if (pathname.endsWith("/api/agents")) return route.fulfill({ json: { agents: world.agents, queue: { counts: {}, unsent: world.unsent, problem: "" } } });
    if (body?.answer) {
      delete world.more.request;
      world.agents[0].status = world.after;
      return route.fulfill({ json: { outcome: "moved" } });
    }
    if (pathname.endsWith("/api/bookmarks")) return route.fulfill({ json: { bookmarks: [], elsewhere: [] } });
    const { name, face, status, address } = world.agents.find((a) => pathname.endsWith("/" + a.address));
    const news = { json: { name, face, status: world.more.request ? "blocked" : status, address, key: "key", draftKey: "one", canSend: true, transcript: true, turns: world.turns, ...world.more } };
    // Held, it still tells how things were when it was asked for.
    if (world.hold) await world.hold();
    return route.fulfill(news);
  });
  await page.goto("https://chorale.test/chorale/" + query);
  if (!query) await page.getByRole("link", { name: /^Wren Idle/ }).waitFor();
  else await page.locator(query.includes("live") ? "article" : "main > *").last().waitFor();
  return {
    page, world,
    heard: () => page.evaluate(() => window.heard.splice(0)),
    focus: () => page.evaluate(() => { const { activeElement: a } = document; return a === document.body ? "nowhere" : a.id || a.tagName + " " + a.textContent; }),
    press: async (target) => (await target.focus(), page.keyboard.press("Enter")),
    until: (words) => page.waitForFunction((w) => window.heard.some((h) => h.includes(w)), words),
    close: async () => (assert.deepEqual(errors, []), context.close()),
  };
}

describe("By ear", { concurrency: 4, timeout: 50000 }, () => {
  test("A request is announced by name, never by its words, and so is the next one", async () => {
    const { page, world, heard, until, close } = await open();
    await heard();
    world.agents[0].status = "blocked";
    world.more = { canSend: false, request: request() };
    await until("Wren has a request open");
    assert.doesNotMatch((await heard()).join(), /supper|calendar/);
    world.more = { canSend: false, request: request("b") };
    await until("Wren has a request open");
    await page.waitForTimeout(3500);
    assert.equal((await heard()).length, 1, "it is said once");
    world.more = { canSend: false, request: { ...request("c"), choices: [] } };
    await until("Wren is waiting");
    assert.doesNotMatch((await heard()).join(), /request open/, "nothing here can be answered");
    await close();
  });

  test("An answer is never followed by the news that the singer still needs one", async () => {
    const { page, world, heard, focus, press, until, close } = await open(undefined, { more: { canSend: false, request: request() } });
    world.agents[0].status = "blocked";
    await page.waitForTimeout(4200);
    await heard();
    await press(page.getByRole("button", { name: "Yes", exact: true }));
    await until("has moved on");
    assert.doesNotMatch((await heard()).join(), /is waiting/);
    assert.equal(await focus(), "notice");
    await close();
  });

  for (const [kind, down] of [["news", false], ["failure", true]])
    test(`A check asked for before an answer brings no old ${kind} after it`, async () => {
      const { page, world, heard, until, close } = await open(undefined, { more: { canSend: false, request: request() } });
      await page.waitForTimeout(1100);
      let asked, release;
      const leaving = new Promise((resolve) => (asked = resolve));
      const held = new Promise((resolve) => (release = resolve));
      world.hold = () => (delete world.hold, asked(), held);
      if (down) await page.evaluate(() => {
        const real = fetch;
        window.fetch = async (...all) => {
          const res = await real(...all);
          if (window.failing && !all[1]?.method) { window.failing = false; throw 0; }
          return res;
        };
      });
      await leaving;
      await heard();
      await page.getByRole("button", { name: "Yes", exact: true }).tap();
      await until("has moved on");
      if (down) await page.evaluate(() => (window.failing = true));
      release();
      await page.waitForTimeout(1200);
      const words = (await heard()).join();
      assert.doesNotMatch(words, /has a request open|is waiting|Can’t reach/);
      assert.equal(await page.locator(".request").count(), 0);
      assert.equal(await page.locator(".title small").innerText(), "Working", "it asks again without waiting");
      await close();
    });

  test("One missed check doesn't announce the same request again, or lose her place", async () => {
    const { page, world, heard, focus, until, close } = await open(undefined, { more: { canSend: false, request: request() } });
    await until("Wren has a request open");
    await page.waitForTimeout(1100);
    await page.getByRole("button", { name: "No", exact: true }).focus();
    await heard();
    world.down = true;
    await until("Can’t reach Wren");
    assert.equal(await focus(), "notice");
    world.down = false;
    await page.locator(".request").waitFor();
    await page.waitForTimeout(300);
    assert.doesNotMatch((await heard()).join(), /has a request open/);
    await close();
  });

  test("A request that changes or goes while she is on it leaves her at the heading", async () => {
    const { page, world, focus, close } = await open(undefined, { more: { canSend: false, request: request() } });
    const no = page.getByRole("button", { name: "No", exact: true });
    await page.waitForTimeout(1100);
    await no.focus();
    world.more = { canSend: false, request: { ...request("b"), heading: "Wren has another question" } };
    await page.getByText("another question").waitFor();
    assert.equal(await focus(), "H1 Wren");
    await page.waitForTimeout(1100);
    await no.focus();
    world.more = {};
    await page.locator(".request").waitFor({ state: "detached" });
    assert.equal(await focus(), "H1 Wren");
    await close();
  });

  test("The list keeps its place when a singer's status changes, and says when the Mac is out of reach", async () => {
    const { page, world, heard, focus, until, close } = await open("");
    const row = page.locator("a.agent", { hasText: "Rowan" });
    await row.focus();
    world.agents[2].status = "done";
    await page.locator(".agent", { hasText: "Done" }).waitFor();
    assert.match(await focus(), /Rowan/);
    world.agents[1].status = "blocked";
    await page.locator(".agent", { hasText: "Waiting" }).waitFor();
    assert.match(await focus(), /Rowan/, "even when the row itself changes");
    assert.equal(await page.locator(".agent").first().innerText().then((t) => t.includes("Wren")), true);
    await heard();
    world.down = true;
    await until("Can’t reach the Mac");
    await page.waitForTimeout(5300);
    assert.equal((await heard()).length, 1, "it is said once");
    await close();
  });

  test("Moving between pages starts at the new page's heading", async () => {
    const { page, focus, press, close } = await open("");
    assert.equal(await focus(), "nowhere", "opening the page takes nothing");
    await press(page.locator("a.agent", { hasText: "Wren" }));
    assert.equal(await focus(), "H1 Wren");
    await press(page.locator("a.me"));
    assert.equal(await focus(), "H1 Wren");
    await page.goBack();
    await page.locator("textarea").waitFor();
    assert.equal(await focus(), "H1 Wren");
    await press(page.locator(".back"));
    assert.equal(await focus(), "H1 The choir");
    await close();
  });

  test("Removing or editing a waiting message says so and stays by the list", async () => {
    const { page, world, focus, press, until, close } = await open(undefined, { more: { canSend: false, canQueue: true, queue: held() } });
    await page.locator("#queue summary").tap();
    await press(page.getByRole("button", { name: "Remove: Thank you" }));
    await until("Removed");
    assert.match(await focus(), /^SUMMARY/);
    await page.waitForTimeout(800);
    await press(page.getByRole("button", { name: "Edit: Never mind" }));
    await until("message box");
    assert.match(await focus(), /^SUMMARY/);
    await page.waitForTimeout(800);
    // The last one goes by itself while she is on it.
    await page.getByRole("button", { name: "Remove: Ask about bowls" }).focus();
    world.more.queue = { ...held(), waiting: [], aside: [] };
    await page.locator("#queue").waitFor({ state: "hidden" });
    assert.equal(await focus(), "H1 Wren");
    await close();
  });

  test("Opening the profile while a message is being removed causes no error", async () => {
    const { page, until, close } = await open(undefined, { more: { canSend: false, canQueue: true, queue: held() } });
    await page.locator("#queue summary").tap();
    await page.evaluate(() => {
      const real = fetch;
      window.fetch = async (...all) => (await new Promise((done) => setTimeout(done, String(all[0]).endsWith("/queue") ? 800 : 0)), real(...all));
    });
    await page.getByRole("button", { name: "Remove: Thank you" }).tap();
    await page.locator("a.me").tap();
    await page.locator("main.profile").waitFor();
    await until("Removed");
    await page.waitForTimeout(200);
    await close();
  });

  test("Copying and removing an unsent message say so", async () => {
    const { page, focus, press, until, close } = await open("", { unsent: [{ name: "Lark", items: [item("u.1", "Bring bowls", "Terminal closed")] }] });
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }));
    await page.getByRole("button", { name: "Copy: Bring bowls" }).tap();
    await until("Copied");
    assert.equal(await page.getByRole("button", { name: "Copied: Bring bowls" }).innerText(), "Copied");
    await press(page.getByRole("button", { name: "Remove: Bring bowls" }));
    await until("Removed");
    await page.locator(".unsent").waitFor({ state: "detached" });
    assert.equal(await focus(), "H1 The choir");
    await close();
  });

  test("Latest leaves her in the conversation, and Edit leaves her on her page", async () => {
    const { page, world, press, focus, close } = await open(undefined, { height: 400 });
    world.turns = Array.from({ length: 20 }, (_, i) => ({ by: "Wren", text: "Line " + i + " about supper." }));
    await page.getByText("Line 19").waitFor();
    await page.locator("main").evaluate((el) => (el.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 })), (el.scrollTop = 0)));
    await page.locator("#latest").waitFor();
    await press(page.locator("#latest"));
    assert.match(await focus(), /^MAIN/);
    // Safari goes on naming a button for a moment after it is hidden.
    assert.equal(await page.evaluate(() => {
      const latest = document.querySelector("#latest");
      latest.hidden = false;
      latest.focus();
      latest.hidden = true;
      Object.defineProperty(document, "activeElement", { configurable: true, get: () => latest });
      rest(document.querySelector("main"));
      delete document.activeElement;
      return document.activeElement.tagName;
    }), "MAIN");
    await close();
    const own = await open("?view=cami");
    await own.press(own.page.getByRole("button", { name: "Edit" }));
    assert.match(await own.focus(), /^MAIN/);
    await own.close();
  });

  test("A notice's area is there before its words, and takes no room while empty", async () => {
    const { page, heard, close } = await open();
    assert.equal(await page.locator("#notice").evaluate((el) => el.checkVisibility() && el.offsetHeight), 0);
    await heard();
    await page.locator("textarea").fill("Hello");
    await page.locator("#send").tap();
    await page.getByText("Sent.", { exact: true }).waitFor();
    assert.deepEqual((await heard()).filter((h) => h.includes("hidden")), []);
    await close();
  });

  test("Each message says who is speaking, and dots and arrows are not read out", async () => {
    const { page, close } = await open(undefined, { more: { canSend: false, canQueue: true, queue: held() } });
    const spoken = await page.locator("body").ariaSnapshot();
    assert.match(spoken, /article "Wren":\s+- paragraph: And the kettle/);
    assert.doesNotMatch(spoken, /[▸▾●]/);
    assert.match(spoken, /Not sent|not sent/);
    await close();
    const list = await open("");
    assert.match(await list.page.locator("main").ariaSnapshot(), /link "Wren Idle/);
    await list.close();
  });

  for (const [height, keys] of [[693, false], [693, true], [393, false]])
    test(`A long request leaves the message box on screen at 320 by ${height}, largest text${keys ? ", keyboard up" : ""}`, async () => {
      const { page, close } = await open(undefined, { width: 320, height, size: 30, more: { canSend: false, request: request("a", "A long question about supper. ".repeat(12)) } });
      await page.locator(".request").waitFor();
      // iOS leaves the window as it was and makes only the visible part shorter.
      if (keys) await page.evaluate(() => {
        Object.defineProperty(visualViewport, "height", { value: 393 });
        resize();
      });
      const room = keys ? 393 : height;
      const found = await page.evaluate(() => ({
        box: document.querySelector("textarea").getBoundingClientRect().bottom,
        card: document.querySelector(".request").getBoundingClientRect().height,
        reach: (() => { const c = document.querySelector(".request"); c.scrollTop = 1e6; return c.lastChild.getBoundingClientRect().bottom <= c.getBoundingClientRect().bottom + 1; })(),
      }));
      assert.ok(found.box <= room, "the box ends at " + found.box);
      assert.ok(found.card > 100 && found.reach, JSON.stringify(found));
      await close();
    });
});
