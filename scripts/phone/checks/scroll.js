import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

// Reading position and following, against a mock API with invented messages.
const browser = await chromium.launch({ channel: "chrome" });
const line = (i) => ({
  by: "Wren",
  text: "Reply " + i + ". " + "The altos want biscuits and the kettle is on. ".repeat(3),
});
const lines = (from, to) =>
  Array.from({ length: to - from }, (_, i) => line(from + i));
const jot = (i) => ({
  id: String(Date.UTC(2030, 0, 1) + i) + "-" + i.toString(16).padStart(12, "0"),
  at: Date.now(),
  text: line(i).text,
  to: null,
  project: null,
  links: [],
  author: { name: "Wren", app: "Codex", verified: true, face: null, key: "a" },
});

async function open(query = "?view=live&agent=t2", turns = lines(0, 40), diagram) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 700 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const world = { turns, notes: [], transcript: true, draftKey: "one" };
  await page.route("https://chorale.test/**", async (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: await readFile("artifacts/phone/index.html"),
    }),
  );
  if (diagram) await page.route("**/api/diagram?**", diagram);
  await page.route("**/api/room**", (route) =>
    route.fulfill({ json: { notes: world.notes, more: false } }),
  );
  await page.route("**/api/agents**", (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith("/agents")
        ? { agents: [] }
        : {
            name: "Wren",
            key: "key",
            ...(world.transcript ? { draftKey: world.draftKey } : {}),
            status: "idle",
            canSend: true,
            transcript: world.transcript,
            turns: world.transcript ? world.turns : [],
          },
    }),
  );
  const polled = async (times = 1) => {
    for (let i = 0; i < times; i++)
      await page.waitForResponse((r) => /api\/(room|agents\/t2)/.test(r.url()));
    await page.waitForTimeout(80);
  };
  world.notes = turns.map((_, i) => jot(i));
  await page.goto("https://chorale.test/chorale/" + query);
  await page.locator("article").last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return {
    page,
    world,
    polled,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const gap = (page) =>
  page.locator("main").evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight);
// The first words on screen, and how far they are from the top.
const place = (page) =>
  page.evaluate(() => {
    const top = document.querySelector("main").getBoundingClientRect().top;
    const p = [...document.querySelectorAll("article p:not(.meta)")].find(
      (el) => el.getBoundingClientRect().bottom > top,
    );
    return { text: p.textContent.slice(0, 9), y: p.getBoundingClientRect().top - top };
  });
async function scrollTo(page, y) {
  await page.locator("main").evaluate((m, y) => (m.scrollTop = y), y);
  await page.locator("#latest").waitFor();
  await page.waitForTimeout(80);
}
const stayed = (now, was, slack = 2) =>
  assert.ok(
    now.text === was.text && Math.abs(now.y - was.y) <= slack,
    `was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`,
  );
const touch = (page, type) =>
  page.locator("main").evaluate((m, type) => {
    const at = new Touch({ identifier: 1, target: m, clientX: 90, clientY: 300 });
    const on = type === "touchstart" ? [at] : [];
    m.dispatchEvent(new TouchEvent(type, { touches: on, changedTouches: [at], bubbles: true }));
  }, type);

