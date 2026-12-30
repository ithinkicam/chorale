// Cami's own page in the built app, through the real route, handler and store in a temporary folder. Every word is invented.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { reactRoute } from "../../scripts/phone/answers/react.js";
import { camiApi, camiStore } from "../../scripts/phone/cami.js";
import { grantGate } from "../../scripts/phone/grant.js";
import { camiPicture, camiPictures } from "../../shared/choir/portraits.js";
import { portraitSvg } from "../../shared/choir/svg.js";

const engine = process.env.WEB_BROWSER ?? "chromium";
const shots = fileURLToPath(new URL(`dist/shots-me-${engine}/`, import.meta.url));
const tale = { pronouns: "she/her", story: { about: "An invented alto.\n\nTwo parts of them.", keepsake: "A brass button", memories: ["The second thing", "The first thing"] } };

let browser;
before(async () => {
  mkdirSync(shots, { recursive: true });
  browser = await engines[engine].launch();
});
after(() => browser?.close());

const stops = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

/** A Mac with a store of its own. `down`, `grant`, `lose` (the answer to a save), `status` and `wait` can change at any time.
 * `odd` answers a method with a status, or 0 for a dropped line, and `late` holds back the answer to a save already kept. */
async function mac(profile) {
  const folder = mkdtempSync(join(tmpdir(), "me-page-"));
  const store = camiStore(join(folder, "cami"));
  if (profile) await store.save(profile, "new");
  const it = { store, down: false, grant: true, lose: false, status: 0, wait: null, odd: null, late: null, asked: [], sent: [] };
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (pathname.startsWith("/chorale/react/api/")) {
      it.asked.push(`${req.method} ${pathname.slice(18)}`);
      if (pathname.endsWith("/api/cami")) {
        await it.wait;
        const odd = await it.odd?.(req.method);
        if (it.down || odd === 0) return res.destroy();
        if (odd) return res.writeHead(odd).end();
        const end = res.end.bind(res);
        if (req.method === "POST" && it.late) res.end = (...sent) => void it.late.then(() => end(...sent));
        if (it.status) return res.writeHead(it.status).end();
        if (req.method === "POST" && it.lose) res.end = () => res.destroy();
      } else if (it.grant) return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(pathname.endsWith("/room") ? { notes: [], more: false } : { agents: [], plans: [] }));
    }
    // What Tailscale and https would add. The policy is the server's own, for this plain address.
    const plain = "http://" + host, secure = "https://" + host;
    Object.assign(req.headers, { "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: !pathname.startsWith("/chorale/react/api/") || it.grant }] }) });
    if (req.headers.origin === plain) req.headers.origin = secure;
    const set = res.setHeader.bind(res);
    res.setHeader = (name, value) => set(name, name === "Content-Security-Policy" ? value.replaceAll(secure, plain) : value);
    if (!route(req, res)) res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Elsewhere</title>");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const host = `localhost:${server.address().port}`, pin = { host, login: "owner" };
  const granted = grantGate("1", pin);
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: fileURLToPath(new URL("dist/client", import.meta.url)), CHORALE_REACT_SEND: "1" },
    host, granted: (...asked) => pathIsPage(asked) || granted(...asked), singers: null, talk: { cami: camiApi({ ...pin, granted, store }) },
  });
  it.origin = "http://" + host;
  let stopped = false;
  it.stop = () => {
    if (stopped) return;
    stopped = true;
    server.closeAllConnections();
    server.close();
    rmSync(folder, { recursive: true, force: true });
  };
  stops.push(it.stop);
  return it;
}
// The page itself always opens, so that taking the grant away is about what it reads.
const pathIsPage = ([, page]) => page === true;

