import "./build.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const out = (name) => new URL("../../artifacts/" + name, import.meta.url);
const html = await readFile(out("new-reply.html"), "utf8");
// Stands in for the phone's voices. A word takes half a second.
const stand = () => {
  const said = (window.said = []);
  let queue = [];
  const next = () => {
    const [one] = queue;
    if (!one || window.refuses) return;
    synth.speaking = true;
    one.onstart?.();
    setTimeout(() => {
      if (queue[0] !== one) return;
      queue.shift();
      synth.speaking = false;
      one.onend?.();
      next();
    }, one.text.trim().split(" ").length * 500);
  };
  const synth = {
    speaking: false,
    // Every one is the default, as WebKit says, and Albert is a joke.
    getVoices: () => [["Far", "far", "en-US"], ["Albert", "com.apple.speech.synthesis.voice.Albert", "en-US"], ["Daniel", "com.apple.voice.compact.en-GB.Daniel", "en-GB"], ["Samantha", "com.apple.voice.compact.en-US.Samantha", "en-US"]]
      .map(([name, voiceURI, lang]) => ({ name, voiceURI, lang, localService: name !== "Far", default: true }))
      .filter((v) => !window.onlyFar || v.name === "Far"),
    speak(one) {
      if (one.volume) said.push({ words: one.text, voice: one.voice?.name, over: synth.speaking && queue.some((q) => q.volume) });
      queue.push(one);
      if (queue.length === 1) setTimeout(next, 50);
    },
    cancel() {
      queue = [];
      synth.speaking = false;
    },
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth });
  window.SpeechSynthesisUtterance = function (text) {
    Object.assign(this, { text, volume: 1 });
  };
  window.tones = window.cut = 0;
  const stop = OscillatorNode.prototype.stop;
  OscillatorNode.prototype.stop = function (at) {
    if (at < this.context.currentTime + 0.1) window.cut++;
    return stop.call(this, at);
  };
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...at) {
    window.tones++;
    return start.apply(this, at);
  };
};
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
async function open(width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: "en-US" }), page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await page.addInitScript(stand);
  // The same frame and rules as on the phone.
  await page.route("https://chorale.test/**", (route) => route.request().url().endsWith("/page")
    ? route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "Content-Security-Policy": "sandbox allow-scripts allow-forms; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'" }, body: html })
    : route.fulfill({ contentType: "text/html", body: '<style>body{margin:0}iframe{border:0;width:100%;height:100vh;display:block}</style><iframe src="/page" sandbox="allow-scripts allow-forms"></iframe>' }));
  await page.goto("https://chorale.test/");
  const frame = page.frames()[1];
  await frame.getByRole("heading", { name: "When a reply comes" }).waitFor();
  return {
    page, frame, close: () => context.close(),
    press: (name) => frame.getByRole("button", { name, exact: true }).click(),
    wait: (ms) => page.clock.runFor(ms),
    said: async () => (await frame.evaluate(() => window.said)).map(({ words }) => words),
    over: async () => (await frame.evaluate(() => window.said)).some(({ over }) => over),
    tones: () => frame.evaluate(() => window.tones),
    heard: () => frame.locator("#heard").innerText(),
  };
}
const cases = {
  async "words are said once, by a voice on the phone, and never announced as well"() {
    const { frame, press, wait, said, heard, tones, close } = await open();
    // Tapping a button on an iPhone doesn't leave the box, and the news would wait for good.
    await frame.getByLabel("Message Nell").focus();
    await frame.getByRole("button", { name: "Send me a pretend reply" }).evaluate((b) => b.click());
    await wait(6500);
    assert.deepEqual(await said(), []);
    await wait(20000);
    assert.deepEqual(await said(), ["New reply"]);
    assert.equal((await frame.evaluate(() => window.said))[0].voice, "Samantha");
    assert.equal(await heard(), "The page said “New reply”.");
    assert.equal(await frame.locator("[aria-live],[role=status],[role=alert],[role=log]").count(), 0, "VoiceOver would say it again");
    assert.equal(await tones(), 0);
    await press("Send three close together");
    await wait(30000);
    assert.deepEqual(await said(), ["New reply", "New reply"]);
    assert.equal(await frame.locator("#messages > li").count(), 4);
    await close();
  },
  async "the sound and quiet say nothing"() {
    const { press, wait, said, heard, tones, close } = await open();
    await press("Play a soft sound");
    await press("Send me a pretend reply");
    await wait(20000);
    assert.equal(await tones(), 2);
    assert.match(await heard(), /played the soft sound\. If you heard nothing, the phone may be on silent/);
    await press("Stay quiet");
    await press("Send three close together");
    await wait(20000);
    assert.equal(await tones(), 2);
    assert.match(await heard(), /stayed quiet/);
    assert.deepEqual(await said(), []);
    await close();
  },
  async "it waits for a reading to end, or for her to leave the box"() {
    for (const way of ["Say “New reply”", "Play a soft sound"]) {
      const { frame, press, wait, said, over, heard, tones, close } = await open();
      const told = async () => (await said()).filter((w) => w === "New reply").length + (await tones()) / 2;
      await press(way);
      await press("Send me a pretend reply");
      await wait(4500);
      await press("Read the latest reply");
      await wait(3000);
      assert.equal(await told(), 0);
      assert.ok(await frame.getByRole("button", { name: "Stop reading" }).isVisible());
      await wait(20000);
      assert.equal(await told(), 1);
      assert.match(await heard(), /It waited until you were free/);
      await press("Send three close together");
      await frame.getByLabel("Message Nell").click();
      await wait(60000);
      assert.equal(await told(), 1);
      await frame.getByLabel("Message Nell").blur();
      await wait(900);
      assert.equal(await told(), 1);
      await wait(2000);
      assert.equal(await told(), 2);
      assert.equal(await over(), false);
      await close();
    }
  },
  async "reading or the box cuts off what is being said"() {
    const { frame, press, wait, said, over, close } = await open();
    await press("Send me a pretend reply");
    await wait(7300);
    assert.deepEqual(await said(), ["New reply"]);
    await press("Read the latest reply");
    assert.equal(await over(), false);
    await frame.getByLabel("Message Nell").click();
    assert.equal(await frame.evaluate(() => speechSynthesis.speaking), false);
    assert.ok(await frame.getByRole("button", { name: "Read the latest reply" }).isVisible());
    for (const cut of [() => press("Read the latest reply"), () => frame.getByLabel("Message Nell").click(), () => press("Stay quiet")]) {
      await press("Play a soft sound");
      await press("Send me a pretend reply");
      await wait(7300);
      const before = await frame.evaluate(() => window.cut);
      await cut();
      assert.equal(await frame.evaluate(() => window.cut), before + 2, "the sound goes on over it");
      await frame.getByLabel("Message Nell").blur();
      await wait(30000);
    }
    await close();
  },
  async "a reading that dies without a word doesn't keep the news waiting for good"() {
    const { frame, press, wait, said, close } = await open();
    await press("Send me a pretend reply");
    await wait(1000);
    await frame.evaluate(() => (window.refuses = true));
    await press("Read the latest reply");
    await wait(10000);
    await frame.evaluate(() => (window.refuses = false));
    assert.equal((await said()).includes("New reply"), false);
    await wait(30000);
    assert.equal((await said()).at(-1), "New reply");
    await close();
  },
  async "a phone that refuses is never said to have spoken"() {
    const { frame, press, wait, heard, close } = await open();
    await frame.evaluate(() => (window.refuses = true));
    await press("Send me a pretend reply");
    await wait(20000);
    assert.equal(await heard(), "A reply came, but the phone didn’t let the page speak.");
    await frame.evaluate(() => ((window.refuses = false), (window.onlyFar = true)));
    await press("Send me a pretend reply");
    await wait(20000);
    assert.equal(await heard(), "A reply came, but the phone has no voice ready.");
    await frame.evaluate(() => Object.defineProperty(AudioContext.prototype, "state", { value: "suspended" }));
    await press("Play a soft sound");
    await press("Send me a pretend reply");
    await wait(20000);
    assert.equal(await heard(), "A reply came, but the phone didn’t let the page play a sound.");
    await close();
  },
  async "a page out of sight tells nothing, then or later"() {
    const { frame, press, wait, said, heard, close } = await open();
    const hide = (hidden) => frame.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await press("Send me a pretend reply");
    await wait(3000);
    await hide(true);
    await wait(20000);
    await hide(false);
    await wait(20000);
    assert.deepEqual(await said(), []);
    assert.match(await heard(), /out of sight/);
    await close();
  },
  async "everything fits at 320 pixels with the largest text"() {
    const { page, frame, press, wait, close } = await open(320);
    await press("Send me a pretend reply");
    await wait(20000);
    for (const size of ["20px", "32px"]) {
      await frame.evaluate((size) => (document.body.style.fontSize = size), size);
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + size);
      assert.ok(await frame.locator("button,textarea").evaluateAll((all) => all.every((b) => b.getBoundingClientRect().height >= 56 && b.scrollWidth <= b.clientWidth)));
      await page.setViewportSize({ width: 320, height: size === "20px" ? 1900 : 3000 });
      await page.screenshot({ path: out(`new-reply-${size}.png`).pathname });
    }
    await close();
  },
};
try {
  const results = await Promise.allSettled(Object.values(cases).map((work) => work()));
  Object.keys(cases).forEach((name, i) => console.log(results[i].status === "fulfilled" ? "ok" : "not ok", "-", name, results[i].reason?.message?.slice(0, 400) ?? ""));
  assert.ok(results.every(({ status }) => status === "fulfilled"));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
