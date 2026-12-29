// Lyra's conversation on the phone page, with a pretend Mac and invented words.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = new URL("../../../../", import.meta.url);
const shots = new URL("artifacts/lyra-shots/", root);
await mkdir(shots, { recursive: true });
const html = await readFile(new URL("artifacts/phone/index.html", root), "utf8");
const policy = "default-src 'none'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const base = "https://chorale.test/chorale/";
const browser = await chromium.launch({ channel: "chrome" });
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const talk = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? "assistant" : "user", id: "m" + i, text: `Line ${i}. ` + "The kettle is on and the lamp is lit. ".repeat(4) }));

/** `mac.answer` is what a message meets: a reply, a status, "lost" or a promise of one. */
async function open(at = "#lyra", { width = 390, height = 693, size, messages = [], agents = [], ...more } = {}) {
  const mac = { messages, busy: false, down: 0, posts: [], answer: "Good evening.", asked: [], version: "", list: [], listDown: 0, changes: [], ...more };
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => /Content Security|Refused/.test(m.text()) && errors.push(m.text()));
  await page.route("**/*", async (route) => {
    const request = route.request(), { origin, pathname } = new URL(request.url());
    if (origin !== "https://chorale.test") return errors.push("asked " + request.url()), route.abort();
    if (pathname.endsWith("/version.txt")) return route.fulfill({ body: mac.version });
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": policy }, body: html });
    mac.asked.push(request.method() + " " + pathname.split("/chorale/")[1]);
    if (pathname.endsWith("/agents")) return route.fulfill({ json: { agents } });
    if (pathname.endsWith("/room")) return route.fulfill({ json: { notes: [], more: false } });
    if (pathname.endsWith("/agents/t2"))
      return route.fulfill({ json: { name: "Wren", key: "k", draftKey: "one", status: "idle", canSend: true, transcript: true, turns: [{ id: "a", by: "Wren", text: "Hello from Wren." }] } });
    if (pathname.endsWith("/api/lyra/memory")) {
      if (mac.listDown) return route.fulfill({ status: mac.listDown });
      if (request.method() === "POST") {
        const change = request.postDataJSON();
        mac.changes.push(change);
        if (change.forget) mac.list = mac.list.filter((one) => one.id !== change.forget);
        else mac.list = [...mac.list, { id: "n" + mac.changes.length, text: change.remember }];
      }
      return route.fulfill({ json: { remembered: mac.list } });
    }
    if (!pathname.endsWith("/api/lyra") && !pathname.endsWith("/api/lyra/rehearsal")) return route.fulfill({ status: 404 });
    const told = () => route.fulfill({ json: { messages: mac.messages, busy: mac.busy } });
    if (request.method() === "GET") return mac.down ? (mac.down === "gone" ? route.abort() : route.fulfill({ status: mac.down })) : told();
    const post = request.postDataJSON();
    mac.posts.push({ ...post, headers: request.headers() });
    const answer = await mac.answer;
    if (answer === "lost") return route.abort();
    if (typeof answer === "number") return route.fulfill({ status: answer });
    if (!mac.messages.some((m) => m.id === post.id)) mac.save(post, answer);
    return told();
  });
  mac.save = ({ id, text }, reply) => (mac.messages = [...mac.messages, { role: "user", id, text }, { role: "assistant", id: "to-" + id, text: reply }]);
  /** Holds the answer back until it is let go. */
  mac.hold = () => {
    let go;
    mac.answer = new Promise((done) => (go = done));
    mac.busy = true;
    return (answer) => ((mac.busy = false), go(answer));
  };
  await page.goto(base + at);
  await page.locator("h1").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const box = page.locator("textarea"), button = page.locator("#send");
  return {
    page, mac, box, button,
    ready: () => page.waitForFunction(() => document.querySelector(".title small")?.textContent .match(/^(Here|Not sent)$/)),
    async send(words) {
      await page.waitForFunction(() => document.querySelector(".title small")?.textContent .match(/^(Here|Not sent)$/));
      await box.fill(words);
      await button.tap();
    },
    says: (words) => page.locator("#notice", { hasText: words }).waitFor(),
    article: (words) => page.locator("article", { hasText: words }),
    shot: (name) => page.screenshot({ path: fileURLToPath(new URL(name + ".png", shots)) }),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const troubles = (page) => page.evaluate(() => {
  const found = [];
  if (document.documentElement.scrollWidth > innerWidth) found.push("sideways");
  for (const el of document.querySelectorAll("#app *")) {
    const box = el.getBoundingClientRect(), name = el.tagName + " " + el.textContent.slice(0, 30);
    if (!box.width) continue;
    if (box.right > innerWidth + 0.5 || box.left < -0.5) found.push("off the page: " + name);
    if (el.matches("button, a[href], textarea") && box.height < 44) found.push("small: " + name);
  }
  // Her profile has a box too, but that one scrolls with the page.
  const box = document.querySelector("textarea:not(main *)")?.getBoundingClientRect();
  if (box && box.bottom > innerHeight) found.push("the box is below the page");
  return found;
});

describe("Lyra", { concurrency: 3, timeout: 60000 }, () => {
  after(() => browser.close());

  test("Lyra’s live row opens the shared rehearsal without touching private chat", async () => {
    const { page, mac, close, ready, send, says, article, shot } = await open("", {
      width: 320, size: 30, agents: [{ address: "t7", app: "lyra", name: "Lyra", status: "idle" }],
    });
    try {
      const row = page.locator("a.agent").first();
      assert.match(await row.innerText(), /Lyra · Mac/);
      await row.tap();
      await page.waitForURL("**/#rehearsal");
      await ready();
      assert.equal(await page.locator("#notice").innerText(), "Also shows on the Mac.");
      const heading = page.locator("header h1");
      assert.equal(await heading.innerText(), "Lyra · Mac");
      const fits = await heading.evaluate((el) => ({
        scrollW: el.scrollWidth, clientW: el.clientWidth,
        scrollH: el.scrollHeight, clientH: el.clientHeight,
      }));
      assert.ok(fits.scrollW <= fits.clientW + 1, "header fits horizontally: " + JSON.stringify(fits));
      assert.ok(fits.scrollH <= fits.clientH + 1, "header does not clip vertically: " + JSON.stringify(fits));
      await page.locator("textarea").fill("Typing a draft");
      assert.equal(await page.locator("#notice").innerText(), "Also shows on the Mac.");
      await send("One more verse?");
      await article("Good evening.").waitFor();
      assert.equal(await page.locator("#notice").innerText(), "Also shows on the Mac.");
      await page.locator("textarea").fill("Another draft");
      assert.equal(await page.locator("#notice").innerText(), "Also shows on the Mac.");
      assert.ok(mac.asked.includes("POST api/lyra/rehearsal"));
      assert.ok(!mac.asked.some((x) => x.endsWith("api/lyra")));
      await shot("rehearsal");
      assert.deepEqual(await troubles(page), []);
      await page.locator("textarea").fill("");
      mac.answer = 503;
      await send("Model hiccup");
      await says("Lyra couldn’t answer. Your words are still here.");
      assert.doesNotMatch(await page.locator("#notice").innerText(), /isn’t running|Not running/);
      mac.answer = "Good evening.";
      await page.locator("a.me").tap();
      await page.locator("main.profile").waitFor();
      assert.ok((await page.locator("main.profile").innerText()).includes("private Lyra chat and its memory list stay separate"));
      assert.ok(!mac.asked.some((x) => x.endsWith("api/lyra/memory")));
      await page.locator(".back").tap();
      await page.waitForURL("**/#rehearsal");
      await page.locator("textarea").fill("Rehearsal draft");
      await page.locator(".back").tap();
      await page.getByRole("link", { name: /Lyra ❤️/ }).tap();
      await ready();
      assert.equal(await page.locator("textarea").inputValue(), "");
    } finally { await close(); }
  });

  test("Rehearsal fits at 390 wide with 30 pixel words, states Mac visibility, and explains when stopped", async () => {
    const { page, mac, close, ready, shot } = await open("#rehearsal", { width: 390, height: 693, size: 30 });
    try {
      await ready();
      assert.equal(await page.locator("#notice").innerText(), "Also shows on the Mac.");
      const heading = page.locator("header h1");
      assert.equal(await heading.innerText(), "Lyra · Mac");
      const fits = await heading.evaluate((el) => ({
        scrollW: el.scrollWidth, clientW: el.clientWidth,
        scrollH: el.scrollHeight, clientH: el.clientHeight,
      }));
      assert.ok(fits.scrollW <= fits.clientW + 1, "header fits horizontally: " + JSON.stringify(fits));
      assert.ok(fits.scrollH <= fits.clientH + 1, "header does not clip vertically: " + JSON.stringify(fits));
      await shot("rehearsal-390-30");
      assert.deepEqual(await troubles(page), []);
      await page.locator("textarea").fill("Keep this draft");
      mac.down = 503;
      await page.locator("#notice", { hasText: "Not running on the Mac." }).waitFor();
      assert.equal(await page.locator("#notice").innerText(), "Not running on the Mac.");
      assert.match(await page.locator("main").innerText(), /cd ~\/chorale-agents && node scripts\/phone\/lyra\/terminal\/terminal\.js/);
      assert.equal(await page.locator("#send").isDisabled(), true);
      assert.equal(await page.locator("textarea").inputValue(), "Keep this draft");
    } finally { await close(); }
  });

  test("Lyra stopped screen fits cleanly at 320 wide with 30 pixel text", async () => {
    const { page, close, shot } = await open("#rehearsal", { width: 320, height: 568, size: 30, down: 503 });
    try {
      await page.locator("#notice", { hasText: "Not running on the Mac." }).waitFor();
      assert.match(await page.locator("main").innerText(), /cd ~\/chorale-agents && node scripts\/phone\/lyra\/terminal\/terminal\.js/);
      const noticeFits = await page.locator("#notice").evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
      assert.equal(noticeFits, true, "short offline notice fits without scrolling");
      await shot("rehearsal-stopped-320-30");
      assert.deepEqual(await troubles(page), []);
    } finally { await close(); }
  });

  test("Tapping Lyra in the Green Room cast opens the shared rehearsal", async () => {
    const { page, close } = await open("?view=room", {
      agents: [{ address: "t7", app: "lyra", name: "Lyra", status: "working" }],
    });
    try {
      const lyraCast = page.locator(".cast a", { hasText: "Lyra" });
      await lyraCast.waitFor();
      assert.equal(await lyraCast.getAttribute("href"), "./#rehearsal");
    } finally { await close(); }
  });

  test("Lyra is on the list even when no agents are running, and Back returns there", async () => {
    const { page, close, ready } = await open("");
    await page.getByText("No agents are running.").waitFor();
    const row = page.getByRole("link", { name: /Lyra/ });
    assert.match(await row.innerText(), /Lyra ❤️/);
    await row.tap();
    await ready();
    assert.equal(new URL(page.url()).hash, "#lyra");
    assert.equal(await page.locator("h1").innerText(), "Lyra ❤️");
    await page.goBack();
    await page.getByText("No agents are running.").waitFor();
    await page.goForward();
    await ready();
    await page.getByRole("link", { name: "Back to live agents" }).tap();
    assert.equal(await page.locator("h1").innerText(), "The choir");
    assert.equal(new URL(page.url()).hash, "");
    await close();
  });

  test("The Mac being out of reach leaves Lyra on the list, and her page says so", async () => {
    const { page, says, button, mac, close } = await open("", { agents: "broken", down: 503 });
    await page.getByText("Can’t reach the Mac.").waitFor();
    await page.getByRole("link", { name: /Lyra/ }).tap();
    await says("Lyra isn’t available right now.");
    await page.locator("textarea").fill("Are you there?");
    assert.equal(await button.isDisabled(), true);
    mac.down = 0;
    await page.waitForFunction(() => !document.querySelector("#send").disabled);
    await close();
  });

  test("Her page has words only, and shows her portrait", async () => {
    const { page, ready, close } = await open("#lyra", { messages: talk(2) });
    await ready();
    for (const part of ["#photo", "#files", "#queue", "#anyway", "#request button", "#attention button"])
      assert.equal(await page.locator(part + ":visible").count(), 0, part);
    assert.doesNotMatch(await page.locator("body").innerText(), /terminal|approv/i);
    const [shown, drawn, wide] = await page.locator("a.me img").evaluate(async (img) => (await img.decode(), [img.src, lyraPortrait(), img.naturalWidth]));
    assert.equal(shown, drawn);
    assert.ok(wide > 0);
    await close();
  });

  test("A message waits in plain sight, then both sides of it appear", async () => {
    const { page, mac, box, button, send, says, article, shot, close } = await open("#lyra", { messages: talk(2) });
    const go = mac.hold();
    await send("Is it raining?");
    await says("Lyra is thinking.");
    assert.equal(await page.locator(".title small").innerText(), "Thinking");
    assert.equal(await box.inputValue(), "Is it raining?");
    assert.equal(await button.isDisabled(), true);
    assert.equal(await article("Is it raining?").count(), 0, "nothing looks sent yet");
    await shot("thinking-390");
    go("Only a little.");
    await article("Only a little.").waitFor();
    assert.equal(await article("Is it raining?").count(), 1);
    assert.equal(await box.inputValue(), "");
    assert.equal(await page.locator("#notice").innerText(), "");
    const [{ headers, ...post }] = mac.posts;
    assert.match(post.id, uuid);
    assert.deepEqual({ ...post, id: "" }, { text: "Is it raining?", id: "", after: "m1" });
    assert.equal(headers["x-chorale"], "1");
    assert.equal(headers["content-type"], "application/json");
    await close();
  });

  test("A failure keeps the words, and trying again uses the same name for them", async () => {
    const { mac, box, page, button, send, says, article, shot, close } = await open("#lyra", { answer: 503 });
    await send("Sing me something");
    await says("Lyra couldn’t answer. Your words are still here");
    assert.equal(await box.inputValue(), "Sing me something");
    assert.equal(await page.locator(".title small").innerText(), "Not sent");
    const colour = () => page.locator("#notice").evaluate((el) => getComputedStyle(el).color);
    const failed = await colour();
    await shot("failed-390");
    const go = mac.hold();
    await button.tap();
    await says("Lyra is thinking.");
    assert.notEqual(await colour(), failed, "waiting and failing look different");
    go("La la.");
    await article("La la.").waitFor();
    assert.equal(mac.posts[0].id, mac.posts[1].id);
    mac.answer = 503;
    await send("One more");
    await says("couldn’t answer");
    await box.fill("One more, please");
    await button.tap();
    await says("couldn’t answer");
    assert.notEqual(mac.posts[2].id, mac.posts[3].id, "changed words are a new message");
    await close();
  });

  test("A lost answer is found again without asking twice", async () => {
    const { page, mac, box, send, says, article, close } = await open();
    const go = mac.hold();
    await send("Did you hear me?");
    await says("Lyra is thinking.");
    go("lost");
    mac.busy = true;
    await new Promise((done) => setTimeout(done, 500));
    await says("Lyra is thinking.");
    assert.equal(await box.inputValue(), "Did you hear me?");
    // The Mac can still say busy for a moment after it has saved her answer.
    mac.save(mac.posts[0], "I did.");
    await article("I did.").waitFor();
    assert.equal(await page.locator("#notice").innerText(), "");
    mac.busy = false;
    assert.equal(await box.inputValue(), "");
    assert.equal(mac.posts.length, 1);
    await close();
  });

  test("When nothing can be reached, she is told it may have arrived, and it is settled later", async () => {
    const { mac, box, send, says, article, close } = await open();
    const go = mac.hold();
    await send("Hello from the train");
    await says("Lyra is thinking.");
    mac.down = "gone";
    go("lost");
    await says("may have reached her");
    assert.equal(await box.inputValue(), "Hello from the train");
    mac.save(mac.posts[0], "Hello back.");
    mac.down = 0;
    await article("Hello back.").waitFor();
    assert.equal(await box.inputValue(), "");
    await close();
  });

  test("Words she has deleted or changed are never said to be still here", async () => {
    const { page, mac, box, send, says, ready, close } = await open("#lyra", { answer: 503 });
    const notice = () => page.locator("#notice").innerText();
    for (const left of ["", "Something else"]) {
      await send("Never mind this");
      await says("Your words are still here");
      await box.fill(left);
      await page.reload();
      await ready();
      assert.equal(await box.inputValue(), left);
      assert.equal(await notice(), "Nothing said yet. Lyra is here if you’d like to talk.");
    }
    mac.answer = "lost";
    mac.down = "gone";
    await box.fill("Or this");
    await page.locator("#send").tap();
    await says("Your words are still here");
    await box.fill("");
    await page.waitForFunction(() => !/still here/.test(document.querySelector("#notice").textContent));
    assert.match(await notice(), /may have reached her/);
    await close();
  });

  test("Another tab getting there first keeps these words and shows the others", async () => {
    const { mac, box, button, send, says, article, close } = await open("#lyra", { answer: 409, messages: talk(2) });
    await send("From the phone");
    mac.save({ id: "other", text: "From the Mac" }, "Hello, Mac.");
    await says("Something else was said first");
    await article("Hello, Mac.").waitFor();
    assert.equal(await box.inputValue(), "From the phone");
    mac.answer = "Hello, phone.";
    await button.tap();
    await article("Hello, phone.").waitFor();
    assert.equal(mac.posts.at(-1).after, "to-other");
    await close();
  });

  test("A reload while she thinks picks the wait up, and a restart gives the words back", async () => {
    const { page, mac, box, send, says, ready, article, close } = await open();
    mac.hold();
    await send("Still there?");
    await says("Lyra is thinking.");
    await page.reload();
    await says("Lyra is thinking.");
    assert.equal(await box.inputValue(), "Still there?");
    mac.busy = false;
    await says("didn’t get through");
    assert.equal(await box.inputValue(), "Still there?");
    mac.answer = "Here again.";
    await page.locator("#send").tap();
    await article("Here again.").waitFor();
    await ready();
    assert.equal(mac.posts[0].id, mac.posts[1].id);
    await close();
  });

  test("The limit is in bytes, and is said in words before sending", async () => {
    const { mac, box, button, says, ready, send, article, close } = await open();
    await ready();
    await box.fill("é".repeat(601));
    await says("too long for one message to Lyra");
    assert.equal(await button.isDisabled(), true);
    await box.press("Meta+Enter");
    assert.equal(mac.posts.length, 0);
    assert.equal((await box.inputValue()).length, 601);
    await send("é".repeat(600));
    await article("Good evening.").waitFor();
    assert.equal(mac.posts.length, 1);
    await close();
  });

  test("Her draft is her own, and an answer is followed while Cami is elsewhere", async () => {
    const agents = [{ address: "t2", name: "Wren", status: "idle", where: "~" }];
    const { page, mac, box, send, says, ready, article, close } = await open("", { agents });
    await page.locator("a.agent").tap();
    await article("Hello from Wren.").waitFor();
    await box.fill("for Wren");
    await page.locator(".back").tap();
    await page.getByRole("link", { name: /Lyra/ }).tap();
    await ready();
    assert.equal(await box.inputValue(), "");
    const go = mac.hold();
    await send("for Lyra");
    await says("Lyra is thinking.");
    await page.locator(".back").tap();
    await page.locator("a.agent").tap();
    assert.equal(await box.inputValue(), "for Wren");
    go("Kept for you.");
    await page.waitForTimeout(300);
    await box.fill("for Wren still");
    await page.locator(".back").tap();
    await page.getByRole("link", { name: /Lyra/ }).tap();
    await article("Kept for you.").waitFor();
    assert.equal(await box.inputValue(), "");
    await box.fill("half a thought");
    await page.reload();
    await ready();
    assert.equal(await box.inputValue(), "half a thought");
    await page.locator(".back").tap();
    await page.locator("a.agent").tap();
    await article("Hello from Wren.").waitFor();
    assert.equal(await box.inputValue(), "for Wren still");
    await close();
  });

  test("An answer never moves someone reading further up", async () => {
    const { page, mac, send, says, article, close } = await open("#lyra", { messages: talk(30) });
    const top = () => page.locator("main").evaluate((m) => m.scrollTop);
    const go = mac.hold();
    await send("Tell me a long one");
    await says("Lyra is thinking.");
    await page.locator("main").evaluate((m) => (m.scrollTop = 700));
    await page.locator("#latest").waitFor();
    go("A long one. ".repeat(60));
    await article("A long one.").waitFor({ state: "attached" });
    assert.equal(await top(), 700);
    assert.match(await page.locator("#latest").innerText(), /New reply/);
    await page.locator(".back").tap();
    await page.getByRole("link", { name: /Lyra/ }).tap();
    await article("Line 0.").waitFor();
    assert.equal(await top(), 700);
    await close();
  });

  test("What she says stays words", async () => {
    const text = '<img src="https://elsewhere.test/a.png" onerror="window.bad=1"> <script>window.bad=1</script> **bold** ![x](https://elsewhere.test/b.png)';
    const { page, article, close } = await open("#lyra", { messages: [{ role: "user", id: "a", text: "<b>hi</b>" }, { role: "assistant", id: "b", text }] });
    await article("bold").waitFor();
    assert.equal(await page.locator("article p").locator("img, script, b, iframe").count(), 0);
    assert.equal(await article("<b>hi</b>").count(), 1);
    assert.equal(await page.evaluate(() => window.bad), undefined);
    await close();
  });

  test("A new version can't reload the page while a message is on its way", async () => {
    const { page, mac, send, says, article, close } = await open("#lyra", { version: "0123456789ab" });
    const go = mac.hold();
    await send("Wait for me");
    await says("Lyra is thinking.");
    await page.evaluate(() => checkUpdate());
    await page.locator("#update").waitFor();
    assert.equal(await page.locator("#update").isDisabled(), true);
    await page.locator("a.me").tap();
    await page.getByText("she/her").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(await page.locator("#update").isDisabled(), true, "her profile isn't a way round it");
    await page.locator(".back").tap();
    go("Of course.");
    await article("Of course.").waitFor();
    assert.equal(await page.locator("#update").isDisabled(), false);
    await close();
  });

  test("Her name or portrait opens a profile that says plainly how she runs", async () => {
    for (const part of ["h1", "a.me img"]) {
      const { page, mac, ready, close } = await open("#lyra", { messages: talk(2) });
      await ready();
      await page.locator(part).tap();
      await page.locator("main.profile").waitFor();
      assert.equal(new URL(page.url()).hash, "#lyra-profile");
      assert.equal(await page.title(), "Lyra · Chorale");
      assert.equal(await page.evaluate(() => document.activeElement.textContent), "Lyra ❤️");
      const words = await page.locator("main").innerText();
      for (const said of ["Lyra ❤️", "she/her", "lavender hood", "crescent at her collar", "keyhole on her back", "Neutrino-2", "Mac mini", "last seven exchanges", "No tools", "Private"])
        assert.ok(words.includes(said), said);
      assert.doesNotMatch(words, /resume|terminal|grammatical|program\b|earlier conversations/i);
      assert.equal(await page.locator("main").locator("a, input").count(), 0);
      const [shown, drawn] = await page.locator("main img").evaluate((img) => [img.src, lyraPortrait()]);
      assert.equal(shown, drawn);
      // Cami's own picture is beside her messages.
      assert.deepEqual([...new Set(mac.asked)].sort(), ["GET api/cami", "GET api/lyra", "GET api/lyra/memory"]);
      await close();
    }
  });

  test("A direct link opens her profile, and every way back works", async () => {
    const { page, ready, close } = await open("#lyra-profile", { messages: talk(2) });
    const profile = page.locator("main.profile"), back = page.getByRole("link", { name: "Back to the conversation" });
    await profile.waitFor();
    await page.reload();
    await profile.waitFor();
    await back.tap();
    await ready();
    assert.equal(new URL(page.url()).hash, "#lyra");
    await page.goBack();
    await profile.waitFor();
    await page.goForward();
    await ready();
    await page.locator("a.me").press("Enter");
    await profile.waitFor();
    await page.goBack();
    await ready();
    await page.locator(".back").tap();
    await page.getByText("No agents are running.").waitFor();
    await close();
  });

  test("Her profile keeps the draft and the reading place, and an answer meanwhile moves nothing", async () => {
    const { page, mac, box, ready, send, says, article, close } = await open("#lyra", { messages: talk(30) });
    const main = page.locator("main"), top = () => main.evaluate((m) => m.scrollTop);
    await ready();
    await box.fill("half a thought");
    await main.evaluate((m) => (m.scrollTop = 700));
    await page.locator("#latest").waitFor();
    const there = async (leave) => {
      await page.locator("a.me").tap();
      await page.locator("main.profile").waitFor();
      await main.evaluate((m) => (m.scrollTop = 90));
      await leave();
      await ready();
    };
    for (const leave of [() => page.locator(".back").tap(), () => page.goBack()]) {
      await there(leave);
      assert.equal(await top(), 700);
      assert.equal(await box.inputValue(), "half a thought");
    }
    const go = mac.hold();
    await send("Tell me a long one");
    await says("Lyra is thinking.");
    await main.evaluate((m) => (m.scrollTop = 700));
    await page.locator("#latest").waitFor();
    await page.locator("a.me").tap();
    await page.getByText("Thinking", { exact: true }).waitFor();
    go("A long one. ".repeat(60));
    await page.getByText("Here", { exact: true }).waitFor();
    await page.locator(".back").tap();
    await article("A long one.").waitFor({ state: "attached" });
    assert.equal(await top(), 700);
    assert.equal(await box.inputValue(), "");
    assert.equal(mac.posts.length, 1);
    await close();
  });

  test("Her profile loaded again, with the text larger, still leads back to the same words", async () => {
    const { page, box, ready, close } = await open("#lyra", { messages: talk(30) });
    const main = page.locator("main"), top = () => main.evaluate((m) => m.scrollTop);
    const first = () => main.evaluate((m) => [...m.children].find((el) => el.getBoundingClientRect().bottom > m.getBoundingClientRect().top + 1).innerText.match(/Line \d+/)[0]);
    await ready();
    await box.fill("half a thought");
    await main.evaluate((m) => (m.scrollTop = 1500));
    await page.locator("#latest").waitFor();
    const words = await first();
    const away = async (change) => {
      await page.locator("a.me").tap();
      await page.locator("main.profile").waitFor();
      await change();
      await page.locator("main.profile").waitFor();
      await page.locator(".back").tap();
      await ready();
      await page.waitForFunction(() => document.querySelectorAll("main article").length === 30);
      assert.equal(await box.inputValue(), "half a thought");
      assert.equal(await page.locator("#latest").isVisible(), true);
    };
    await away(() => page.reload());
    assert.ok(Math.abs((await top()) - 1500) <= 2, "at " + (await top()));
    await away(async () => {
      await page.evaluate(() => (setSize(size + 1), setSize(size + 1)));
      await page.reload();
    });
    assert.equal(await first(), words);
    assert.ok((await top()) > 1600, "the larger words make the same place further down");
    await close();
  });

  test("Cami adds to her list, forgets something, and puts it back", async () => {
    const { page, mac, close } = await open("#lyra-profile", { messages: talk(2), list: [{ id: "a", text: "Tea, not <b>coffee</b>" }] });
    const list = page.locator(".memories"), box = page.getByLabel("Something for her to remember"), add = page.getByRole("button", { name: "Remember this" });
    await list.getByText("Tea, not <b>coffee</b>").waitFor();
    assert.equal(await add.isDisabled(), true);
    await box.fill("The kettle is Bartholomew");
    await page.waitForTimeout(4500);
    assert.equal(await box.inputValue(), "The kettle is Bartholomew", "her status being asked for leaves it alone");
    await add.tap();
    await list.getByText("Bartholomew").waitFor();
    assert.equal(await box.inputValue(), "");
    await page.getByRole("button", { name: "Forget: Tea, not <b>coffee</b>" }).tap();
    await page.getByText("Forgotten. It may still be in your recent messages.").waitFor();
    assert.equal(await list.locator("li").count(), 1);
    await page.getByRole("button", { name: "Put it back" }).tap();
    await list.getByText("Tea, not").waitFor();
    assert.equal(await page.getByRole("button", { name: "Put it back" }).isVisible(), false);
    assert.deepEqual(mac.changes, [{ remember: "The kettle is Bartholomew" }, { forget: "a" }, { remember: "Tea, not <b>coffee</b>" }]);
    assert.equal(mac.posts.length, 0, "none of it is a message to her");
    await close();
  });

  test("Words for her list are kept when they don't get through, and through a reload", async () => {
    const { page, mac, close } = await open("#lyra-profile", { listDown: 503 });
    const box = page.getByLabel("Something for her to remember"), add = page.getByRole("button", { name: "Remember this" });
    await page.getByText("Her list can’t be read just now.").waitFor();
    assert.ok((await page.locator("main").innerText()).includes("Neutrino-2"), "the rest of the page is there");
    await box.fill("The kettle is Bartholomew");
    assert.equal(await add.isDisabled(), true, "not until she can see what is there");
    mac.listDown = 0;
    await page.getByRole("button", { name: "Try again" }).tap();
    await page.getByText("Nothing yet.").waitFor();
    for (const [status, says] of [[409, "Her list is full."], [413, "That’s too long."], [503, "it may not have changed"]]) {
      mac.listDown = status;
      await add.tap();
      await page.getByText(says).waitFor();
      assert.equal(await box.inputValue(), "The kettle is Bartholomew");
    }
    await page.reload();
    assert.equal(await box.inputValue(), "The kettle is Bartholomew");
    await box.fill("é".repeat(161));
    await page.getByText("That’s too long to keep.").waitFor();
    assert.equal(await add.isDisabled(), true);
    await close();
  });

  test("Her profile can be read when the Mac can't be reached", async () => {
    const { page, close } = await open("#lyra-profile", { down: 503 });
    await page.getByText("Not connected", { exact: true }).waitFor();
    assert.ok((await page.locator("main").innerText()).includes("Neutrino-2"));
    await close();
  });

  for (const [width, height, size] of [[390, 693, 20], [320, 568, 30], [390, 340, 30], [844, 390, 20]])
    test(`Everything fits at ${width} by ${height} with ${size} pixel words`, async () => {
      const { page, mac, send, says, ready, article, box, shot, close } = await open("", { width, height, size, agents: [{ address: "t2", name: "Wren", status: "idle", where: "~" }], messages: talk(4), list: [{ id: "a", text: "The kettle is called Bartholomew, and Bartholomew is not to be hurried" }] });
      const name = `${width}x${height}-${size}`;
      await page.locator("a.agent").waitFor();
      assert.deepEqual(await troubles(page), []);
      await shot("list-" + name);
      await page.getByRole("link", { name: /Lyra/ }).tap();
      await ready();
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), size + "px");
      await shot("talk-" + name);
      const go = mac.hold();
      await send("How is the garden?");
      await says("Lyra is thinking.");
      assert.deepEqual(await troubles(page), []);
      go(503);
      await says("Your words are still here");
      assert.deepEqual(await troubles(page), []);
      if (height > 400) assert.equal(await page.locator("#notice").evaluate((el) => el.scrollHeight <= el.clientHeight + 1), true, "all of the notice shows");
      await shot("failed-" + name);
      await page.locator("a.me").tap();
      const main = page.locator("main.profile");
      await main.waitFor();
      assert.match(await main.locator("dl").innerText(), /^Status\s+Here\s/, "a message that failed isn't how she is");
      assert.deepEqual(await troubles(page), []);
      await shot("profile-" + name);
      await main.getByRole("button", { name: "Remember this" }).scrollIntoViewIfNeeded();
      await shot("list-of-hers-" + name);
      assert.equal(await main.evaluate((m) => (m.scrollTo(0, 1e6), m.lastElementChild.getBoundingClientRect().bottom <= m.getBoundingClientRect().bottom)), true, "the end can be reached");
      await shot("profile-end-" + name);
      await close();
    });

  test("By keyboard, everything on her page is reached in order and named", async () => {
    const { page, ready, box, close } = await open("#lyra", { messages: talk(2) });
    await ready();
    await box.fill("Hello");
    const names = [];
    await page.evaluate(() => document.activeElement.blur());
    await page.locator("h1").evaluate((h) => { h.tabIndex = -1; h.focus(); });
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      names.push(await page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent));
    }
    assert.deepEqual(names, ["Settings", "Conversation", "Message Lyra", "Send to Lyra"]);
    await page.keyboard.press("Enter");
    await page.locator("article", { hasText: "Good evening." }).waitFor();
    await close();
  });
});
