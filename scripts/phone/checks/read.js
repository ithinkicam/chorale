// Reading replies aloud on the phone page, with a stand-in for its speech.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const html = await readFile(new URL("../../../artifacts/phone/index.html", import.meta.url), "utf8");

// Runs in the page before anything else. It says nothing and keeps a record.
function speech({ on, late }) {
  const voice = (name, more = {}) => ({ name, voiceURI: name, lang: "en-US", localService: true, default: false, ...more });
  const list = [voice("Ada", { default: true }), voice("Bea"), voice("Cloud", { localService: false })];
  const events = new EventTarget();
  window.said = [];
  window.synth = {
    voices: late ? [] : list, now: null, getVoices: () => window.synth.voices,
    speak(u) { window.said.push(u.text); window.synth.now = u; window.tapped = navigator.userActivation?.isActive; },
    cancel() { window.said.push("[cancel]"); window.synth.now = null; },
    end() { const u = window.synth.now; window.synth.now = null; u?.onend?.(); },
    addEventListener: (...a) => events.addEventListener(...a),
    arrive() { window.synth.voices = list; events.dispatchEvent(new Event("voiceschanged")); },
  };
  Object.defineProperty(window, "speechSynthesis", { value: window.synth });
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  if (on && !localStorage.getItem("choraleAloud")) localStorage.setItem("choraleAloud", JSON.stringify({ on: true, voice: "", rate: 1 }));
}
const talk = () => [
  { by: "Cami", text: "How is the pantry?" },
  { by: "Wren", text: "It is sorted.\n\n```\nsecret code\n```" },
  { by: "Rowan", note: true, text: "A note from Rowan." },
  { by: "Cami", text: "And the cinnamon?" },
  { by: "Wren", text: "Four jars.\n\nAll fresh." },
];
async function open({ on = true, late = false, width = 390, silent = false } = {}) {
  const world = { status: "done", turns: talk(), request: undefined, key: "one" };
  const context = await browser.newContext({ viewport: { width, height: 720 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [], outside = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (!silent) await page.addInitScript(speech, { on, late });
  await page.route("**/*", (route) => {
    const { pathname, hostname } = new URL(route.request().url());
    if (hostname !== "chorale.test") outside.push(hostname);
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (route.request().method() === "POST") return route.fulfill({ json: { ok: true } });
    if (pathname.endsWith("/api/agents")) return route.fulfill({ json: { agents: [{ address: "t2", name: "Wren", face: null, status: world.status, where: "~" }] } });
    const { status, turns, request, key, queue } = world;
    return route.fulfill({ json: { name: "Wren", face: null, address: "t2", status, turns, request, queue, key: "key", draftKey: key, photos: true, canSend: true, transcript: true } });
  });
  await page.goto("https://chorale.test/chorale/?view=live&agent=t2");
  await page.locator("article").last().waitFor();
  const read = page.locator("#read");
  return {
    page, world, read,
    said: () => page.evaluate(() => window.said),
    end: () => page.evaluate(() => window.synth.end()),
    polled: () => page.waitForResponse((r) => r.url().endsWith("/t2")).then(() => page.waitForTimeout(80)),
    close: async () => (assert.deepEqual([errors, outside], [[], []]), context.close()),
  };
}

describe("Reading aloud", { concurrency: 4, timeout: 50000 }, () => {
  test("Reading aloud is off until Cami turns it on in Settings, and stays as she left it", async () => {
    const { page, read, said, close } = await open({ on: false });
    assert.equal(await page.getByRole("button", { name: /read/i }).count(), 0);
    await page.locator(".aa").tap();
    await page.getByLabel("Offer to read replies aloud").check();
    assert.deepEqual(await page.locator("#aloudVoice option").allTextContents(), ["Automatic", "Ada · en-US", "Bea · en-US"]);
    await page.locator("#aloudVoice").selectOption("Bea");
    await page.locator("#aloudRate").selectOption("1.5");
    await page.locator("#aloudTry").tap();
    assert.deepEqual(await page.evaluate(() => [window.synth.now.voice.name, window.synth.now.rate]), ["Bea", 1.5]);
    await page.locator("#finished").tap();
    await page.waitForFunction(() => window.said.at(-1) === "[cancel]");
    await page.reload();
    await read.waitFor();
    assert.deepEqual(await said(), [], "nothing is read by itself");
    await read.tap();
    assert.equal(await page.evaluate(() => window.synth.now.voice.name), "Bea");
    await close();
  });

  test("The latest reply is read from a tap, and the same button stops it at once", async () => {
    const { page, read, said, end, close } = await open();
    assert.equal(await read.innerText(), "Read latest reply");
    await read.tap();
    assert.deepEqual([await said(), await page.evaluate(() => window.tapped)], [["Four jars."], true]);
    assert.equal(await read.innerText(), "Stop reading");
    assert.equal(await page.evaluate(() => document.activeElement.id === "latest"), false);
    await read.tap();
    assert.deepEqual(await said(), ["Four jars.", "[cancel]"]);
    assert.equal(await read.innerText(), "Read latest reply");
    await page.waitForTimeout(300);
    await read.tap();
    await end();
    await end();
    assert.deepEqual((await said()).slice(2), ["Four jars.", "All fresh."]);
    assert.equal(await read.innerText(), "Read latest reply");
    await close();
  });

  test("Any reply from the singer can be read, and nobody else's words offer it", async () => {
    const { page, read, said, end, close } = await open();
    const buttons = page.locator("article > .read");
    assert.equal(await buttons.count(), 2);
    await buttons.first().tap();
    await end();
    assert.deepEqual(await said(), ["It is sorted.", "Code, 1 line, not read."]);
    assert.equal(await buttons.first().innerText(), "Stop");
    assert.equal(await read.innerText(), "Stop reading");
    await read.tap();
    assert.equal((await said()).at(-1), "[cancel]");
    await close();
  });

  test("A new reply or a longer one never interrupts, and nothing starts by itself", async () => {
    const { page, world, read, said, end, polled, close } = await open();
    await read.tap();
    world.turns = [...talk().slice(0, 4), { by: "Wren", text: "Four jars.\n\nAll fresh.\n\nAnd more." }, { by: "Wren", text: "A newer reply." }];
    await polled();
    await page.getByText("A newer reply.").waitFor();
    assert.deepEqual([await said(), await read.innerText()], [["Four jars."], "Stop reading"]);
    await end();
    await end();
    await polled();
    assert.deepEqual(await said(), ["Four jars.", "All fresh."]);
    await close();
  });

  test("Reading stops when Cami types, sends, answers, leaves, or the page is hidden", async () => {
    const ways = {
      types: ({ page }) => page.locator("textarea").tap(),
      answers: async ({ page, world, polled }) => {
        world.status = "blocked";
        world.request = { id: "a".repeat(32), heading: "Approve Bash", text: "rm list", cut: false, choices: ["Yes", "No"] };
        await polled();
        assert.equal((await page.evaluate(() => window.said)).length, 1, "a request arriving doesn't stop it or get read");
        await page.locator(".request h2").tap();
      },
      leaves: ({ page }) => page.locator(".back").tap(),
      hides: ({ page }) => page.evaluate(() => {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }),
      changes: async ({ world, polled }) => { world.key = "two"; world.turns = [{ by: "Wren", text: "Someone new." }]; await polled(); },
      sends: async ({ page, read }) => {
        await page.locator("textarea").fill("Thank you");
        await page.locator("textarea").evaluate((el) => el.blur());
        await page.waitForTimeout(300);
        await read.tap();
        assert.equal(await read.innerText(), "Stop reading");
        await page.locator("#send").tap();
      },
    };
    await Promise.all(Object.entries(ways).map(async ([name, act]) => {
      const it = await open();
      await it.read.tap();
      await act(it);
      await it.page.waitForFunction(() => window.said.at(-1) === "[cancel]", null, { timeout: 6000 }).catch(() => assert.fail("still reading after she " + name));
      await it.close();
    }));
  });

  test("A waiting request is mentioned and its words are never read", async () => {
    const { page, world, read, said, end, polled, close } = await open();
    world.status = "blocked";
    world.request = { id: "a".repeat(32), heading: "Approve Bash", text: "rm private-list", cut: false, choices: ["Yes", "No"] };
    await polled();
    await page.locator(".request").waitFor();
    await read.tap();
    for (let i = 0; i < 3; i++) await end();
    assert.deepEqual(await said(), ["Wren has a request open.", "Four jars.", "All fresh."]);
    await close();
  });

  test("Voices that arrive late are offered, and before then the page says none is ready", async () => {
    const { page, read, said, close } = await open({ late: true });
    await read.tap();
    await page.getByText("No voice is ready on this phone yet. Try again in a moment.").waitFor();
    assert.deepEqual(await said(), []);
    await page.evaluate(() => window.synth.arrive());
    assert.equal(await page.locator("#aloudVoice option").count(), 3);
    await read.tap();
    assert.deepEqual(await said(), ["Four jars."]);
    await close();
  });

  test("When reading dies, the page says so ahead of anything older", async () => {
    const { page, read, close } = await open();
    await page.locator("textarea").fill("Thank you");
    await page.locator("#send").tap();
    await page.getByText("Sent.", { exact: true }).waitFor();
    await read.tap();
    await page.waitForFunction(() => window.synth.now);
    await page.evaluate(() => window.synth.now.onerror({ error: "synthesis-failed" }));
    await page.waitForFunction(() => document.querySelector("#notice").textContent === "Reading stopped partway.");
    await page.locator("textarea").fill("More");
    assert.ok(await page.locator("#notice").isHidden(), "it goes once she carries on");
    await close();
  });

  test("Read makes way for the keyboard and the waiting list, and Stop never does", async () => {
    const { page, world, read, polled, close } = await open({ width: 320 });
    world.queue = { waiting: [1, 2, 3].map((n) => ({ id: "aaaa." + n, text: "Message " + n + " about the supper plan", photos: 0 })), aside: [], received: [], note: "", problem: "" };
    await page.locator(".aa").tap();
    for (let i = 0; i < 3; i++) await page.locator("#more").tap();
    await page.locator("#finished").tap();
    await polled();
    const list = page.locator("#queue"), box = page.locator("textarea");
    const bottom = () => box.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    await box.tap();
    assert.ok(await read.isHidden());
    for (const height of [393, 300]) {
      await page.setViewportSize({ width: 320, height });
      await page.waitForFunction((h) => document.documentElement.style.getPropertyValue("--height") === h + "px", height);
      assert.ok((await bottom()) <= height, `the message box ends at ${await bottom()} of ${height}`);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator("main").tap();
    await box.evaluate((el) => el.blur());
    await read.waitFor();
    await list.locator("summary").tap();
    await page.waitForFunction(() => document.querySelector("#read").hidden);
    assert.ok((await bottom()) <= 568);
    await list.locator("summary").tap();
    await read.tap();
    await list.locator("summary").tap();
    await polled();
    assert.equal(await read.innerText(), "Stop reading");
    await close();
  });

  test("Read comes back when the waiting list empties by itself", async () => {
    const { page, world, read, polled, close } = await open();
    const queue = { waiting: [{ id: "aaaa.1", text: "The last one", photos: 0 }], aside: [], received: [], note: "", problem: "" };
    world.queue = queue;
    await polled();
    await page.locator("#queue summary").tap();
    await page.waitForFunction(() => document.querySelector("#read").hidden);
    world.queue = { ...queue, waiting: [] };
    await polled();
    await page.waitForFunction(() => !document.querySelector("#read").hidden, null, { timeout: 2000 });
    await read.tap();
    await close();
  });

  test("A tap on Latest lands even when it takes the focus from the message box", async () => {
    const { page, world, close } = await open();
    world.turns = Array.from({ length: 30 }, (_, i) => ({ by: i % 2 ? "Wren" : "Cami", text: "Line " + i + " about the supper plan, long enough to wrap onto more." }));
    await page.getByText("Line 29").waitFor();
    await page.locator("textarea").tap();
    await page.locator("main").evaluate((el) => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 }));
      el.scrollTop -= 400;
    });
    await page.locator("#latest").waitFor();
    const { x, y, width, height } = await page.locator("#latest").boundingBox();
    await page.mouse.click(x + width / 2, y + height / 2, { delay: 60 });
    await page.waitForFunction(() => { const m = document.querySelector("main"); return m.scrollHeight - m.scrollTop - m.clientHeight < 3; }, null, { timeout: 2000 });
    await close();
  });

  test("Opening Settings stops a reading, and so does a new conversation with the same words", async () => {
    const { page, world, read, polled, close } = await open();
    const quiet = () => page.waitForFunction(() => !window.synth.now, null, { timeout: 5500 });
    await read.tap();
    await page.locator(".aa").tap();
    await quiet();
    await page.locator("#finished").tap();
    await read.tap();
    await page.waitForFunction(() => window.synth.now);
    world.key = "two";
    await polled();
    await quiet();
    await close();
  });

  test("Reading controls are large and fit 320 pixels with the largest text", async () => {
    const { page, read, close } = await open({ width: 320 });
    await page.locator(".aa").tap();
    for (let i = 0; i < 3; i++) await page.locator("#more").tap();
    const fits = () => page.evaluate(() => [...document.querySelectorAll("main,footer,dialog[open],html")].every((e) => e.scrollWidth <= e.clientWidth + 1));
    assert.ok(await fits());
    await page.locator("#aloudTry").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "artifacts/phone-read-settings.png" });
    await page.locator("#finished").tap();
    await read.tap();
    assert.ok(await fits());
    assert.ok(await page.locator(".read, #read").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44)));
    assert.ok(await page.locator("main").evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 3), "the end stays in view");
    await page.screenshot({ path: "artifacts/phone-read.png" });
    await close();
  });
});