describe("Reading position", { concurrency: true, timeout: 50000 }, () => {
  after(() => browser.close());

  test("The message being read stays when it drops out of the latest forty", async () => {
    const { page, world, polled, close } = await open();
    await scrollTo(page, 30);
    const was = await place(page);
    world.turns = lines(6, 46);
    await page.getByText("↓ New reply").waitFor();
    stayed(await place(page), was);
    assert.match(await page.locator("article").last().innerText(), /Reply 45/);
    await page.locator("#latest").tap();
    assert.ok((await gap(page)) < 3);
    await polled();
    assert.equal(await page.locator("article").count(), 40);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("More new messages than the window holds leave the page alone until Latest", async () => {
    const { page, world, close } = await open();
    await scrollTo(page, 900);
    const was = await place(page);
    world.turns = lines(100, 140);
    await page.getByText("↓ New reply").waitFor();
    stayed(await place(page), was);
    await page.locator("#latest").tap();
    assert.match(await page.locator("article").last().innerText(), /Reply 139/);
    assert.equal(await page.locator("article").count(), 40);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("A transcript that goes missing for a moment doesn't cost the reader their place", async () => {
    const { page, world, polled, close } = await open();
    await scrollTo(page, 900);
    const was = await place(page);
    world.transcript = false;
    await page.getByText(/Can’t find .+ conversation/).waitFor();
    stayed(await place(page), was);
    world.transcript = true;
    await polled(2);
    stayed(await place(page), was);
    assert.equal(await page.locator("#latest").isVisible(), true);
    await close();
  });

  test("A new conversation still opens at its own end", async () => {
    const { page, world, close } = await open();
    await scrollTo(page, 900);
    world.draftKey = "two";
    world.turns = lines(200, 230);
    await page.getByText("Reply 229").waitFor();
    assert.equal(await page.locator("article").count(), 30);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("A reply that grows while it is being read holds still, even as older ones drop off", async () => {
    const long = "A long answer. " + "Then the tenors came in early again. ".repeat(60);
    const { page, world, polled, close } = await open(undefined, [...lines(0, 39), { by: "Wren", text: long }]);
    const y = await page.locator("main").evaluate((m) => m.scrollHeight - m.clientHeight - 300);
    await scrollTo(page, y);
    const was = await place(page);
    assert.match(was.text, /A long/);
    await page.locator("article").last().locator("p").evaluate((p) => (p.dataset.kept = "yes"));
    world.turns = [...lines(3, 39), { by: "Wren", text: long + "And the basses followed. ".repeat(20) }];
    await page.getByText("And the basses followed.").waitFor();
    await polled();
    stayed(await place(page), was);
    assert.equal(await page.locator("[data-kept]").count(), 1);
    await close();
  });

  test("Content that grows after the page reaches the end doesn't stop it following", async () => {
    for (const query of ["?view=live&agent=t2", "?view=room"]) {
      const { page, world, close } = await open(query);
      assert.ok((await gap(page)) < 3);
      await page.locator("main").evaluate(async (m) => {
        const frame = () => new Promise(requestAnimationFrame);
        m.scrollTop = m.scrollHeight - 5;
        m.querySelector("article:last-of-type").style.paddingBottom = "70px";
        m.dispatchEvent(new Event("scroll"));
        await frame();
        await frame();
      });
      world.turns = [...world.turns, { by: "Wren", text: "One more" }];
      world.notes = [...world.notes, { ...jot(90), text: "One more" }];
      await page.getByText("One more").waitFor();
      await page.waitForTimeout(80);
      assert.ok((await gap(page)) < 3, query);
      await close();
    }
  });

  test("A finger on the page is never pulled along, and following goes on once it lifts", async () => {
    for (const query of ["?view=live&agent=t2", "?view=room"]) {
      const { page, world, polled, close } = await open(query);
      await polled();
      await touch(page, "touchstart");
      const was = await place(page);
      world.turns = [...world.turns, line(41), line(42)];
      world.notes = [...world.notes, jot(41), jot(42)];
      await page.getByText("Reply 42").waitFor();
      stayed(await place(page), was);
      await touch(page, "touchend");
      await page.waitForTimeout(80);
      assert.ok((await gap(page)) < 3, query);
      await close();
    }
  });

  test("A slow drag up counts as reading, with or without a finger down", async () => {
    for (const finger of [true, false]) {
      const { page, world, close } = await open();
      if (finger) await touch(page, "touchstart");
      await page.locator("main").evaluate(async (m) => {
        for (let i = 0; i < 60; i++) {
          m.scrollTop -= 1;
          await new Promise(requestAnimationFrame);
        }
      });
      await page.locator("#latest").waitFor();
      const was = await place(page);
      if (finger) await touch(page, "touchend");
      world.turns = [...world.turns, line(41)];
      await page.getByText("↓ New reply").waitFor();
      stayed(await place(page), was);
      await close();
    }
  });

  test("A quick flick up isn't undone when the finger lifts or a reply lands first", async () => {
    const { page, close } = await open();
    for (const lift of [true, false]) {
      const moved = await page.locator("main").evaluate((m, lift) => {
        const at = new Touch({ identifier: 1, target: m, clientX: 90, clientY: 300 });
        const send = (type, touches) =>
          m.dispatchEvent(new TouchEvent(type, { touches, changedTouches: [at], bubbles: true }));
        send("touchstart", [at]);
        const from = m.scrollTop;
        m.scrollTop -= 60;
        if (lift) send("touchend", []);
        else window.dispatchEvent(new Event("resize"));
        const by = from - m.scrollTop;
        send("touchend", []);
        return by;
      }, lift);
      assert.equal(moved, 60);
      await page.locator("#latest").tap();
    }
    await close();
  });

  test("A finger on words that are redrawn doesn't stop the page following", async () => {
    const { page, world, close } = await open(undefined, [...lines(0, 39), { by: "Wren", text: "Try the **biscuits**" }]);
    await page.locator("article strong").last().evaluate((el) => {
      window.held = el;
      const at = new Touch({ identifier: 1, target: el, clientX: 90, clientY: 300 });
      el.dispatchEvent(new TouchEvent("touchstart", { touches: [at], changedTouches: [at], bubbles: true }));
    });
    world.turns = [...lines(0, 39), { by: "Wren", text: "Try the **biscuits** while they are warm" }];
    await page.getByText("while they are warm").waitFor();
    await page.evaluate(() => {
      const at = new Touch({ identifier: 1, target: window.held, clientX: 90, clientY: 300 });
      window.held.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [at], bubbles: true }));
    });
    world.turns = [...world.turns, line(41), line(42)];
    await page.getByText("Reply 42").waitFor();
    await page.waitForTimeout(80);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("A short message repeated much later doesn't join two distant parts", async () => {
    const yes = { by: "Cami", text: "yes" };
    for (const talk of [[...lines(0, 3), yes, ...lines(3, 39)], [...lines(0, 39), yes]]) {
      const { page, world, close } = await open(undefined, talk);
      await scrollTo(page, 900);
      const was = await place(page);
      world.turns = [yes, ...lines(100, 139)];
      await page.getByText("↓ New reply").waitFor();
      stayed(await place(page), was);
      assert.equal(await page.getByText("Reply 138").count(), 0);
      await page.locator("#latest").tap();
      assert.match(await page.locator("article").last().innerText(), /Reply 138/);
      await close();
    }
  });

  test("Turning the phone or shrinking the window while caught up keeps following", async () => {
    for (const query of ["?view=live&agent=t2", "?view=room"]) {
      const { page, world, close } = await open(query);
      for (const [width, height] of [[700, 390], [390, 700], [390, 400], [390, 700]]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(120);
        assert.ok((await gap(page)) < 3, `${query} at ${width} by ${height}`);
        assert.equal(await page.locator("#latest").isVisible(), false);
      }
      await page.setViewportSize({ width: 700, height: 390 });
      world.turns = [...world.turns, line(41)];
      world.notes = [...world.notes, jot(41)];
      await page.getByText("Reply 41").waitFor();
      await page.waitForTimeout(80);
      assert.ok((await gap(page)) < 3, query);
      await close();
    }
  });

  test("Larger text, a turned phone and the keyboard keep the words being read on screen", async () => {
    const { page, polled, close } = await open();
    await scrollTo(page, 2400);
    const was = await place(page);
    const same = async (step) => {
      const now = await place(page);
      assert.equal(now.text, was.text, step);
    };
    await page.locator(".aa").tap();
    for (let i = 0; i < 3; i++) await page.locator("#more").tap();
    await same("larger text");
    for (let i = 0; i < 3; i++) await page.locator("#less").tap();
    await page.locator("#finished").tap();
    await same("smaller text");
    await page.setViewportSize({ width: 700, height: 390 });
    await page.waitForTimeout(120);
    await same("turned");
    await page.setViewportSize({ width: 390, height: 700 });
    await page.waitForTimeout(120);
    await same("turned back");
    await page.setViewportSize({ width: 390, height: 400 });
    await page.waitForTimeout(120);
    await same("keyboard");
    await page.locator("#latest").tap();
    await page.setViewportSize({ width: 390, height: 700 });
    await page.setViewportSize({ width: 390, height: 400 });
    await polled();
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("A check that finds nothing new leaves the scroll position untouched", async () => {
    const { page, polled, close } = await open();
    await scrollTo(page, 900);
    await page.locator("main").evaluate((m) => {
      const own = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
      window.writes = 0;
      Object.defineProperty(m, "scrollTop", {
        get: () => own.get.call(m),
        set: (y) => (window.writes++, own.set.call(m, y)),
      });
    });
    await polled(2);
    assert.equal(await page.evaluate(() => window.writes), 0);
    await close();
  });

  test("A diagram that arrives late doesn't move the words, or the end", async () => {
    const drawn = { by: "Wren", text: "First\n```mermaid\nflowchart TD\n A --> B\n```" };
    for (const reading of [true, false]) {
      let arrive;
      const late = new Promise((resolve) => (arrive = resolve));
      const { page, close } = await open(undefined, [drawn, ...lines(1, 12)], async (route) => {
        await late;
        await route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="600"/>',
        });
      });
      if (reading) await scrollTo(page, 500);
      assert.equal(await page.locator("img.diagram").count(), 0);
      const was = await place(page);
      arrive();
      await page.locator("img.diagram").waitFor({ state: "attached" });
      if (reading) stayed(await place(page), was);
      else assert.ok((await gap(page)) < 3);
      await close();
    }
  });

  test("Repeated short messages don't confuse where the window now starts", async () => {
    const yes = { by: "Cami", text: "yes" };
    const talk = [yes, line(1), yes, ...lines(2, 39)];
    const { page, world, close } = await open(undefined, talk);
    await scrollTo(page, 900);
    await page.locator("article").nth(8).evaluate((el) => (el.dataset.kept = "yes"));
    const was = await place(page);
    world.turns = [...talk.slice(2), line(50)];
    await page.getByText("↓ New reply").waitFor();
    stayed(await place(page), was);
    assert.equal(await page.locator("[data-kept]").count(), 1);
    await close();
  });

  test("Identical replies rolling past the window leave the one being read where it was", async () => {
    const pair = [{ by: "Cami", text: "yes" }, { by: "Wren", text: "Done. ".repeat(60) }];
    const pairs = (n) => Array.from({ length: n }, () => pair).flat();
    // All alike, alike at the end, and alike at the start, by a little and by most of a window.
    for (const [before, after] of [
      [pairs(20), [...pairs(19), line(50), line(51)]],
      [pairs(20), [...pairs(3), ...lines(50, 84)]],
      [[...lines(0, 20), ...pairs(10)], [...lines(6, 20), ...pairs(13)]],
      [[...lines(0, 20), ...pairs(10)], pairs(20)],
      [[...pairs(10), ...lines(0, 20)], [...pairs(7), ...lines(0, 20), ...pairs(3)]],
    ]) {
      const { page, world, polled, close } = await open(undefined, before);
      const y = await page.locator("main").evaluate((m) => (m.scrollHeight - m.clientHeight) / 2);
      await scrollTo(page, y);
      const mark = () => page.evaluate(() => {
        const top = document.querySelector("main").getBoundingClientRect().top;
        window.reading ??= [...document.querySelectorAll("article")].find((el) => el.getBoundingClientRect().bottom > top);
        return { text: String(window.reading.isConnected), y: window.reading.getBoundingClientRect().top - top };
      });
      const was = await mark();
      world.turns = after;
      await polled(2);
      stayed(await mark(), was);
      await close();
    }
  });

  // A talk as the Mac names it: every message has an ID, however alike the words.
  const talk = (from, to, words = () => null) =>
    Array.from({ length: to - from }, (_, i) => ({ ...line(from + i), ...words(from + i), id: "r" + (from + i) + "/0" }));
  const short = (i) => (i % 2 ? { by: "Wren", text: "Done." } : { by: "Cami", text: "yes" });
  const missed = "This page may have missed messages here. Look in Terminal for them.";
  const texts = (page) => page.locator("article p").allTextContents();

  test("After more messages than the window holds, the page says some may be missing, even where the words repeat", async () => {
    // The same two short messages end what is shown and start what comes after.
    const words = (i) => (i === 38 || i === 39 || i === 100 || i === 101 ? short(i) : null);
    const { page, world, polled, close } = await open(undefined, talk(0, 40, words));
    await scrollTo(page, 900);
    const was = await place(page);
    world.turns = talk(100, 140, words);
    await page.getByText(missed).waitFor();
    stayed(await place(page), was);
    assert.equal(await page.locator("#latest").innerText(), "↓ New reply");
    const all = await texts(page);
    assert.equal(all.length, 81);
    assert.deepEqual(all.slice(38, 43), ["yes", "Done.", missed, "yes", "Done."]);
    world.turns = talk(103, 143, words);
    await page.getByText("Reply 142").waitFor();
    stayed(await place(page), was);
    assert.equal(await page.getByText(missed).count(), 1);
    await page.locator("#latest").tap();
    await polled();
    assert.equal((await texts(page))[0], missed);
    assert.equal(await page.locator("article").count(), 41);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("Waking at the end after a long gap says so above the messages, and goes on following", async () => {
    const { page, world, polled, close } = await open(undefined, talk(0, 40, short));
    world.turns = talk(100, 140, short);
    await page.getByText(missed).waitFor({ state: "attached" });
    assert.ok((await gap(page)) < 3);
    await page.locator("article").first().evaluate((el) => (el.dataset.kept = "yes"));
    world.turns = talk(104, 144, (i) => (i < 143 ? short(i) : null));
    await page.getByText("Reply 143").waitFor();
    await polled();
    assert.ok((await gap(page)) < 3);
    assert.equal((await texts(page)).indexOf(missed), 0);
    assert.equal(await page.locator("article").count(), 41);
    assert.equal(await page.locator("[data-kept]").count(), 1);
    await close();
  });

  test("Messages from before the server named them are never joined by their words across a gap", async () => {
    const words = (i) => (i === 2 || i === 100 ? short(0) : null);
    const { page, world, polled, close } = await open(undefined, talk(0, 40, words).map(({ id, ...turn }) => turn));
    await scrollTo(page, 900);
    const was = await place(page);
    world.turns = talk(5, 45, words);
    await page.getByText("Reply 44").waitFor();
    world.turns = talk(100, 140, words);
    await page.getByText("Reply 139").waitFor();
    await polled();
    stayed(await place(page), was);
    assert.equal(await page.getByText(missed).count(), 1);
    assert.equal(await page.locator("article").count(), 86);
    await close();
  });

  test("A new conversation never says that it missed the old one's messages", async () => {
    for (const reading of [false, true]) {
      const { page, world, close } = await open(undefined, talk(0, 40));
      world.turns = talk(100, 140);
      await page.getByText(missed).waitFor({ state: "attached" });
      if (reading) await scrollTo(page, 900);
      world.draftKey = "two";
      world.turns = talk(200, 230);
      await page.getByText("Reply 229").waitFor();
      assert.equal(await page.getByText(missed).count(), 0);
      assert.equal(await page.locator("article").count(), 30);
      assert.ok((await gap(page)) < 3);
      await close();
    }
  });

  test("Messages that lead on from the page join it with nothing said about missing any", async () => {
    const longer = (n) => (i) => (i === 39 ? { text: "Growing. " + "A little more. ".repeat(n) } : short(i));
    const { page, world, polled, close } = await open(undefined, talk(0, 40, longer(3)));
    await scrollTo(page, 200);
    await page.locator("article").nth(20).evaluate((el) => (el.dataset.kept = "yes"));
    const was = await page.locator("main").evaluate((m) => m.scrollTop);
    for (const next of [
      talk(0, 40, longer(9)),
      // One message still on the page is enough.
      talk(39, 79, longer(12)),
      // The oldest one sent has lost its start, so its ID is new.
      [{ ...line(60), id: "r60b/0" }, ...talk(61, 90, short)],
    ]) {
      world.turns = next;
      await polled(2);
      assert.ok(Math.abs((await page.locator("main").evaluate((m) => m.scrollTop)) - was) < 1);
    }
    assert.equal(await page.getByText(missed).count(), 0);
    assert.equal(await page.locator("[data-kept]").count(), 1);
    assert.equal(await page.locator("article").count(), 90);
    assert.equal((await texts(page))[39].match(/A little more/g).length, 12);
    await close();
  });

  test("A server that starts or stops naming messages doesn't disturb the page", async () => {
    const plain = (turns) => turns.map(({ id, ...turn }) => turn);
    for (const named of [true, false]) {
      const [first, second] = named ? [plain, (t) => t] : [(t) => t, plain];
      const { page, world, close } = await open(undefined, first(talk(0, 40)));
      await scrollTo(page, 900);
      const was = await place(page);
      world.turns = second(talk(5, 45));
      await page.getByText("Reply 44").waitFor();
      stayed(await place(page), was);
      world.turns = second(talk(7, 47));
      await page.getByText("Reply 46").waitFor();
      stayed(await place(page), was);
      assert.equal(await page.getByText(missed).count(), 0);
      assert.equal(await page.locator("article").count(), 47);
      await close();
    }
  });

  test("Looking at the profile and coming back keeps the place, new replies included", async () => {
    const { page, world, polled, close } = await open();
    await scrollTo(page, 900);
    const was = await place(page);
    await page.locator("a.me").tap();
    await page.locator("main.profile").waitFor();
    world.turns = lines(5, 45);
    await polled(2);
    await page.locator("a.back").tap();
    await page.locator("article").last().waitFor();
    await polled();
    stayed(await place(page), was);
    await close();
  });
});
