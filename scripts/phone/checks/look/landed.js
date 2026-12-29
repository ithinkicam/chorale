// Where a message landed, shown in the phone's existing post-send notice.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());

const lines = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: "m" + i,
    by: i % 2 ? "Wren" : "Cami",
    text: "Line " + i + " about the supper plan, long enough to wrap.",
  }));
const said = (text, by = "Cami") => ({ id: "said-" + Math.random().toString(36).slice(2), by, text });

async function open(more = {}, { width = 390, height = 700, size, colorScheme = "dark", scale = 1 } = {}) {
  const world = {
    name: "Wren",
    status: "idle",
    canSend: true,
    canQueue: false,
    draftKey: "one",
    key: "key",
    turns: lines(12),
    waiting: [],
    aside: [],
    landed: undefined,
    reply: { ok: true },
    rawReply: null,
    next: 1,
    ...more,
  };
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: scale,
    colorScheme,
  });
  if (size) await context.addInitScript((s) => localStorage.setItem("choraleSize", s), String(size));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://chorale.test/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (!path.includes("/api/"))
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html", "utf8") });
    if (path.endsWith("/api/agents"))
      return route.fulfill({ json: { agents: [{ address: "t2", name: world.name, face: null, status: world.status, where: "~ / 2" }] } });
    if (!/\/api\/agents\/t\d$/.test(path)) return route.fulfill({ status: 404 });
    if (request.method() === "POST") {
      const post = request.postDataJSON();
      await world.taking;
      if (post.queue) {
        world.waiting.push({ id: "aaaa." + world.next++, text: post.text, photos: 0 });
        return route.fulfill({ json: { ok: true, queued: true } });
      }
      world.turns = [...world.turns, said(post.text)];
      if (world.rawReply !== null)
        return route.fulfill({ status: 200, contentType: "text/plain", body: world.rawReply });
      return route.fulfill({ json: world.reply });
    }
    const queue = {
      waiting: world.waiting,
      aside: world.aside,
      received: [],
      note: "",
      problem: "",
      ...(world.landed ? { landed: world.landed } : {}),
    };
    return route.fulfill({
      json: {
        name: world.name,
        face: null,
        status: world.status,
        canSend: world.canSend,
        canQueue: world.canQueue,
        draftKey: world.draftKey,
        key: world.key,
        turns: world.turns,
        address: "t2",
        app: "claude-code",
        photos: true,
        transcript: true,
        queue,
      },
    });
  });
  await page.goto("https://chorale.test/chorale/?view=live&agent=t2");
  await page.locator("article").last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const send = async (text = "Shall we start with soup?") => {
    await page.locator("textarea").fill(text);
    await page.locator("#send").tap();
  };
  const notice = () => page.locator("#notice");
  const look = () =>
    page.evaluate(async () => {
      while (current.polling) await new Promise((r) => setTimeout(r, 10));
      await poll(current);
    });
  return {
    page,
    world,
    send,
    notice,
    look,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

const holding = (world) => {
  let go;
  world.taking = new Promise((done) => (go = done));
  return go;
};

describe("Where a message landed", { concurrency: 1, timeout: 60000 }, () => {
  test("Direct send states only what the reply proves, and announces it once", async () => {
    const cases = [
      [{ reply: { ok: true, landed: "started" } }, "Sent."],
      [{ reply: { ok: true, landed: "joined" } }, "Sent. Wren is still working and will see it."],
      [{ reply: { ok: true, landed: "none" } }, "Sent. Nothing has started yet."],
      [{ reply: { ok: true } }, "Sent."],
      [{ reply: { ok: true, landed: "maybe" } }, "Sent."],
      [{ rawReply: "" }, "Sent."],
    ];
    for (const [more, expected] of cases) {
      const view = await open(more);
      await view.page.evaluate(() => {
        window.seen = [];
        new MutationObserver(() => window.seen.push(document.querySelector("#notice").textContent)).observe(
          document.querySelector("#notice"),
          { childList: true, characterData: true, subtree: true },
        );
      });
      await view.send();
      await view.notice().filter({ hasText: expected }).waitFor();
      assert.equal(await view.notice().textContent(), expected);
      await view.look();
      await view.look();
      const seen = await view.page.evaluate(() => window.seen);
      assert.equal(seen.filter((s) => s === expected).length, 1, "VoiceOver hears it once: " + expected);
      // Typing clears it — nothing stays on screen or needs dismissing.
      await view.page.locator("textarea").fill("Next");
      assert.equal(await view.notice().textContent(), "");
      await view.close();
    }
  });

  test("An earlier session never borrows the new singer's name", async () => {
    for (const [landed, expected] of [
      ["started", "Sent to the earlier session."],
      ["joined", "Sent to the earlier session. It joined the running turn."],
      ["none", "Sent to the earlier session. Nothing has started yet."],
      [undefined, "Sent to the earlier session."],
    ]) {
      const view = await open({ reply: { ok: true, ...(landed ? { landed } : {}) } });
      const release = holding(view.world);
      await view.send();
      await view.notice().filter({ hasText: "Sending…" }).waitFor();
      Object.assign(view.world, { draftKey: "two", name: "Rook", turns: [said("Hello", "Rook")] });
      await view.look();
      await view.page.getByText("Hello").waitFor();
      release();
      await view.notice().filter({ hasText: expected }).waitFor();
      assert.equal(await view.notice().textContent(), expected);
      await view.close();
    }
  });

  test("A queued message that goes while she is looking updates once with its landing", async () => {
    const cases = [
      ["started", "Sent."],
      ["none", "Sent. Nothing has started yet."],
      [undefined, "Sent."],
    ];
    for (const [how, expected] of cases) {
      const view = await open({ status: "working", canSend: false, canQueue: true });
      await view.send("Hold this thought");
      await view.notice().filter({ hasText: "Queued." }).waitFor();
      const id = view.world.waiting[0].id;
      await view.look();
      await view.page.evaluate(() => {
        window.seen = [];
        new MutationObserver(() => window.seen.push(document.querySelector("#notice").textContent)).observe(
          document.querySelector("#notice"),
          { childList: true, characterData: true, subtree: true },
        );
      });
      Object.assign(view.world, {
        waiting: [],
        turns: [...view.world.turns, said("Hold this thought")],
        landed: how ? { [id]: how } : undefined,
      });
      await view.look();
      await view.notice().filter({ hasText: expected }).waitFor();
      assert.equal(await view.notice().textContent(), expected);
      await view.look();
      const seen = await view.page.evaluate(() => window.seen);
      assert.equal(seen.filter((s) => s === expected).length, 1, "VoiceOver hears queued arrival once: " + expected);
      await view.close();
    }
  });

  test("A queued message that goes while she was away does not rewrite the notice", async () => {
    const view = await open({ status: "working", canSend: false, canQueue: true });
    await view.send("Later please");
    await view.notice().filter({ hasText: "Queued." }).waitFor();
    const id = view.world.waiting[0].id;
    await view.look();
    await view.page.evaluate(() => {
      const real = Date.now;
      Date.now = () => real() + 60000;
    });
    Object.assign(view.world, {
      waiting: [],
      turns: [...view.world.turns, said("Later please")],
      landed: { [id]: "started" },
    });
    await view.look();
    assert.equal(await view.notice().textContent(), "Queued.");
    await view.close();
  });

  test("Largest text at narrow width wraps cleanly in dark mode", async () => {
    await mkdir("artifacts/landed", { recursive: true });
    for (const [label, landed, width, size, expected] of [
      ["narrow-joined", "joined", 320, 30, "Sent. Wren is still working and will see it."],
      ["narrow-started", "started", 320, 30, "Sent."],
      ["phone-joined", "joined", 390, 20, "Sent. Wren is still working and will see it."],
    ]) {
      const view = await open({ reply: { ok: true, landed } }, { width, size, colorScheme: "dark", scale: 2 });
      await view.send();
      await view.notice().filter({ hasText: expected }).waitFor();
      const metrics = await view.page.evaluate(() => {
        const el = document.querySelector("#notice");
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          clipped: el.scrollHeight > el.clientHeight + 1,
          text: el.textContent,
        };
      });
      assert.equal(metrics.overflowX, false, label + " horizontal overflow");
      assert.equal(metrics.clipped, false, label + " notice clipped");
      assert.equal(metrics.text, expected);
      await view.page.screenshot({ path: `artifacts/landed/${label}.png` });
      await view.close();
    }
  });
});
