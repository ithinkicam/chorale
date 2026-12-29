import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { defaultInks, portrait } from "../../shared/choir/portraits.js";
import { resting } from "./resting.js";
import "./build.js";

const at = (path) => new URL("../../" + path, import.meta.url);
const file = at("artifacts/just-words/index.html").href;
const browser = await chromium.launch({ channel: "chrome" });
const promises = {
  "One to one": ["Only this singer is on screen. Others are hidden, not shut out.", "Others are hidden."],
  "Just words": ["A quieter screen. This conversation is still saved.", "Still saved."],
};
const phrases = {
  message: "velvet heron 4417",
  draft: "copper lantern 8820",
  title: "amber thimble 3051",
  picture: "silver walnut 6673",
  question: "paper compass 2296",
  note: "marble otter 5184",
};

async function open({ query = "?view=live&agent=t2", width = 390, height = 700, context } = {}) {
  const own = !context;
  context ??= await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], asked = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => /^(file|data|blob):/.test(r.url()) || asked.push(r.url()));
  await page.goto(file + query);
  await page.locator(".words").waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (query.includes("live")) await page.locator("article").last().waitFor();
  const close = async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(asked, [], "nothing is fetched from anywhere");
    if (own) await context.close();
  };
  return { page, context, close, choose: (name) => page.getByRole("button", { name, exact: true }) };
}
const quieter = ["One to one", "Just words"];
const poll = (page) => page.evaluate(() => poll(current));
/** Keeps what a screen reader is told, however briefly the words are there. */
const listen = (page) => page.evaluate(() => {
  const spoken = "[role=status], [role=alert], [aria-live]:not([aria-live=off])";
  const last = new Map([...document.querySelectorAll(spoken)].map((el) => [el, el.textContent]));
  window.told = [];
  new MutationObserver(() => {
    for (const el of document.querySelectorAll(spoken)) {
      if (el.textContent && el.textContent !== last.get(el)) told.push(el.textContent);
      last.set(el, el.textContent);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const told = (page) => page.evaluate(() => window.told.splice(0));
const picture = { name: phrases.picture + ".svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>') };
const visit = async (page, view) => {
  await page.evaluate((view) => {
    history.pushState(null, "", view);
    render();
  }, view);
  if (view.includes("live")) await page.locator("article").last().waitFor();
  if (view.includes("room")) await page.locator(".notes article").last().waitFor();
  if (view.includes("agents")) await page.locator(".agent").last().waitFor();
};

/** Plants a different phrase in every place the test looks. */
async function plant(page) {
  await page.evaluate((p) => {
    invented.turns.push(
      { by: "Cami", text: p.message },
      { by: "Rowan", note: true, text: p.note },
      { by: "Wren", text: "A last reply." },
    );
    invented.agents[0].where = p.title;
    invented.agents[2].status = "blocked";
    invented.ask(p.question);
    return poll(current);
  }, phrases);
  await page.locator("textarea").fill(phrases.draft);
  await page.locator("#files").setInputFiles(picture);
  await page.locator("#tray img").waitFor();
}
/** What someone looking, or listening, can find on the page as it stands. */
const surface = async (page) => ({
  promise: (await page.locator(".words p").evaluateAll((all) => all.filter((e) => e.checkVisibility() && !e.matches(".others")).map((e) => e.textContent))).join(" "),
  text: await page.evaluate(() => document.body.innerText),
  spoken: await page.locator("body").ariaSnapshot(),
  typed: await page.evaluate(() => document.querySelector("textarea")?.value ?? ""),
  ...(await page.evaluate(() => {
    const shown = (selector) =>
      [...document.querySelectorAll(selector)].filter((e) => e.checkVisibility() && e.getClientRects().length);
    const seen = (selector) => shown(selector).length;
    return {
      faces: shown(".avatar").filter((e) => e.src !== madeUpFaces.wrenResting).length,
      resting: shown(".avatar").filter((e) => e.src === madeUpFaces.wrenResting).length,
      ownFace: seen("a.mine"),
      looks: seen(".expression"),
      cast: seen(".cast"),
      roomLinks: seen('a[href="?view=room"]'),
    };
  })),
});
const everyView = async (page) => {
  const found = {};
  for (const [name, view] of Object.entries({
    chat: "?view=live&agent=t2", list: "?view=agents", room: "?view=room", profile: "?view=profile&agent=t2",
  })) {
    await visit(page, view);
    found[name] = await surface(page);
  }
  await visit(page, "?view=live&agent=t2");
  return found;
};
/** The whole test, as a list of what went wrong. */
function wrong(views, mode = "Just words") {
  const out = [];
  for (const [view, s] of Object.entries(views)) {
    for (const kind of ["faces", "ownFace", "looks", "cast", "roomLinks"])
      if (s[kind]) out.push(view + " shows " + kind);
    const expected = mode === "One to one" && view === "chat" ? 1 : 0;
    const sentence = mode === "One to one" && view !== "chat" ? "Faces are hidden." : promises[mode][0];
    if (s.promise !== sentence) out.push(view + " says: " + s.promise);
    if (s.resting !== expected) out.push(view + " shows the singer " + s.resting + " times");
    for (const [kind, phrase] of Object.entries(phrases)) {
      const drawn = (s.text + s.spoken).includes(phrase);
      const allowed =
        (view === "chat" && ["message", "draft"].includes(kind)) ||
        // Where a singer is running has always been in the list and the profile.
        (kind === "title" && view !== "chat" && view !== "room");
      if (drawn && !allowed) out.push(view + " shows the " + kind);
      if (s.typed.includes(phrase) && kind !== "draft") out.push(view + " composer holds the " + kind);
    }
  }
  return out;
}

describe("Quieter screens", { concurrency: 4, timeout: 60000 }, () => {
  after(() => browser.close());

  for (const mode of quieter) test(mode + ": the made-up phrases stay where they belong, and the search can find them", async () => {
    const { page, close, choose } = await open();
    await plant(page);
    // Neither of these is drawn in the conversation, so show the search can find them.
    await page.locator("h1").evaluate((el, p) => (el.textContent = p.title + p.picture), phrases);
    const planted = wrong({ chat: await surface(page) });
    assert.ok(planted.includes("chat shows the title") && planted.includes("chat shows the picture"));
    const loud = wrong(await everyView(page));
    for (const expected of ["chat shows faces", "chat shows the note", "chat shows the question", "list shows roomLinks", "room shows cast", "room shows looks"])
      assert.ok(loud.includes(expected), "switched off, " + expected);
    await choose(mode).tap();
    const views = await everyView(page);
    assert.deepEqual(wrong(views, mode), []);
    assert.ok(views.chat.text.includes(phrases.message));
    assert.equal(views.chat.typed, phrases.draft);
    // Still saved, as the sentence says.
    assert.ok(JSON.stringify(await page.evaluate(() => invented.turns)).includes(phrases.message));
    await page.getByRole("button", { name: "Wren needs you. Open the request" }).tap();
    assert.ok((await surface(page)).text.includes(phrases.question));
    await close();
  });

  for (const mode of quieter) test(mode + ": turning off any one hiding rule makes the phrase test fail", async () => {
    const { page, close, choose } = await open();
    await plant(page);
    await choose(mode).tap();
    const css = await readFile(new URL("quiet.css", import.meta.url), "utf8");
    const rules = [...css.split("/* Leaves the screen */")[1].split("/* Preview only */")[0].matchAll(/^(.+) \{\n  display: none;\n\}/gm)].map((m) => m[1]);
    assert.equal(rules.length, 7);
    for (const rule of rules) {
      const flip = (off) =>
        page.evaluate(([rule, off]) => {
          const found = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.selectorText === rule);
          if (found.length !== 1) throw Error(rule + " found " + found.length);
          if (off) found[0].style.removeProperty("display");
          else found[0].style.display = "none";
        }, [rule, off]);
      await flip(true);
      assert.notDeepEqual(wrong(await everyView(page), mode), [], "unnoticed without " + rule);
      await flip(false);
      assert.deepEqual(wrong(await everyView(page), mode), [], "restored " + rule);
    }
    await close();
  });

  for (const how of ["touch", "keyboard"])
    test("Switching mid-sentence by " + how + " keeps the draft, cursor, photo, recipient and place, every way", async () => {
      const { page, close, choose } = await open({ height: 420 });
      await plant(page);
      const box = page.locator("textarea");
      const main = page.locator("main");
      await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await main.evaluate((el) => (el.scrollTop = 420));
      await page.waitForTimeout(100);
      await box.evaluate((el) => (el.focus(), el.setSelectionRange(7, 10)));
      const state = () =>
        page.evaluate(() => {
          const box = document.querySelector("textarea"), main = document.querySelector("main");
          const top = main.getBoundingClientRect().top;
          const row = [...main.children].findIndex((a) => a.getBoundingClientRect().bottom > top);
          return {
            words: box.value, from: box.selectionStart, to: box.selectionEnd,
            photo: document.querySelector("#tray img")?.src, name: document.querySelector("h1").textContent,
            to_: current.address, row, y: Math.round(main.children[row].getBoundingClientRect().top - top),
            follow: current.follow,
          };
        });
      const before = await state();
      assert.equal(before.follow, false);
      assert.ok(before.row > 0);
      const press = async (name) => {
        if (how === "touch") return choose(name).tap();
        await choose(name).focus();
        await page.keyboard.press("Space");
      };
      for (const name of ["One to one", "Just words", "One to one", "Everyone", "Just words", "Everyone"]) {
        await press(name);
        assert.deepEqual(await page.locator(".words button[aria-pressed=true]").allInnerTexts(), [name]);
        await poll(page);
        const now = await state();
        assert.ok(Math.abs(now.y - before.y) <= 2, now.y + " was " + before.y);
        assert.deepEqual({ ...now, y: 0 }, { ...before, y: 0 });
        assert.equal(await page.evaluate(() => document.activeElement.tagName), how === "touch" ? "TEXTAREA" : "BUTTON");
      }
      if (how === "touch") {
        await page.keyboard.type("bright");
        assert.equal(await box.inputValue(), phrases.draft.slice(0, 7) + "bright" + phrases.draft.slice(10));
      }
      await close();
    });

  test("Someone at the end of the conversation stays there", async () => {
    const { page, close, choose } = await open();
    const gap = () => page.locator("main").evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    for (const name of [...quieter, "Everyone"]) {
      await choose(name).tap();
      assert.ok((await gap()) < 2);
    }
    await close();
  });

  test("A message being composed by dictation or an input method is not disturbed", async () => {
    const { page, context, close, choose } = await open();
    await page.locator("textarea").focus();
    const input = await context.newCDPSession(page);
    await input.send("Input.imeSetComposition", { text: "half a sen", selectionStart: 10, selectionEnd: 10 });
    await choose("One to one").dispatchEvent("click");
    await choose("Just words").dispatchEvent("click");
    await input.send("Input.insertText", { text: "half a sentence" });
    assert.equal(await page.locator("textarea").inputValue(), "half a sentence");
    await close();
  });

  for (const mode of quieter) test(mode + ": a request arriving while quiet names the singer, waits to be opened, and can be answered", async () => {
    const { page, close, choose } = await open();
    await choose(mode).tap();
    await page.locator("textarea").focus();
    await listen(page);
    await page.evaluate((q) => (invented.ask(q), poll(current)), phrases.question);
    const gate = page.locator("#asks button");
    assert.equal(await gate.innerText(), "Wren needs you. Open the request");
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "TEXTAREA");
    // Long enough to hear a second one.
    await page.waitForTimeout(1200);
    assert.deepEqual(await told(page), ["Wren has a request open."]);
    await gate.tap();
    assert.equal(await gate.getAttribute("aria-expanded"), "true");
    // A double tap must not answer.
    const yes = page.locator(".request button").first();
    // Closing and reopening starts the wait again.
    await page.waitForTimeout(700);
    await gate.dispatchEvent("click");
    await gate.dispatchEvent("click");
    await page.waitForTimeout(500);
    const spot = await yes.boundingBox();
    await page.touchscreen.tap(spot.x + 20, spot.y + 20);
    assert.equal(await page.evaluate(() => !!invented.agents[0].request), true);
    await page.waitForTimeout(1100);
    assert.deepEqual(await told(page), [], "opening and closing it is not news");
    // A different request closes again.
    await page.evaluate(() => (invented.ask("Another question"), poll(current)));
    assert.equal(await yes.isVisible(), false);
    await gate.tap();
    await page.waitForTimeout(1100);
    assert.deepEqual(await told(page), ["Wren has a request open."], "a new request is told once");
    await yes.tap();
    await page.getByText("Answered “Yes”").waitFor();
    assert.equal(await gate.count(), 0);
    await close();
  });

  for (const mode of quieter) test(mode + ": usage stops, errors, sending and the count of others stay on screen", async () => {
    const { page, close, choose } = await open();
    await choose(mode).tap();
    const others = page.locator(".others");
    assert.equal(await others.isVisible(), false);
    assert.equal(await page.locator(".me").innerText(), mode === "Just words" ? "Wren\nIdle\nClaude Code" : "Wren\nIdle");
    await page.evaluate(() => (invented.ask("Mine"), quietScreen.look()));
    assert.equal(await others.isVisible(), false, "the singer on screen isn't another singer");
    await page.evaluate(() => (Object.assign(invented.agents[0], { status: "idle", request: undefined }), poll(current)));
    await page.evaluate(() => (invented.others(), quietScreen.look()));
    assert.equal(await others.innerText(), "1 other singer needs you.");
    await page.evaluate(() => ((invented.agents[2].status = "blocked"), quietScreen.look()));
    assert.equal(await others.innerText(), "2 other singers need you.");
    await page.evaluate(() => (invented.usage(), poll(current)));
    assert.match(await page.locator(".me").innerText(), /Out of usage/);
    await page.evaluate(() => (invented.usage(), poll(current)));
    await page.locator("textarea").fill("Hello");
    await page.getByRole("button", { name: "Send to live Wren" }).tap();
    await page.getByText("Sent.", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => invented.sent), ["Hello"]);
    await page.evaluate(() => ((invented.down = true), Promise.all([poll(current), quietScreen.look()])));
    assert.match(await page.locator("#notice").innerText(), /Can’t reach Wren/);
    assert.match(await others.innerText(), /Can’t check/);
    await close();
  });

  for (const mode of quieter) test(mode + ": the choice, and the draft, are still there after a reload", async () => {
    const { page, close, choose } = await open();
    await choose(mode).tap();
    await page.locator("textarea").fill(phrases.draft);
    await page.reload();
    await page.locator("article").last().waitFor();
    assert.equal(await choose(mode).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("textarea").inputValue(), phrases.draft);
    assert.deepEqual(wrong({ chat: { ...(await surface(page)), typed: "" } }, mode), []);
    await close();
  });

  test("A resting face changes only the cheeks and the mouth, whoever it is", () => {
    for (const hood of ["codex", "claude", "antigravity", "opencode"])
      for (const style of [0, 1, 2, 3])
        for (const extra of [{}, { glasses: true }, { beard: true }, { moustache: true }]) {
          const person = { hood, style, skin: 4, hair: 1, ...extra };
          const usual = portrait(person), rest = resting(person);
          const changed = [];
          rest.forEach((row, y) => row.forEach((color, x) => color !== usual[y][x] && changed.push([x, y, usual[y][x], color])));
          assert.ok(changed.length >= 10, JSON.stringify(person));
          assert.ok(!rest.flat().includes(defaultInks.blush));
          for (const [x, y, from, to] of changed) {
            assert.ok(y >= 24 && y <= 27 && [defaultInks.blush, defaultInks.ink].includes(from));
            const underHair = style === 2 && (x === 12 || x === 34);
            assert.equal(to, underHair ? defaultInks.hair[1] : defaultInks.skin[4], `${x},${y}`);
          }
        }
  });

  test("One to one keeps the open singer once, at rest, and beside each message only when asked", async () => {
    const { page, close, choose } = await open();
    await choose("One to one").tap();
    const at = () => page.evaluate(() =>
      [...document.querySelectorAll(".avatar")].filter((e) => e.getClientRects().length).map((e) => [
        e.closest("header") ? "header" : e.closest(".by").querySelector("strong, span")?.textContent, e.src === madeUpFaces.wrenResting]));
    assert.deepEqual(await at(), [["header", true]]);
    assert.notEqual(...(await page.evaluate(() => [madeUpFaces.wren, madeUpFaces.wrenResting])));
    await page.evaluate(() => quietScreen.beside(true));
    const all = await at();
    assert.ok(all.length > 5 && all.every(([, resting]) => resting), JSON.stringify(all));
    // A reply that arrives now is quiet from the first time it is drawn.
    await page.evaluate(() => (invented.turns.push({ by: "Cami", text: "And?" }, { by: "Wren", text: "One more." }), poll(current)));
    assert.equal((await at()).length, all.length + 1);
    await page.evaluate(() => quietScreen.beside(false));
    assert.deepEqual(await at(), [["header", true]]);
    await choose("Everyone").tap();
    assert.equal((await surface(page)).resting, 0, "everyone has their usual face back");
    // Whoever's conversation is open is the one who stays.
    await choose("One to one").tap();
    await visit(page, "?view=live&agent=t3");
    assert.equal(await page.locator("header .avatar").evaluate((e) => e.src === madeUpFaces.rowanResting), true);
    await close();
  });

  for (const [width, height, bigger, keyboard] of [[320, 568, 0, false], [320, 568, 3, false], [320, 568, 0, true], [320, 568, 3, true], [390, 844, 0, false], [844, 390, 3, false]])
    test(`It fits ${width} by ${height}, ${bigger ? "largest" : "usual"} text${keyboard ? ", keyboard open" : ""}`, async () => {
      const { page, close, choose } = await open({ width, height: keyboard ? 300 : height });
      await page.evaluate(([n, keyboard]) => {
        setSize(size + n);
        if (keyboard) {
          document.querySelector("textarea").focus();
          app.classList.add("keyboard");
          onLayout();
        }
      }, [bigger, keyboard]);
      const name = [width, height, bigger ? "large" : "usual", keyboard ? "keys" : "open"].join("-");
      await page.evaluate(() => invented.others());
      for (const mode of ["Everyone", ...quieter]) {
        const on = mode !== "Everyone";
        await choose(mode).evaluate((e) => e.click());
        await page.evaluate(() => quietScreen.look());
        const found = await page.evaluate(() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          return {
            wide: [document.documentElement, ...document.querySelectorAll("main,footer,header,article,.words")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
            small: [...document.querySelectorAll("button, a")].filter((e) => e.getClientRects().length && !e.closest("article p")).filter((e) => e.getBoundingClientRect().height < 44 || e.getBoundingClientRect().width < 44).map((e) => e.className || e.textContent),
            broken: [...document.querySelectorAll(".words button")].filter((e) => {
              const words = document.createRange();
              return e.textContent.split(" ").some((word) => {
                const from = e.textContent.indexOf(word);
                words.setStart(e.firstChild, from);
                words.setEnd(e.firstChild, from + word.length);
                return words.getClientRects().length > 1;
              });
            }).map((e) => e.textContent),
            face: document.querySelector("header .avatar").getBoundingClientRect().width,
            send: box("#send").bottom <= innerHeight + 1,
            thread: box("main").height,
            cut: [...document.querySelectorAll(".words, .words button, header.chat")].filter((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
            promise: [...document.querySelectorAll(".words p")].filter((e) => e.getBoundingClientRect().height > 5).map((e) => e.textContent),
          };
        });
        await page.screenshot({ path: "artifacts/just-words/" + name + "-" + mode.toLowerCase().replaceAll(" ", "-") + ".png" });
        assert.deepEqual([found.wide, found.small, found.send], [[], [], true]);
        assert.deepEqual([found.cut, found.broken], [[], []]);
        if (mode === "One to one") assert.equal(found.face, 48, "one pixel for each of the drawing's own");
        assert.deepEqual(found.promise, !on ? [] : keyboard ? [promises[mode][1]] : [promises[mode][0], "1 other singer needs you."]);
        assert.ok(found.thread >= 60, "the thread is " + found.thread + " pixels tall, " + mode);
      }
      await close();
    });

  for (const mode of quieter) for (const [height, bigger] of [[568, 0], [568, 3], [390, 3]])
    test(`${mode}: an open request can be read and answered at 320 by ${height}, ${bigger ? "largest" : "usual"} text`, async () => {
      const { page, close, choose } = await open({ width: 320, height });
      await choose(mode).tap();
      await page.evaluate((n) => (setSize(size + n), invented.others(), invented.ask(), Promise.all([poll(current), quietScreen.look()])), bigger);
      await page.locator("#asks button").tap();
      await page.waitForTimeout(1100);
      await page.screenshot({ path: `artifacts/just-words/request-${height}-${bigger}-${mode.toLowerCase().replaceAll(" ", "-")}.png` });
      const inside = (selector) => page.locator(selector).evaluate((e) => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight + 1;
      });
      assert.ok(await inside("#send"), "the message box went off the screen");
      assert.ok(await inside("#asks button"));
      assert.ok(await page.locator("#request").evaluate((e) => e.clientHeight) >= 70, "too little of the request shows");
      const no = page.getByRole("button", { name: "No", exact: true });
      await no.scrollIntoViewIfNeeded();
      assert.ok(await no.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e;
      }), "the last answer can't be reached");
      await no.tap();
      await page.getByText("Answered “No”").waitFor();
      await close();
    });

  test("The preview is the live page with only its own files added and no way to more previews", async () => {
    const [live, page, ...added] = await Promise.all(
      ["../../artifacts/phone/index.html", "../../artifacts/just-words/index.html", "quiet.css", "invented.js", "quiet.js"].map((f) =>
        readFile(new URL(f, import.meta.url), "utf8"),
      ),
    );
    assert.doesNotMatch(live, /quietScreen|Just words|One to one/);
    let left = page;
    for (const text of added) {
      assert.equal(left.split(text).length, 2);
      left = left.replace(text, () => "");
    }
    const plain = (html) =>
      html
        .replace(/<script>const madeUpFaces=[^\n]*\n\s*<\/script>\n/, "")
        .replace(/<link [^>]*>\n?/g, "")
        .replace(/<title>[^<]*/, "<title>")
        .replace(/\s+<\/style>/, "</style>");
    assert.equal(plain(left) === plain(live), true);
  });
});