/** One device. Give two the same `host` to try them against each other. */
async function open({ host, profile, at = "me", width = 390, height = 740, size, kept = {} } = {}) {
  const mine = !host;
  host ??= await mac(profile);
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  await context.addInitScript(([kept, size]) => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(event.violatedDirective + " " + event.blockedURI));
    if (sessionStorage.getItem("begun")) return;
    sessionStorage.setItem("begun", "1");
    if (size) localStorage.setItem("choraleSize", String(size));
    for (const [name, value] of Object.entries(kept)) localStorage.setItem(name, value);
  }, [kept, size]);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${host.origin}/chorale/react/${at}`);
  const button = (name) => page.getByRole("button", { name, exact: true });
  return {
    page, host, button,
    tap: (name) => button(name).click(),
    box: (name) => page.getByRole("textbox", { name, exact: true }),
    status: (words) => page.locator("footer [role=status]").filter({ hasText: words }).waitFor(),
    words: () => page.getByRole("region", { name: "Your profile" }).innerText(),
    device: (name) => page.evaluate((name) => localStorage.getItem(name), name),
    async close() {
      assert.deepEqual([errors, await page.evaluate(() => window.violations)], [[], []]);
      await context.close();
      if (mine) host.stop();
    },
  };
}
/** Pictures and axe put styles of their own in the page in WebKit, which the policy reports. */
async function apart(page, work) {
  const were = await page.evaluate(() => window.violations.length);
  const done = await work();
  await page.evaluate((were) => void (window.violations.length = were), were);
  return done;
}
/** Nothing sideways, nothing too small to press, and nothing axe minds. */
async function fits(page, name) {
  const facts = await page.evaluate(() => {
    const shown = (el) => el.getClientRects().length && !el.closest(".sr-only");
    const all = [...document.querySelectorAll("header *, main *, footer *")].filter(shown);
    return {
      wide: all.filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.outerHTML.slice(0, 80)),
      small: all.filter((el) => el.matches("button, a, textarea, fieldset label")).filter((el) => Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height) < 43.5).map((el) => el.outerHTML.slice(0, 80)),
    };
  });
  assert.deepEqual(facts, { wide: [], small: [] }, name);
  await apart(page, async () => {
    await page.screenshot({ path: `${shots}${name}.png` });
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), [], name);
  });
}
const drawing = (name) => `data:image/svg+xml,${encodeURIComponent(portraitSvg(camiPicture(name)))}`;
const gate = () => {
  let go;
  return [new Promise((resolve) => (go = resolve)), (value) => go(value)];
};
const large = (page) => page.locator('main img.pixel[width="144"]');
const wake = (page) => page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
const openMe = async (it) => {
  await it.tap("Settings");
  await it.page.getByRole("link", { name: "Your profile" }).click();
  await it.page.waitForURL(/\/me$/);
};
const alert = (page, words) => page.getByRole("alert").filter({ hasText: words }).waitFor();

test("an empty profile shows her portrait and name, and saving fills it", async () => {
  const { page, host, tap, box, status, words, device, close } = await open();
  await page.getByText("Cami", { exact: true }).waitFor();
  assert.equal(await words(), "Cami");
  assert.equal(await page.title(), "Your profile · Chorale");
  await tap("Edit");
  await page.getByRole("radio", { name: camiPictures.bottle }).check();
  await box("Pronouns").fill("she/her");
  await box("About").fill(tale.story.about);
  await tap("Add a memory");
  assert.equal(await box("Memory 1").evaluate((el) => el === document.activeElement), true);
  await box("Memory 1").fill("The first thing");
  await tap("Save");
  await status("Saved.");
  assert.deepEqual((await host.store.read()).profile, { picture: "bottle", pronouns: "she/her", story: { about: tale.story.about, memories: ["The first thing"] } });
  assert.deepEqual([await device("choraleCami"), await device("choraleCamiPicture")], [null, "bottle"]);
  await close();
});

for (const [width, size] of [[390], [320, 30], [1280]])
  test(`it fits at ${width}${size ? ` with ${size} pixel text` : ""}, read, edited and in conflict`, async () => {
    const { page, host, tap, box, status, close } = await open({ width, size, profile: tale });
    const name = `${width}-${size ?? 17}`;
    await page.getByText("A brass button").waitFor();
    await fits(page, name + "-read");
    await tap("Edit");
    await fits(page, name + "-edit");
    await box("Keepsake").fill("A tin whistle");
    await host.store.save({ ...tale, picture: "espresso", pronouns: "she/they" }, (await host.store.read()).version);
    await tap("Save");
    await status("There’s a newer copy");
    await fits(page, name + "-newer");
    await close();
  });

test("1. save on one device shows on another after reload or visibility", async () => {
  const host = await mac(), a = await open({ host }), b = await open({ host });
  await a.tap("Edit"); await a.box("Pronouns").fill("she/her"); await a.box("About").fill(tale.story.about); await a.box("Keepsake").fill(tale.story.keepsake);
  for (const memory of [...tale.story.memories].reverse()) { await a.tap("Add a memory"); await a.box("Memory 1").fill(memory); }
  await a.tap("Save"); await a.status("Saved.");
  await b.page.reload(); await b.page.getByText(tale.story.keepsake).waitFor();
  assert.deepEqual(await b.page.locator("main li").allTextContents(), tale.story.memories);
  await a.tap("Edit"); await a.box("Keepsake").fill("A silver bell"); await a.tap("Save"); await a.status("Saved.");
  await wake(b.page); await b.page.getByText("A silver bell").waitFor();
  assert.equal((await host.store.read()).profile.story.keepsake, "A silver bell");
  await b.close(); await a.close();
});

test("2. unsaved edits survive leaving and reloading; Cancel asks only when changed", async () => {
  const it = await open({ at: "room" });
  await openMe(it); await it.tap("Edit"); await it.tap("Cancel"); await it.button("Edit").waitFor();
  assert.equal(await it.page.getByText("Discard your unsaved edits?").count(), 0);
  await it.tap("Edit"); await it.box("About").fill("Half a thought");
  await it.tap("Back"); await it.page.getByRole("heading", { name: "Green Room" }).waitFor();
  await openMe(it); assert.equal(await it.box("About").inputValue(), "Half a thought");
  await it.page.reload(); await it.status("Your unsaved edits are still here.");
  assert.equal(await it.box("About").inputValue(), "Half a thought");
  await it.tap("Cancel"); await it.status("Discard your unsaved edits?");
  await it.tap("Keep editing"); assert.equal(await it.box("About").inputValue(), "Half a thought");
  await it.tap("Cancel"); await it.tap("Discard edits"); await it.button("Edit").waitFor();
  assert.equal(await it.words(), "Cami");
  await it.page.reload(); await it.button("Edit").waitFor();
  assert.deepEqual([await it.device("choraleCami"), it.host.asked.filter((a) => a === "POST /cami").length], [null, 0]);
  await it.close();
});

test("3. answer arriving while typing leaves words, focus and cursor alone", async () => {
  const { page, host, tap, box, close } = await open();
  await tap("Edit"); await box("About").fill("Half thought");
  const [hold, go] = gate(); host.wait = hold;
  await page.reload();
  await box("About").evaluate((el) => { el.focus(); el.setSelectionRange(4, 4); });
  await page.keyboard.insertText(" a");
  await host.store.save({ story: { about: "Elsewhere" } }, "new");
  go(); await page.getByText("Saved on another device").waitFor();
  assert.deepEqual(await box("About").evaluate((el) => [el === document.activeElement, el.selectionStart, el.selectionEnd, el.value]), [true, 6, 6, "Half a thought"]);
  await page.keyboard.insertText(" new");
  assert.equal(await box("About").inputValue(), "Half a new thought");
  await close();
});

test("4. read started before a save and answering after never restores old words", async () => {
  const { page, host, tap, box, status, words, close } = await open({ profile: { story: { about: "Old words" } } });
  await page.getByText("Old words").waitFor();
  const old = JSON.stringify(await host.store.read());
  await tap("Edit"); await box("About").fill("Fresh words");
  const [late, letGo] = gate(), [seen, sawLate] = gate(), [settled, markSettled] = gate();
  let held = false;
  const onEnd = (r) => r.url().endsWith("/api/cami") && r.method() === "GET" && markSettled();
  page.on("requestfinished", onEnd); page.on("requestfailed", onEnd);
  await page.route("**/api/cami", async (route) => {
    if (route.request().method() === "GET" && !held) { held = true; sawLate(); await late; return route.fulfill({ contentType: "application/json", body: old }).catch(() => {}); }
    return route.continue();
  });
  await wake(page); await seen;
  await tap("Save"); await status("Saved."); await page.getByText("Fresh words").waitFor();
  letGo(); await settled;
  page.off("requestfinished", onEnd); page.off("requestfailed", onEnd);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.match(await words(), /Fresh words/);
  await tap("Edit"); assert.equal(await box("About").inputValue(), "Fresh words");
  await box("About").fill("Fresher words"); await tap("Save"); await status("Saved.");
  assert.equal((await host.store.read()).profile.story.about, "Fresher words");
  await close();
});

test("5. newer copy shows above her edits and offers both choices", async () => {
  const host = await mac({ story: { about: "First copy" } });
  const phone = await open({ host }), tablet = await open({ host });
  for (const [d, about] of [[phone, "From the phone"], [tablet, "From the tablet"]]) {
    await d.tap("Edit"); await d.box("About").fill(about); await d.tap("Add a memory");
    await d.box("Memory 1").fill("Remembered " + about); await d.tap("Save");
  }
  await tablet.page.getByText("Saved on another device").waitFor();
  assert.ok((await tablet.page.getByText("Saved on another device").boundingBox()).y < (await tablet.box("About").boundingBox()).y);
  assert.deepEqual([await tablet.box("About").inputValue(), await tablet.box("Memory 1").inputValue(), (await host.store.read()).profile.story.about, await tablet.button("Save").count()], ["From the tablet", "Remembered From the tablet", "From the phone", 0]);
  await tablet.tap("Use the saved one"); await tablet.status("Discard your unsaved edits?");
  await tablet.tap("Keep editing"); assert.equal(await tablet.box("About").inputValue(), "From the tablet");
  await tablet.tap("Save mine instead"); await tablet.status("Saved.");
  assert.equal((await host.store.read()).profile.story.about, "From the tablet");
  await phone.tap("Edit"); await phone.box("About").fill("Another try"); await phone.tap("Save");
  await phone.page.getByText("Saved on another device").waitFor();
  await phone.tap("Use the saved one"); await phone.tap("Discard edits"); await phone.page.getByText("From the tablet", { exact: true }).waitFor();
  await phone.close(); await tablet.close();
});

test("6. failed or lost save keeps edits and retries cleanly to Saved once", async () => {
  const { host, tap, box, button, status, close } = await open();
  await tap("Edit"); await box("About").fill("Kept  through it all");
  host.down = true; await tap("Save"); await status("Save not confirmed.");
  assert.equal(await box("About").inputValue(), "Kept  through it all");
  host.down = false; host.lose = true; await tap("Save"); await status("Save not confirmed.");
  assert.equal(await box("About").inputValue(), "Kept  through it all");
  host.lose = false; await tap("Save"); await status("Saved."); await button("Edit").waitFor();
  assert.equal((await host.store.read()).profile.story.about, "Kept through it all");
  await close();
});

test("7. when Mac is away or answers 503, there is no Edit button", async () => {
  const host = await mac(tale); host.down = true;
  const { page, button, tap, close } = await open({ host });
  await alert(page, "Can’t read your profile from the Mac."); assert.equal(await button("Edit").count(), 0);
  host.down = false; host.status = 503; await tap("Try again");
  await alert(page, "Can’t read your profile from the Mac."); assert.equal(await button("Edit").count(), 0);
  host.status = 0; await tap("Try again"); await button("Edit").waitFor();
  await close();
});

test("8. refusal hides all words on open and while editing, keeping choraleCami", async () => {
  const host = await mac(tale); host.grant = false;
  const { page, button, tap, box, words, device, close } = await open({ host });
  await alert(page, "This device isn’t allowed to open your profile.");
  assert.doesNotMatch(await words(), /A brass button|An invented alto/); assert.equal(await button("Edit").count(), 0);
  host.grant = true; await tap("Try again"); await page.getByText("A brass button").waitFor();
  await tap("Edit"); await box("About").fill("Secret draft");
  host.grant = false; await wake(page);
  await alert(page, "This device isn’t allowed to open your profile.");
  assert.doesNotMatch(await words(), /Secret draft|A brass button|An invented alto/); assert.equal(await button("Edit").count(), 0);
  assert.equal(JSON.parse(await device("choraleCami")).fields.about, "Secret draft");
  host.grant = true; await tap("Try again"); await box("About").waitFor();
  assert.equal(await box("About").inputValue(), "Secret draft");
  await close();
});

test("9. over-limit parts are named and kept unsent; eight memories hide Add until removed", async () => {
  const { host, tap, box, button, status, close } = await open({ profile: { story: { memories: Array.from({ length: 8 }, (_, i) => "Memory " + (i + 1)) } } });
  await tap("Edit"); assert.equal(await button("Add a memory").count(), 0);
  for (const [field, bad, good, over] of [["Pronouns", "p".repeat(129), "she/her", "Pronouns is 1 over the limit."], ["About", "a".repeat(401), "Short", "About is 1 over the limit."], ["Keepsake", "k".repeat(121), "Button", "Keepsake is 1 over the limit."], ["Memory 1", "m".repeat(201), "Memory 1", "Memory 1 is 1 over the limit."]]) {
    await box(field).fill(bad); await tap("Save"); await status(over);
    assert.deepEqual([await box(field).inputValue(), host.asked.filter((a) => a === "POST /cami").length], [bad, 0]);
    await box(field).fill(good);
  }
  await tap("Remove memory 8"); await button("Add a memory").waitFor(); await close();
});

test("10. pictures preview large at once, store only after Save, and all four save", async () => {
  const { page, host, tap, status, device, close } = await open();
  assert.equal(await large(page).getAttribute("src"), drawing("usual"));
  let saved = "usual";
  for (const name of ["bottle", "espresso", "plain", "usual"]) {
    await tap("Edit"); await page.getByRole("radio", { name: camiPictures[name], exact: true }).check();
    assert.deepEqual([await large(page).getAttribute("src"), await device("choraleCamiPicture")], [drawing(name), saved]);
    await tap("Save"); await status("Saved."); saved = name;
    assert.deepEqual([await device("choraleCamiPicture"), (await host.store.read()).profile.picture], [name, name === "usual" ? undefined : name]);
  }
  await close();
});

test("11. kept edits without picture keep her saved picture", async () => {
  const host = await mac({ picture: "espresso" });
  const { version } = await host.store.read();
  const kept = { choraleCami: JSON.stringify({ version, fields: { pronouns: "", about: "Half a thought", keepsake: "", memories: [] } }) };
  const { page, box, tap, status, close } = await open({ host, kept });
  await status("Your unsaved edits are still here.");
  assert.deepEqual([await box("About").inputValue(), await large(page).getAttribute("src")], ["Half a thought", drawing("espresso")]);
  await tap("Save"); await status("Saved.");
  assert.deepEqual((await host.store.read()).profile, { picture: "espresso", story: { about: "Half a thought" } });
  await close();
});

test("12. broken choraleCami and choraleCamiPicture open an ordinary page", async () => {
  for (const kept of [{ choraleCami: "{not json", choraleCamiPicture: "not-a-picture" }, { choraleCami: JSON.stringify({ version: "v1", fields: { pronouns: 4, about: "x", keepsake: "", memories: "nope" } }), choraleCamiPicture: "" }]) {
    const { page, button, words, close } = await open({ kept }); await button("Edit").waitFor();
    assert.deepEqual([await words(), await large(page).getAttribute("src")], ["Cami", drawing("usual")]); await close();
  }
});

test("13. markup in any part stays plain text", async () => {
  const bad = "<img src=x onerror=alert(1)><b>bold</b>";
  const { page, words, close } = await open({ profile: { pronouns: bad, story: { about: bad, keepsake: bad, memories: [bad] } } });
  await page.getByText("Keepsake").waitFor();
  assert.deepEqual([(await words()).split(bad).length, await page.locator("main b, main img[src=x]").count()], [5, 0]);
  await close();
});

test("14. leaving during a slow save shows what came of it on return, sent once", async () => {
  const it = await open({ at: "room" }); await openMe(it);
  await it.tap("Edit"); await it.box("About").fill("Slow save words");
  const [hold, go] = gate(); it.host.wait = hold;
  const saved = it.page.waitForResponse((r) => r.url().endsWith("/api/cami") && r.request().method() === "POST");
  await it.tap("Save"); await it.status("Saving…");
  await it.tap("Back"); await it.page.getByRole("heading", { name: "Green Room" }).waitFor();
  go(); await saved; await openMe(it);
  await it.status("Saved."); await it.page.getByText("Slow save words").waitFor();
  assert.deepEqual([it.host.asked.filter((a) => a === "POST /cami").length, (await it.host.store.read()).profile.story.about], [1, "Slow save words"]);
  await it.close();
});

test("a save that fails while she is elsewhere is said when she comes back, and her edits are there", async () => {
  const it = await open({ at: "room" }); await openMe(it);
  await it.tap("Edit"); await it.box("About").fill("Not saved yet");
  const [hold, go] = gate(); it.host.wait = hold;
  const lost = it.page.waitForEvent("requestfailed", (r) => r.method() === "POST");
  await it.tap("Save"); await it.status("Saving…");
  await it.tap("Back"); await it.page.getByRole("heading", { name: "Green Room" }).waitFor();
  it.host.down = true; go(); await lost; it.host.down = false; await openMe(it);
  await it.status("Save not confirmed."); assert.equal(await it.box("About").inputValue(), "Not saved yet");
  await it.tap("Save"); await it.status("Saved."); await it.close();
});

test("edits this device can't keep stay on the page, say so, and can be saved", async () => {
  const it = await open({ at: "room" }), { page, host, tap, box, status, device } = it; await openMe(it);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === "choraleCami") throw new DOMException("full", "QuotaExceededError");
      return set.call(this, name, value);
    };
  });
  await tap("Edit"); await box("About").fill("Only here"); await status("This device couldn’t keep your edits");
  await wake(page); assert.deepEqual([await box("About").inputValue(), await device("choraleCami")], ["Only here", null]);
  await tap("Back"); await page.getByRole("heading", { name: "Green Room" }).waitFor(); await openMe(it); await status("This device couldn’t keep your edits");
  await tap("Save"); await status("Saved."); assert.equal((await host.store.read()).profile.story.about, "Only here");
  await it.close();
});

const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const hidden = async ({ page }, why) => {
  await page.waitForFunction(() => !document.querySelector("main textarea")); await frames(page);
  assert.doesNotMatch(await page.locator("body").innerText(), /Secret draft|A brass button/, why);
};

for (const [name, look] of [["is slow", "slow"], ["is dropped", 0], ["answers 503", 503]])
  test(`a refused save hides her edits even if the next look ${name}`, async () => {
    const it = await open({ profile: tale }), { host, page, tap, box } = it, [slow, go] = gate();
    await tap("Edit"); await box("About").fill("Secret draft");
    const looks = () => host.asked.filter((one) => one === "GET /cami").length, before = looks();
    host.odd = (method) => (method === "POST" ? 403 : look === "slow" ? slow : look);
    await tap("Save");
    if (look === "slow") await page.waitForResponse((r) => r.request().method() === "POST" && r.status() === 403).catch(() => {});
    else await alert(page, "Can’t read your profile from the Mac.");
    await hidden(it, name); assert.ok(looks() > before);
    host.odd = null; go(); if (look !== "slow") await tap("Try again");
    await box("About").waitFor(); assert.equal(await box("About").inputValue(), "Secret draft");
    await it.close();
  });

test("after a refusal, a dropped look or leaving and returning doesn't bring her words back", async () => {
  const it = await open({ at: "room", host: await mac(tale) }), { host, page, tap, box, device } = it; await openMe(it);
  await tap("Edit"); await box("About").fill("Secret draft");
  host.odd = () => 403; await wake(page); await alert(page, "This device isn’t allowed to open your profile."); await hidden(it, "refused");
  host.odd = () => 0; await tap("Try again"); await alert(page, "Can’t read your profile from the Mac."); await hidden(it, "dropped");
  const [slow, go] = gate(); host.odd = () => slow;
  await tap("Back"); await page.getByRole("heading", { name: "Green Room" }).waitFor(); await openMe(it); await hidden(it, "returned");
  host.odd = () => 0; go(0); await hidden(it, "returned and dropped");
  assert.equal(JSON.parse(await device("choraleCami")).fields.about, "Secret draft");
  await it.close();
});

test("a save's late answer doesn't bring her words back after a refusal", async () => {
  const it = await open({ profile: tale }), { host, page, tap, box, device } = it, [late, go] = gate();
  await tap("Edit"); await box("About").fill("Secret draft"); host.late = late;
  const answered = page.waitForResponse((r) => r.request().method() === "POST");
  await tap("Save"); await it.status("Saving…");
  while ((await host.store.read()).profile.story.about !== "Secret draft") await frames(page);
  host.odd = () => 403; await wake(page); await alert(page, "This device isn’t allowed to open your profile.");
  go(); await answered; await page.waitForFunction(() => !localStorage.getItem("choraleCami")); await hidden(it, "after the answer");
  host.odd = null; await tap("Try again"); await page.getByText("Secret draft").waitFor(); assert.equal(await device("choraleCami"), null);
  await it.close();
});

/** Presses where a button has just appeared, in the same moment, and says what took the press. */
const pressArrival = (page, name) => page.evaluate((name) => {
  window.took = new Promise((done) => new MutationObserver((_, watch) => {
    const button = [...document.querySelectorAll("footer button")].find((one) => one.textContent === name);
    if (!button) return;
    watch.disconnect();
    const { x, y, width, height } = button.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button");
    hit?.click();
    done(hit?.textContent ?? "nothing");
  }).observe(document.body, { subtree: true, childList: true }));
}, name);

for (const [width, size] of [[390], [320, 30]])
  test(`a press meant for another button never replaces a newer copy or drops her edits, at ${width}`, async () => {
    const it = await open({ width, size, profile: tale }), { host, page, tap, box } = it;
    await tap("Edit"); await box("About").fill("Mine");
    await host.store.save({ story: { about: "Newer" } }, (await host.store.read()).version);
    await pressArrival(page, "Save mine instead"); await wake(page);
    assert.equal(await page.evaluate(() => window.took), "nothing");
    await pressArrival(page, "Discard edits"); await tap("Use the saved one");
    assert.equal(await page.evaluate(() => window.took), "nothing");
    assert.deepEqual([(await host.store.read()).profile.story.about, await box("About").inputValue()], ["Newer", "Mine"]);
    await tap("Keep editing"); await tap("Save mine instead"); await it.status("Saved.");
    assert.equal((await host.store.read()).profile.story.about, "Mine");
    await it.close();
  });

test("edits changed while the browser had put the page away are taken up when it returns", async () => {
  const { page, tap, box, close } = await open(); await tap("Edit"); await box("About").fill("Older");
  await page.evaluate(() => {
    const edit = JSON.parse(localStorage.getItem("choraleCami")); edit.fields.about = "Newer";
    localStorage.setItem("choraleCami", JSON.stringify(edit)); dispatchEvent(new Event("pageshow"));
  });
  await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some((one) => one.value === "Newer"));
  assert.equal(await box("About").inputValue(), "Newer"); await close();
});

test("15. Settings links Your profile on /room and /projects, never on ?live=true", async () => {
  for (const [at, heading] of [["room", "Green Room"], ["projects", "Projects"]]) {
    const it = await open({ at }); await openMe(it); await it.page.getByRole("heading", { name: "Your profile" }).waitFor();
    await it.tap("Back"); await it.page.getByRole("heading", { name: heading }).waitFor(); await it.close();
  }
  const live = await open({ at: "?live=true" }); await live.tap("Settings");
  assert.deepEqual([await live.page.getByRole("link", { name: "Your profile" }).count(), live.host.asked.filter((a) => a.includes("/cami")).length], [0, 0]);
  await live.close();
});

test("16. the whole page works by keyboard without losing focus to body", async () => {
  const { page, button, status, close } = await open();
  const focusOk = async (label) => assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), "BODY", label);
  const press = async (name) => { await button(name).focus(); await page.keyboard.press("Enter"); };
  await button("Edit").waitFor(); await press("Edit");
  await page.getByRole("radio", { name: camiPictures.usual }).waitFor(); await focusOk("after Edit");
  await press("Add a memory"); await page.getByRole("textbox", { name: "Memory 1", exact: true }).waitFor(); await focusOk("after Add");
  await page.keyboard.insertText("Keyboard memory");
  await press("Remove memory 1"); await page.waitForFunction(() => !document.querySelector('[aria-label="Remove memory 1"]')); await focusOk("after Remove");
  await press("Save"); await status("Saved."); await focusOk("after Save");
  await close();
});
