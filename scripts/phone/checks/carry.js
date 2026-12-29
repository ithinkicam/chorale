// Cami takes one thought from a private conversation to another singer, by hand.
// Everything else she said there has to stay behind. All of it is made up.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const html = await readFile(new URL("../../../artifacts/phone/index.html", import.meta.url), "utf8");
const secrets = { message: "marzipan lighthouse", reply: "velvet anchovy", draft: "copper meringue" };
const thought = "Short lists are easier for me in the evening.";

// Keeps every title, announcement and spoken word, however briefly it was there.
function watch() {
  window.kept = [];
  const synth = { now: null, getVoices: () => [{ name: "Ada", voiceURI: "Ada", lang: "en-US", localService: true, default: true }],
    speak: (u) => (synth.now = u, window.kept.push("spoke " + u.text)), cancel: () => (synth.now = null), addEventListener() {} };
  Object.defineProperty(window, "speechSynthesis", { value: (window.synth = synth) });
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  localStorage.setItem("choraleAloud", JSON.stringify({ on: true, voice: "", rate: 1 }));
  const look = () => window.kept.push(document.title, ...[...document.querySelectorAll("[role=status]")].map((el) => el.textContent));
  addEventListener("DOMContentLoaded", () => new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true }));
}
async function open(busy) {
  const context = await browser.newContext({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [], sent = [], out = [];
  // Plus signs are spaces in part of an address.
  page.on("request", (q) => out.push(decodeURIComponent(q.url().replaceAll("+", " ")), JSON.stringify(q.headers()), q.postData() ?? ""));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(watch);
  const singers = {
    t2: { name: "Wren", status: "done", turns: [{ by: "Cami", text: "About the " + secrets.message }, { by: "Wren", text: "The " + secrets.reply + " can wait." }, { by: "Wren", text: "Lists tire you by evening." }] },
    t3: { name: "Rowan", status: busy ? "working" : "done", turns: [{ by: "Cami", text: "Supper plans?" }, { by: "Rowan", text: "Eleven ideas." }] },
  };
  await page.route("**/*", (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (request.method() === "POST") {
      sent.push({ to: pathname.split("/").at(-1), body: request.postDataJSON(), headers: JSON.stringify(request.headers()) });
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname.endsWith("/api/agents"))
      return route.fulfill({ json: { agents: Object.entries(singers).map(([address, { name, status }]) => ({ address, name, status, face: null, where: "~" })), queue: { counts: {}, unsent: [], problem: "" } } });
    const address = pathname.split("/").at(-1);
    return route.fulfill({ json: { ...singers[address], address, face: null, key: "key-" + address, draftKey: "draft-" + address, canSend: !(busy && address === "t3"), canQueue: busy && address === "t3", transcript: true } });
  });
  await page.goto("https://chorale.test/chorale/?view=live&agent=t2");
  await page.locator("article").last().waitFor();
  return { page, sent, out, close: async () => (assert.deepEqual(errors, []), context.close()) };
}
const clean = (where, words) => {
  for (const [kind, phrase] of Object.entries(secrets)) assert.ok(!words.includes(phrase), where + " holds the " + kind);
};

for (const busy of [false, true])
  test(`A thought typed to another singer ${busy ? "who is working " : ""}arrives alone, and nothing else leaves`, async () => {
    const { page, sent, out, close } = await open(busy);
    const box = page.locator("textarea");
    await box.fill("Still thinking about the " + secrets.draft);
    await page.getByRole("button", { name: "Read", exact: true }).first().tap();
    assert.ok(await page.evaluate(() => !!window.synth.now), "Wren's reply is being read aloud");

    await page.locator(".back").tap();
    assert.equal(await page.evaluate(() => window.synth.now), null, "reading stops as she leaves");
    await page.evaluate(() => (window.kept.length = 0));
    clean("the list of singers", await page.locator("body").ariaSnapshot());
    await page.locator("a.agent", { hasText: "Rowan" }).tap();
    await page.getByText("Eleven ideas.").waitFor();
    assert.equal(await box.inputValue(), "", "Rowan's box starts empty");
    await box.fill(thought);
    assert.equal(sent.length, 0, "nothing goes before Send");
    await page.locator("#send").tap();
    await page.getByText(busy ? "Queued." : "Sent.", { exact: true }).waitFor();

    assert.equal(sent.length, 1, "Wren is told nothing");
    const [{ to, body, headers }] = sent;
    const { id, ...rest } = body;
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.equal(to, "t3");
    assert.deepEqual(rest, { key: "key-t3", draftKey: "draft-t3", text: thought, images: [], ...(busy ? { queue: true } : {}) });
    assert.doesNotMatch(headers, /t2|Wren/);
    // Long enough for something said late, such as an announcement or a second look.
    await page.waitForTimeout(1500);
    assert.equal(sent.length, 1, "still nothing to Wren");
    clean("Rowan's page", await page.locator("body").ariaSnapshot());
    clean("a title, notice or spoken word", (await page.evaluate(() => window.kept)).join("\n"));
    clean("something sent out", out.join("\n"));
    clean("Rowan's page, somewhere out of sight,", await page.evaluate(() => document.documentElement.outerHTML));
    const stored = await page.evaluate(() => [...Object.entries(localStorage), ...Object.entries(sessionStorage)]);
    const own = stored.filter(([name]) => name === "choraleDraft:draft-t2");
    assert.equal(own.length, 1, "her draft for Wren is kept once, under Wren's name");
    clean("the phone's storage", JSON.stringify(stored.filter((one) => !own.includes(one))));

    await page.locator(".back").tap();
    await page.locator("a.agent", { hasText: "Wren" }).tap();
    await page.getByText(secrets.message).waitFor();
    assert.equal(await box.inputValue(), "Still thinking about the " + secrets.draft, "her own draft waited for her");
    assert.doesNotMatch(await page.locator("body").ariaSnapshot(), /Short lists/);
    await close();
  });

test("Copying from one message brings only its words, and copying across messages brings names too", async () => {
  const { page, close } = await open(false);
  const select = (from, to) => page.evaluate(([a, b]) => {
    const p = document.querySelectorAll("article > p");
    getSelection().setBaseAndExtent(p[a], 0, p[b], p[b].childNodes.length);
    return getSelection().toString().trim();
  }, [from, to]);
  assert.equal(await select(2, 2), "Lists tire you by evening.");
  assert.match(await select(0, 1), /Wren/);
  await close();
});
