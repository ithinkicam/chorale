import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { camiPicture, camiPictures } from "../../../shared/choir/portraits.js";
import { portraitSvg } from "../../../shared/choir/svg.js";
import { camiApi, camiStore } from "../cami.js";
import { grantGate } from "../grant.js";
import { temporary } from "../../../tests/tidy/temporary.js";

// Personal stories and Cami's picture, with invented people. Cami's page talks to the real route
// and storage, in a temporary folder.
const browser = await chromium.launch({ channel: "chrome" });
const pin = { host: "chorale.test", login: "owner" };
const tale = {
  about: "An invented alto.\n\nTwo parts of them.",
  keepsake: "A brass button",
  memories: ["The second thing", "The first thing"],
};

async function mac() {
  const folder = join(temporary("story"), "cami");
  const store = camiStore(folder);
  const api = camiApi({ ...pin, granted: grantGate("1", pin), store });
  const state = { folder, store, down: false, lose: false, grant: true, wait: null, saves: 0 };
  state.answer = async (route) => {
    const asked = route.request();
    await state.wait;
    if (state.down) return route.abort();
    const req = Readable.from([asked.postDataBuffer() ?? Buffer.from("")]);
    req.method = asked.method();
    if (req.method === "POST") state.saves++;
    req.headers = {
      ...(await asked.allHeaders()),
      host: pin.host,
      "tailscale-user-login": pin.login,
      "tailscale-app-capabilities": JSON.stringify({
        "chorale.local/cap/access": [{ access: state.grant }],
      }),
    };
    const reply = { status: 200, headers: {} };
    await api(req, {
      setHeader: (name, value) => (reply.headers[name] = value),
      writeHead(status) {
        reply.status = status;
        return this;
      },
      end: (body) => (reply.body = body),
    });
    return state.lose && req.method === "POST" ? route.abort() : route.fulfill(reply);
  };
  return state;
}

async function open(query, { host, story, terms, turns = [], width = 390, height = 700 } = {}) {
  host ??= await mac();
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://chorale.test/**", async (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html") }),
  );
  await page.route("**/api/cami", host.answer);
  await page.route("**/api/room**", (route) => route.fulfill({ json: { notes: [], more: false } }));
  await page.route("**/api/agents**", (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith("/agents")
        ? { agents: [] }
        : {
            name: "Wren", app: "codex", key: "key", draftKey: "one", status: "idle", canSend: true, transcript: true, turns,
            profile: { command: null, session: null, earlier: [], terms: terms ?? null, ...(story ? { story } : {}) },
          },
    }),
  );
  await page.goto("https://chorale.test/chorale/" + query);
  await page.locator("main").waitFor();
  const close = async () => {
    assert.deepEqual(errors, []);
    await context.close();
  };
  const tap = (name) => page.getByRole("button", { name, exact: true }).tap();
  const box = (name) => page.getByLabel(name, { exact: true });
  return { page, host, close, tap, box, says: (words) => page.getByText(words).first().waitFor() };
}
const mine = async (options) => {
  const it = await open("?view=cami", options);
  await it.page.locator(".choices button").first().waitFor();
  return it;
};
const words = (page) => page.locator("main").innerText();
const fits = async (page) => {
  assert.deepEqual(
    await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll("header,main,footer,section,fieldset,textarea")]
        .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName)),
    [],
  );
  assert.deepEqual(
    await page.evaluate(() =>
      [...document.querySelectorAll("button,a,textarea,fieldset label")].filter((e) => e.getClientRects().length)
        .filter((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height) < 44)
        .map((e) => e.textContent || e.className)),
    [],
  );
};
const drawing = (name) => "data:image/svg+xml;base64," + Buffer.from(portraitSvg(camiPicture(name))).toString("base64");
const shows = (page, where, name) =>
  page.waitForFunction(([where, src]) => document.querySelector(where)?.getAttribute("src") === src, [where, drawing(name)]);
const shot = (page, name) => page.screenshot({ path: "artifacts/phone-story-" + name + ".png" });

describe("Personal stories", { concurrency: true, timeout: 50000 }, () => {
  after(() => browser.close());

  test("A singer's own words come before the technical details", async () => {
    const { page, says, close } = await open("?view=profile&agent=t2", { story: tale, terms: { gender: "Neutral", pronouns: "they/them" } });
    await says("A brass button");
    const all = await words(page);
    const order = ["Wren", "they/them", "An invented alto.", "Keepsake", "The second thing", "The first thing", "Details", "Neutral", "Codex", "Resume"];
    assert.deepEqual([...order].sort((a, b) => all.indexOf(a) - all.indexOf(b)), order);
    await shot(page, "singer");
    await close();
  });

  test("A singer without a story, gender or pronouns has no empty places", async () => {
    for (const story of [undefined, {}, { about: " ", memories: [] }, { about: 4, memories: "x" }, "x"]) {
      const { page, says, close } = await open("?view=profile&agent=t2", { story, terms: { gender: null, pronouns: null } });
      await says("Details");
      assert.doesNotMatch(await words(page), /Keepsake|Memories|Pronouns|gender|Not specified/);
      await close();
    }
  });

  test("Story words are never markup", async () => {
    const bad = "<img src=x onerror=alert(1)><b>bold</b>";
    const story = { about: bad, keepsake: bad, memories: [bad] };
    const singer = await open("?view=profile&agent=t2", { story });
    await singer.says("Keepsake");
    const host = await mac();
    await host.store.save({ story }, "new");
    const own = await mine({ host });
    for (const { page, close } of [singer, own]) {
      assert.equal((await words(page)).split(bad).length, 4);
      assert.equal(await page.locator("main b, main img[src=x]").count(), 0);
      await close();
    }
  });

  test("Cami's portrait opens her own page and Back returns where she was", async () => {
    for (const [view, heading] of [["agents", "The choir"], ["room", "Green Room"]]) {
      const { page, close } = await open("?view=" + view);
      await page.getByRole("link", { name: "Your profile" }).tap();
      assert.match(page.url(), /view=cami$/);
      assert.equal(await page.locator("h1").innerText(), "Cami");
      await page.locator(".back").tap();
      assert.equal(await page.locator("h1").innerText(), heading);
      await close();
    }
  });

  test("An empty profile shows only her portrait and name, with a way to edit", async () => {
    const { page, host, close } = await mine();
    assert.equal(await words(page), "Cami");
    assert.equal(await page.locator("footer").innerText(), "Edit");
    await shot(page, "empty");
    await close();
    await assert.rejects(readFile(join(host.folder, "profile.json")), { code: "ENOENT" });
  });

  test("What Cami saves on one device appears on another", async () => {
    const { page, host, tap, box, says, close } = await mine();
    await tap("Edit");
    await box("Pronouns").fill("she/her");
    await box("About").fill(tale.about);
    await box("Keepsake").fill("A brass\nbutton");
    for (const memory of [...tale.memories].reverse()) {
      await tap("Add a memory");
      await page.waitForFunction(() => document.activeElement.value === "");
      await page.keyboard.insertText(memory);
    }
    assert.equal(host.saves, 0);
    await shot(page, "edit");
    await tap("Save");
    await says("Saved.");
    await shot(page, "cami");
    const other = await mine({ host });
    const all = await words(other.page);
    for (const part of ["she/her", tale.about, tale.keepsake]) assert.ok(all.includes(part), part);
    assert.deepEqual(await other.page.locator(".memories li").allTextContents(), tale.memories);
    assert.deepEqual((await host.store.read()).profile, { pronouns: "she/her", story: tale });
    await other.close();
    await close();
  });

  test("Unsaved edits survive leaving and reloading, and go only when Cami says so", async () => {
    const { page, host, tap, box, says, close } = await mine();
    await tap("Edit");
    await box("About").fill("Half a thought");
    await page.locator(".back").tap();
    await page.getByRole("link", { name: "Your profile" }).tap();
    assert.equal(await box("About").inputValue(), "Half a thought");
    await page.reload();
    await says("Your unsaved edits are still here.");
    assert.equal(await box("About").inputValue(), "Half a thought");
    await tap("Cancel");
    await says("Discard your unsaved edits?");
    await tap("Keep editing");
    assert.equal(await box("About").inputValue(), "Half a thought");
    await tap("Cancel");
    await tap("Discard edits");
    assert.equal(await words(page), "Cami");
    await page.reload();
    await page.getByRole("button", { name: "Edit" }).waitFor();
    assert.equal(host.saves, 0);
    await close();
  });

  test("A late answer from the Mac leaves the words and the cursor alone", async () => {
    const { page, host, tap, box, close } = await mine();
    await tap("Edit");
    await box("About").fill("Half");
    let go;
    host.wait = new Promise((resolve) => (go = resolve));
    await page.reload();
    await box("About").focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" a thought");
    await host.store.save({ story: { about: "Elsewhere" } }, "new");
    go();
    await page.getByText("Saved on another device").waitFor();
    await page.keyboard.insertText(", kept");
    assert.equal(await box("About").inputValue(), "Half a thought, kept");
    await close();
  });

  test("A slow read that answers after a save never brings the old words back", async () => {
    for (const fails of [false, true])
      for (const during of [false, true]) {
        const { page, host, tap, box, says, close } = await mine();
        await tap("Edit");
        await box("About").fill("Fresh words");
        // Read before the save, or while it is on its way, and answered after it.
        const gate = () => {
          let open;
          return [new Promise((resolve) => (open = resolve)), (value) => open(value)];
        };
        const [late, letGo] = gate();
        const [saving, finish] = gate();
        const old = JSON.stringify(await host.store.read());
        let reads = 0;
        await page.route("**/api/cami", async (route) => {
          if (route.request().method() === "POST") {
            if (during) await saving;
            return host.answer(route);
          }
          if (reads++) return host.answer(route);
          await late;
          return fails ? route.abort() : route.fulfill({ contentType: "application/json", body: old });
        });
        const revisit = async () => {
          const asked = page.waitForRequest((r) => r.url().endsWith("/api/cami") && r.method() === "GET");
          await page.locator(".back").tap();
          await page.getByRole("link", { name: "Your profile" }).tap();
          await asked;
        };
        if (!during) await revisit();
        await tap("Save");
        if (during) {
          await says("Saving…");
          await revisit();
        }
        finish();
        await says("Fresh words");
        await page.getByRole("button", { name: "Edit" }).waitFor();
        const answered = page.waitForEvent(fails ? "requestfailed" : "requestfinished");
        letGo();
        await answered;
        await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
        assert.match(await words(page), /Fresh words/);
        await tap("Edit");
        assert.equal(await box("About").inputValue(), "Fresh words");
        await box("About").fill("Fresher words");
        await tap("Save");
        await says("Saved.");
        assert.equal((await host.store.read()).profile.story.about, "Fresher words");
        await close();
      }
  });

  test("A newer copy from another device is never replaced without asking", async () => {
    const host = await mac();
    await host.store.save({ story: { about: "The first copy" } }, "new");
    const phone = await mine({ host });
    const tablet = await mine({ host });
    for (const [device, about] of [[phone, "From the phone"], [tablet, "From the tablet"]]) {
      await device.tap("Edit");
      await device.box("About").fill(about);
      await device.tap("Add a memory");
      await device.page.keyboard.insertText("Remembered " + about);
      await device.tap("Save");
    }
    await tablet.says("Saved on another device");
    await tablet.says("From the phone");
    assert.equal(await tablet.box("About").inputValue(), "From the tablet");
    assert.equal(await tablet.box("Memory 1").inputValue(), "Remembered From the tablet");
    assert.equal((await host.store.read()).profile.story.about, "From the phone");
    assert.equal(await tablet.page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    // Neither answer is the obvious one, so neither stands out.
    assert.equal(await tablet.page.locator(".choices .main").count(), 0);
    await tablet.tap("Use the saved one");
    await tablet.tap("Keep editing");
    await tablet.tap("Save mine instead");
    await tablet.says("Saved.");
    assert.equal((await host.store.read()).profile.story.about, "From the tablet");
    await phone.tap("Edit");
    await phone.box("About").fill("Another try");
    await phone.tap("Save");
    await phone.says("Saved on another device");
    await phone.tap("Use the saved one");
    await phone.tap("Discard edits");
    await phone.says("From the tablet");
    assert.equal((await host.store.read()).profile.story.about, "From the tablet");
    await phone.close();
    await tablet.close();
  });

  test("A save that fails or loses its answer keeps the edits and can be tried again", async () => {
    const { page, host, tap, box, says, close } = await mine();
    await tap("Edit");
    await box("About").fill("Kept  through it all");
    host.down = true;
    await tap("Save");
    await says("Save not confirmed.");
    host.down = false;
    host.grant = false;
    await tap("Save");
    await says("Not saved (403).");
    assert.equal(await box("About").inputValue(), "Kept  through it all");
    host.grant = true;
    host.lose = true;
    await tap("Save");
    await says("Save not confirmed.");
    host.lose = false;
    await tap("Save");
    await says("Saved.");
    await page.getByRole("button", { name: "Edit" }).waitFor();
    assert.equal((await host.store.read()).profile.story.about, "Kept through it all");
    await close();
  });

  test("A profile that can't be read says so and can't be edited", async () => {
    const host = await mac();
    host.grant = false;
    const { page, tap, says, close } = await mine({ host });
    await says("Access to your profile was refused (403).");
    assert.equal(await page.getByRole("button", { name: "Edit" }).count(), 0);
    host.down = true;
    await tap("Try again");
    await says("Can’t read your profile from the Mac.");
    host.down = false;
    host.grant = true;
    await tap("Try again");
    await page.getByRole("button", { name: "Edit" }).waitFor();
    await close();
  });

  test("Words over the limit are kept and named, and a ninth memory waits for room", async () => {
    const host = await mac();
    const memories = Array.from({ length: 8 }, (_, i) => "Memory number " + i);
    await host.store.save({ story: { memories } }, "new");
    const { page, tap, box, says, close } = await mine({ host });
    await tap("Edit");
    assert.equal(await page.getByRole("button", { name: "Add a memory" }).count(), 0);
    await box("About").fill("x".repeat(403));
    await tap("Save");
    await says("About is 3 over the limit. Nothing was saved.");
    assert.equal(host.saves, 0);
    assert.equal((await box("About").inputValue()).length, 403);
    await box("About").fill("x".repeat(400));
    await tap("Remove memory 8");
    await tap("Add a memory");
    await page.keyboard.insertText("The newest");
    await tap("Save");
    await says("Saved.");
    assert.deepEqual((await host.store.read()).profile.story.memories, ["The newest", ...memories.slice(0, 7)]);
    await close();
  });

  test("Cami's picture stays the usual one until she saves another", async () => {
    const { page, host, tap, says, close } = await mine();
    const large = "main > .avatar", choice = (name) => page.getByRole("radio", { name: camiPictures[name], exact: true });
    await shows(page, large, "usual");
    await tap("Edit");
    const group = page.getByRole("group", { name: "Picture", exact: true });
    assert.deepEqual(await group.locator("label").allInnerTexts(), Object.values(camiPictures));
    assert.equal(await choice("usual").isChecked(), true);
    await choice("bottle").check();
    await shows(page, large, "bottle");
    await shot(page, "picture");
    await page.locator(".back").tap();
    await shows(page, ".mine img", "usual");
    await page.getByRole("link", { name: "Your profile" }).tap();
    assert.equal(await choice("bottle").isChecked(), true, "an unsaved choice is kept like the words");
    await tap("Cancel");
    await tap("Discard edits");
    await shows(page, large, "usual");
    assert.equal(host.saves, 0);
    await tap("Edit");
    await choice("espresso").check();
    await tap("Save");
    await says("Saved.");
    await shows(page, large, "espresso");
    assert.deepEqual((await host.store.read()).profile, { picture: "espresso" });
    await tap("Edit");
    await choice("usual").check();
    await tap("Save");
    await says("Saved.");
    assert.deepEqual((await host.store.read()).profile, {});
    await close();
  });

  test("The picture Cami chose shows wherever the phone shows her, on both devices", async () => {
    const host = await mac();
    const { version } = await host.store.save({ picture: "plain" }, "new");
    const turns = [{ by: "Cami", text: "Made-up words" }, { by: "Wren", text: "A made-up reply" }];
    for (const [query, where] of [["?view=agents", ".mine img"], ["?view=room", ".mine img"], ["?view=live&agent=t2", ".by.Cami img"], ["?view=cami", "main > .avatar"]]) {
      const { page, close } = await open(query, { host, turns });
      await shows(page, where, "plain");
      // The next opening has it at once, with the Mac out of reach.
      host.down = true;
      await page.reload();
      await shows(page, where, "plain");
      host.down = false;
      await close();
    }
    const phone = await open("?view=agents", { host });
    await shows(phone.page, ".mine img", "plain");
    await host.store.save({ picture: "bottle" }, version);
    await phone.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await shows(phone.page, ".mine img", "bottle");
    await phone.close();
  });

  test("Once refused, the page stops asking for her picture until she opens her own page", async () => {
    const host = await mac();
    await host.store.save({ picture: "plain" }, "new");
    host.grant = false;
    const { page, close } = await open("?view=agents", { host });
    let asked = 0;
    page.on("request", (r) => r.url().endsWith("/api/cami") && asked++);
    await page.reload();
    await page.waitForFunction(() => cami.offline);
    for (const place of ["Green Room", "Agents"]) {
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await page.getByRole("link", { name: place, exact: true }).tap();
    }
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    assert.equal(asked, 1);
    host.grant = true;
    await page.getByRole("link", { name: "Your profile" }).tap();
    await shows(page, "main > .avatar", "plain");
    assert.equal(asked, 2);
    await page.locator(".back").tap();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForFunction(() => cami.asked === 3);
    await close();
  });

  test("A picture chosen on another device is asked about like the words", async () => {
    const host = await mac();
    const phone = await mine({ host });
    const tablet = await mine({ host });
    for (const [device, name] of [[phone, "plain"], [tablet, "bottle"]]) {
      await device.tap("Edit");
      await device.page.getByRole("radio", { name: camiPictures[name], exact: true }).check();
      await device.tap("Save");
    }
    await tablet.says("Saved on another device");
    await tablet.says("Picture: Just you");
    assert.equal((await host.store.read()).profile.picture, "plain");
    await tablet.tap("Save mine instead");
    await tablet.says("Saved.");
    assert.equal((await host.store.read()).profile.picture, "bottle");
    await phone.close();
    await tablet.close();
  });

  test("Edits kept from before there were pictures are still there, and keep her picture", async () => {
    const host = await mac();
    const { version } = await host.store.save({ picture: "espresso" }, "new");
    const { page, tap, box, says, close } = await mine({ host });
    await page.evaluate((version) => localStorage.setItem("choraleCami", JSON.stringify({
      version, fields: { pronouns: "", about: "Half a thought", keepsake: "", memories: [] },
    })), version);
    await page.reload();
    await says("Your unsaved edits are still here.");
    assert.equal(await box("About").inputValue(), "Half a thought");
    await shows(page, "main > .avatar", "espresso");
    await tap("Save");
    await says("Saved.");
    assert.deepEqual((await host.store.read()).profile, { picture: "espresso", story: { about: "Half a thought" } });
    await close();
  });

  test("Stories fit 320 pixels with the largest text, read, edited and in conflict", async () => {
    const full = {
      about: "Featherstonehaugh".repeat(20), keepsake: "x".repeat(120),
      memories: Array.from({ length: 8 }, (_, i) => i + "y".repeat(199)),
    };
    const small = { width: 320, height: 568 };
    const enlarge = async ({ page }) => {
      await page.locator(".aa").tap();
      for (let i = 0; i < 3; i++) await page.locator("#more").tap();
      await page.locator("#finished").tap();
    };
    const singer = await open("?view=profile&agent=t2", { ...small, story: full, terms: { gender: "Neutral", pronouns: "they/them" } });
    await singer.says("Keepsake");
    await enlarge(singer);
    await fits(singer.page);
    await shot(singer.page, "singer-320");
    await singer.close();
    const host = await mac();
    const { version } = await host.store.save({ pronouns: "she/her", story: full }, "new");
    const own = await mine({ ...small, host });
    await enlarge(own);
    await fits(own.page);
    await shot(own.page, "cami-320");
    await own.tap("Edit");
    await fits(own.page);
    await shot(own.page, "edit-320");
    await own.page.locator("fieldset").scrollIntoViewIfNeeded();
    await own.page.locator("fieldset label").last().scrollIntoViewIfNeeded();
    await shot(own.page, "picture-320");
    assert.ok(await own.page.locator("textarea").evaluateAll((all) => all.every((el) => el.scrollHeight <= el.clientHeight + 2)));
    await own.box("Keepsake").fill("Changed");
    await host.store.save({ story: { about: "Newer" } }, version);
    await own.tap("Save");
    await own.says("There’s a newer copy. Which one stays?");
    assert.equal(await own.page.locator("main").evaluate((el) => el.scrollTop), 0);
    await fits(own.page);
    await shot(own.page, "newer-320");
    await own.close();
  });
});
