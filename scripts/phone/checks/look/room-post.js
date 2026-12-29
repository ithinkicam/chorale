import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const near = (path) => new URL("../../../../" + path, import.meta.url);
const html = await readFile(near("artifacts/phone/index.html"), "utf8");
const shots = fileURLToPath(near("artifacts/room-shots/"));
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });

const baseAt = Date.UTC(2030, 0, 2, 12);
const makeId = (n) => `${baseAt + n}-${String(n).padStart(12, "0")}`;
const sampleNotes = () => [
  {
    id: makeId(1),
    at: baseAt + 1,
    text: "First pass on the shelf is ready for a look.",
    to: "Cami",
    project: "chorale",
    links: [],
    author: { name: "Rowan", app: "Codex", verified: true, face: null, key: "rowan" },
  },
  {
    id: makeId(2),
    at: baseAt + 2,
    text: "Leave a note here whenever you want.",
    to: null,
    project: "chorale",
    links: [],
    author: { name: "Gable", app: "Claude Code", verified: true, face: null, key: "gable" },
  },
];

async function openRoom({ width = 320, height = 700, size = 30 } = {}) {
  const world = { notes: sampleNotes(), posts: [], reacts: [], reactStatus: 0, onReact: null, onGet: null, failNext: 0, failGet: false, postDelay: 0, seq: 10, onPost: null };
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((s) => localStorage.setItem("choraleSize", s), size);
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.hostname !== "chorale.test") return route.abort();
    if (!url.pathname.includes("/api/"))
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    const path = url.pathname.split("/api/")[1];
    if (path === "agents")
      return route.fulfill({
        json: { agents: [{ address: "t1", name: "June", face: null, status: "working", where: "~", pinned: true }] },
      });
    if (path === "room" && req.method() === "GET") {
      if (world.failGet) return route.fulfill({ status: 503 });
      const notes = structuredClone(world.notes);
      if (world.onGet) await world.onGet();
      return route.fulfill({ json: { notes, more: false } });
    }
    if (path === "room/react" && req.method() === "POST") {
      const body = JSON.parse(req.postData());
      world.reacts.push(body);
      if (world.onReact) await world.onReact(body);
      if (world.reactStatus) return route.fulfill({ status: world.reactStatus });
      const defs = {
        read: { says: "read this", label: "Read it" },
        thanks: { says: "said thank you", label: "Thank you" },
        smile: { says: "smiled at this", label: "Made me smile" },
      };
      const target = world.notes.find((n) => n.id === body.id);
      if (!target) return route.fulfill({ status: 404 });
      const others = (target.reactions ?? []).filter((r) => r.author.key !== "cami");
      const next = body.mark
        ? [
            ...others,
            {
              mark: body.mark,
              ...defs[body.mark],
              at: baseAt + 99,
              author: { name: "Cami", app: null, verified: true, cami: true, key: "cami" },
            },
          ]
        : others;
      if (next.length) target.reactions = next;
      else delete target.reactions;
      return route.fulfill({ json: { id: body.id, reactions: next } });
    }
    if (path === "room" && req.method() === "POST") {
      const body = JSON.parse(req.postData());
      world.posts.push(body);
      if (world.onPost) await world.onPost(body);
      if (world.postDelay > 0) await new Promise((r) => setTimeout(r, world.postDelay));
      if (world.failNext > 0) {
        world.failNext--;
        return route.fulfill({ status: 503 });
      }
      const existing = world.notes.find((n) => n.clientId === body.clientId);
      if (existing) {
        const { clientId: _, ...clean } = existing;
        return route.fulfill({ json: { note: clean } });
      }
      const reply = body.re && world.notes.find((n) => n.id === body.re);
      const id = makeId(world.seq++);
      const created = {
        id,
        at: baseAt + world.seq,
        text: body.text,
        to: null,
        project: null,
        links: [],
        ...(reply && { answering: { id: reply.id, name: reply.author.name } }),
        author: { name: "Cami", app: null, verified: true, face: null, key: "cami", cami: true },
        clientId: body.clientId,
      };
      world.notes.push(created);
      const { clientId: _, ...clean } = created;
      return route.fulfill({ json: { note: clean } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto("https://chorale.test/chorale/?view=room");
  await page.locator(".room article").last().waitFor();
  const fits = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const close = async () => {
    assert.deepEqual(errors, []);
    await context.close();
  };
  return { page, world, fits, close };
}

describe("Posting in the Green Room", { timeout: 60000 }, () => {
  after(() => browser.close());

  test("Cami posts, answers a note, and fits at 320px with the largest text", async () => {
    const { page, world, fits, close } = await openRoom({ width: 320, size: 30 });
    assert.equal(await fits(), true, "fits before answering");
    await page.getByRole("button", { name: "Answer Rowan" }).tap();
    await page.locator("#roomReply").getByText("Answering Rowan").waitFor();
    await page.locator("#roomDraft").fill("Thanks, looking now.");
    assert.equal(await fits(), true, "fits while answering at 30px");
    await page.screenshot({ path: shots + "room-post-320-compose.png" });
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator(".room .by.Cami").waitFor();
    const byline = await page.locator(".room .by.Cami").innerText();
    assert.match(byline, /Cami, answering Rowan/);
    assert.doesNotMatch(byline, /not verified/);
    assert.equal(await page.locator("#roomDraft").inputValue(), "");
    assert.equal(await page.locator("#roomReply").isHidden(), true);
    assert.equal(world.posts.length, 1);
    assert.equal(world.posts[0].re, makeId(1));
    assert.equal(await fits(), true, "fits after posting at 30px");
    await page.screenshot({ path: shots + "room-post-320-sent.png" });
    await close();
  });

  test("A failed post keeps her words and reply target, and retries with the same client ID", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    world.failNext = 1;
    await page.getByRole("button", { name: "Answer Gable" }).tap();
    await page.locator("#roomDraft").fill("Hold that thought.");
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator("#notice").getByText(/Your words are kept/).waitFor();
    assert.equal(await page.locator("#roomDraft").inputValue(), "Hold that thought.");
    assert.equal(await page.locator("#roomReply").isVisible(), true);
    // Survives navigating away and coming back.
    await page.locator('footer a[href*="view=agents"]').tap();
    await page.locator("a.agent").first().waitFor();
    await page.locator('footer a[href*="view=room"]').tap();
    await page.locator("#roomDraft").waitFor();
    assert.equal(await page.locator("#roomDraft").inputValue(), "Hold that thought.");
    assert.equal(await page.locator("#roomReply").isVisible(), true);
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator(".room .by.Cami").waitFor();
    assert.equal(world.posts.length, 2);
    assert.equal(world.posts[0].clientId, world.posts[1].clientId);
    assert.equal(world.posts[0].re, world.posts[1].re);
    await page.screenshot({ path: shots + "room-post-retry-ok.png" });
    await close();
  });

  test("Cami picks, replaces, and takes back a reaction at 320px with the largest text", async () => {
    const { page, world, fits, close } = await openRoom({ width: 320, size: 30 });
    world.notes[0].reactions = [
      {
        mark: "finished",
        says: "finished this",
        label: "Finished this",
        at: baseAt + 5,
        author: { name: "Gable", app: "Claude Code", verified: true, key: "gable" },
      },
    ];
    await page.reload();
    await page.locator(".room article").last().waitFor();
    await page.getByText("Gable finished this").waitFor();
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    const pick = page.locator('.room article[data-id="' + makeId(1) + '"] .react-pick');
    await pick.waitFor({ state: "visible" });
    const box = await pick.getByRole("button", { name: "Read it" }).boundingBox();
    assert.ok(box && box.height >= 48, "large reaction target >= 48px");
    assert.equal(await fits(), true, "picker fits at 320px and 30px");
    await page.screenshot({ path: shots + "room-react-320-pick.png" });
    await pick.getByRole("button", { name: "Read it" }).tap();
    await page.getByText("Cami read this").waitFor();
    // Replace with Thank you
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    assert.equal(await pick.getByRole("button", { name: "Read it" }).getAttribute("aria-pressed"), "true");
    await pick.getByRole("button", { name: "Thank you" }).tap();
    await page.getByText("Cami said thank you").waitFor();
    assert.equal(await page.getByText("Cami read this").count(), 0);
    await page.screenshot({ path: shots + "room-react-320-set.png" });
    // Take back
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    await pick.getByRole("button", { name: "Thank you" }).tap();
    await page.getByText("Cami said thank you").waitFor({ state: "detached" });
    assert.deepEqual(world.reacts.map((r) => r.mark), ["read", "thanks", null]);
    assert.equal(await fits(), true, "fits after reactions at 320px and 30px");
    await close();
  });

  test("After a reaction, focus returns to that note's React button and the notice says what was saved", async () => {
    const { page, world, close } = await openRoom({ width: 320, size: 30 });
    const react = page.getByRole("button", { name: "React to Rowan’s note" });
    const pick = page.getByRole("group", { name: "Pick a reaction" });
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    const said = (words) => page.locator("#notice").getByText(words, { exact: true }).waitFor();
    assert.equal(await page.locator("#notice").getAttribute("role"), "status");
    for (const [name, words] of [
      ["Thank you", "Reaction saved: Thank you."],
      ["Read it", "Reaction saved: Read it."],
      ["Read it", "Reaction removed: Read it."],
    ]) {
      await react.press("Enter");
      await pick.getByRole("button", { name }).press("Enter");
      await said(words);
      assert.equal(await focused(), "React to Rowan’s note", words);
      const [button, main] = [await react.boundingBox(), await page.locator("main").boundingBox()];
      assert.ok(button.y >= main.y && button.y + button.height <= main.y + main.height, "the button is on screen");
    }
    // A failure keeps the picker and her place in it.
    for (const [status, words] of [
      [503, "Couldn’t confirm your reaction was saved. If it was, it will show under the note."],
      [404, "That note is gone, so your reaction wasn’t saved."],
    ]) {
      world.reactStatus = status;
      if (await pick.isHidden().catch(() => true)) await react.press("Enter");
      await pick.getByRole("button", { name: "Thank you" }).press("Enter");
      await said(words);
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.mark), "thanks");
    }
    await close();
  });

  test("A reaction that finishes late leaves her writing alone, and a second tap waits", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    let release;
    const held = new Promise((resolve) => (release = resolve));
    world.onReact = () => held;
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    const pick = page.getByRole("group", { name: "Pick a reaction" });
    await pick.getByRole("button", { name: "Thank you" }).tap();
    await page.locator("#notice").getByText("Saving your reaction…").waitFor();
    await pick.getByRole("button", { name: "Made me smile" }).tap();
    await page.locator("#roomDraft").focus();
    release();
    await page.getByText("Cami said thank you").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), "roomDraft");
    assert.deepEqual(world.reacts.map((r) => r.mark), ["thanks"]);
    await close();
  });

  test("Tapping React while writing opens the picker with room to use it, and keeps the draft", async () => {
    const { page, close } = await openRoom({ width: 320, height: 568, size: 30 });
    await page.locator("#roomDraft").tap();
    await page.locator("#roomDraft").fill("Half a thought");
    const react = page.getByRole("button", { name: "React to Gable’s note" });
    await react.tap();
    const pick = page.getByRole("group", { name: "Pick a reaction" });
    await pick.waitFor();
    assert.equal(await page.locator("footer nav").isVisible(), true);
    assert.equal(await page.locator("#roomDraft").inputValue(), "Half a thought");
    await page.screenshot({ path: shots + "room-react-320-writing.png" });
    const first = pick.getByRole("button", { name: "Read it" });
    const clear = () => first.evaluate((el) => {
      const a = el.getBoundingClientRect(), b = document.querySelector("main").getBoundingClientRect();
      const over = document.elementFromPoint(a.right - 20, a.top + a.height / 2);
      return a.top >= b.top && a.bottom <= b.bottom && el.contains(over);
    });
    assert.equal(await clear(), true, "the first choice is on screen with nothing over it");
    // The room looks for new notes every four seconds.
    await page.waitForResponse((res) => res.url().includes("/api/room"), { timeout: 6000 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await clear(), true, "and stays there");
    assert.equal(await page.locator("#latest").isVisible(), false, "Latest doesn't cover a choice");
    await close();
  });

  test("A reaction the page can't show is left out without closing the room", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    const by = (name) => ({ name, app: "Codex", verified: true, key: name });
    world.notes[0].reactions = [
      { mark: "newer", says: "did something newer", label: "Newer", at: baseAt, author: by("Wren") },
      { mark: "picked", says: "picked this up", label: "Picked this up", at: baseAt, author: by("Gable") },
      null,
    ];
    world.notes[1].reactions = "damaged";
    await page.reload();
    await page.getByText("Gable picked this up").waitFor();
    assert.equal(await page.locator(".room article").count(), 2);
    assert.equal(await page.getByText("newer").count(), 0);
    await close();
  });

  test("A saved reaction isn't undone by a look at the room that began before it", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    const caught = {};
    caught.look = new Promise((resolve) => (caught.tell = resolve));
    caught.held = new Promise((resolve) => (caught.release = resolve));
    world.onGet = async () => {
      world.onGet = null;
      caught.tell();
      await caught.held;
    };
    await caught.look;
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    await page.getByRole("button", { name: "Thank you" }).tap();
    await page.getByText("Cami said thank you").waitFor();
    const answered = page.waitForResponse((res) => res.request().method() === "GET" && res.url().endsWith("/room"));
    caught.release();
    await answered;
    await page.waitForTimeout(300);
    assert.equal(await page.getByText("Cami said thank you").count(), 1);
    // The next look is newer, so it counts.
    delete world.notes[0].reactions;
    await page.getByText("Cami said thank you").waitFor({ state: "detached", timeout: 6000 });
    await close();
  });

  test("Another reaction the page can't show doesn't make hers look unsaved", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    world.notes[0].reactions = [
      { mark: "newer", says: "did something newer", label: "Newer", at: baseAt, author: { name: "Wren", app: "Codex", verified: true, key: "wren" } },
    ];
    await page.getByRole("button", { name: "React to Rowan’s note" }).tap();
    await page.getByRole("button", { name: "Thank you" }).tap();
    await page.locator("#notice").getByText("Reaction saved: Thank you.").waitFor();
    await page.getByText("Cami said thank you").waitFor();
    await close();
  });

  test("Words typed and reply chosen while sending are never erased", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let startedResolve;
    const started = new Promise((resolve) => (startedResolve = resolve));
    world.onPost = async () => {
      startedResolve();
      await held;
    };
    await page.getByRole("button", { name: "Answer Rowan" }).tap();
    await page.locator("#roomDraft").fill("First note.");
    await page.getByRole("button", { name: "Post note" }).tap();
    await started;
    await page.locator("#roomDraft").fill("Second thought.");
    await page.getByRole("button", { name: "Answer Gable" }).tap();
    release();
    await page.locator(".room .by.Cami").waitFor();
    assert.equal(await page.locator("#roomDraft").inputValue(), "Second thought.");
    assert.match(await page.locator("#roomReplyText").innerText(), /Answering Gable/);
    await close();
  });

  test("Leaving the room during a send updates the new box cleanly without reposting", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let startedResolve;
    const started = new Promise((resolve) => (startedResolve = resolve));
    world.onPost = async () => {
      startedResolve();
      await held;
    };
    await page.locator("#roomDraft").fill("Sent while leaving.");
    await page.getByRole("button", { name: "Post note" }).tap();
    await started;
    await page.locator('footer a[href*="view=agents"]').tap();
    await page.locator("a.agent").first().waitFor();
    await page.locator('footer a[href*="view=room"]').tap();
    await page.locator("#roomDraft").waitFor();
    world.onPost = null;
    release();
    await page.locator(".room .by.Cami").waitFor();
    assert.equal(await page.locator("#roomDraft").inputValue(), "");
    assert.equal(world.posts.length, 1);
    await page.locator("#roomDraft").fill("Next note.");
    assert.equal(await page.locator("#roomPost").isDisabled(), false);
    await close();
  });

  test("After a lost answer, changing words checks for the first post before sending the second", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    let drop = true;
    world.onPost = async (body) => {
      if (!drop) return;
      drop = false;
      const id = makeId(world.seq++);
      world.notes.push({
        id,
        at: baseAt + world.seq,
        text: body.text,
        to: null,
        project: null,
        links: [],
        author: { name: "Cami", app: null, verified: true, face: null, key: "cami", cami: true },
      });
    };
    world.failNext = 1;
    await page.locator("#roomDraft").fill("Typo note");
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator("#notice").getByText(/Your words are kept/).waitFor();
    await page.locator("#roomDraft").fill("Fixed note");
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator("#notice").getByText(/earlier note/i).waitFor();
    assert.equal(world.posts.length, 1, "waits before sending second version");
    assert.equal(await page.getByText("Typo note").count(), 1);
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.getByText("Fixed note").waitFor();
    assert.equal(world.posts.length, 2);
    await close();
  });

  test("Words changed and changed back after a lost answer keep their ID, and a line break still finds the first post", async () => {
    const { page, world, close } = await openRoom({ width: 390, size: 20 });
    const draft = page.locator("#roomDraft"), post = page.getByRole("button", { name: "Post note" });
    world.failNext = 1;
    await draft.fill("Hello");
    await post.tap();
    await page.locator("#notice").getByText(/Your words are kept/).waitFor();
    await draft.fill("Hello!");
    await draft.fill("Hello");
    await post.tap();
    await page.locator("#notice").getByText("Posted.").waitFor();
    assert.equal(world.posts.length, 2);
    assert.equal(world.posts[0].clientId, world.posts[1].clientId);
    let first = true;
    world.onPost = (body) => {
      if (!first) return;
      first = false;
      world.notes.push({
        id: makeId(world.seq++), at: Date.now(), text: body.text.replace(/\s+/g, " "), to: null, project: null, links: [],
        author: { name: "Cami", app: null, verified: true, face: null, key: "cami", cami: true },
      });
    };
    world.failNext = 1;
    await draft.fill("One line\nand another");
    await post.tap();
    await page.locator("#notice").getByText(/Your words are kept/).waitFor();
    await draft.fill("One line and a changed one");
    await post.tap();
    await page.locator("#notice").getByText(/earlier note/i).waitFor();
    assert.equal(world.posts.length, 3);
    await close();
  });

  test("The count is spoken only at a few points", async () => {
    const { page, close } = await openRoom({ width: 390, size: 20 });
    const said = async (n) => {
      await page.locator("#roomDraft").fill("a".repeat(n));
      return page.locator("#roomLeft").textContent();
    };
    assert.deepEqual(
      [await said(189), await said(195), await said(200), await said(225), await said(226), await said(240), await said(241), await said(250), await said(10)],
      ["", "50 or fewer characters left", "50 or fewer characters left", "20 or fewer characters left", "20 or fewer characters left", "No characters left", "Too long to post", "Too long to post", ""],
    );
    assert.equal(await page.locator("#roomCount").getAttribute("aria-live"), null);
    await close();
  });

  test("Offline failure keeps the send message visible and shows remaining characters near the limit", async () => {
    const { page, world, close } = await openRoom({ width: 320, size: 30 });
    world.failGet = true;
    world.failNext = 1;
    await page.locator("#notice").getByText(/Can’t reach the Green Room/).waitFor({ timeout: 6000 });
    await page.locator("#roomDraft").fill("a".repeat(220));
    await page.locator("#roomCount").getByText(/20/).waitFor();
    await page.getByRole("button", { name: "Post note" }).tap();
    await page.locator("#notice").getByText(/Your words are kept/).waitFor();
    assert.match(await page.locator("#notice").innerText(), /Can’t reach the Green Room/);
    await close();
  });

  test("At 320 by 330 with 30px text and the box focused, chrome hides and the answered note stays visible", async () => {
    const { page, close } = await openRoom({ width: 320, height: 330, size: 30 });
    await page.getByRole("button", { name: "Answer Rowan" }).tap();
    await page.locator("#roomDraft").waitFor();
    await page.locator("#roomDraft").fill("Line one\nLine two\nLine three\nLine four\nLine five");
    const metrics = await page.evaluate(() => {
      const header = document.querySelector("#app > header");
      const cast = document.querySelector(".cast");
      const nav = document.querySelector("footer nav");
      const draft = document.querySelector("#roomDraft").getBoundingClientRect();
      const note = document.querySelector('.room article[data-id="' + "1893585600001-000000000001" + '"]').getBoundingClientRect();
      const main = document.querySelector("main").getBoundingClientRect();
      return {
        headerHidden: getComputedStyle(header).display === "none",
        castHidden: getComputedStyle(cast).display === "none",
        navHidden: getComputedStyle(nav).display === "none",
        draftHeight: draft.height,
        mainHeight: main.height,
        noteVisible: note.bottom > main.top && note.top < main.bottom,
      };
    });
    assert.equal(metrics.headerHidden, true, "header hidden while writing");
    assert.equal(metrics.castHidden, true, "faces hidden while writing");
    assert.equal(metrics.navHidden, true, "bottom bar hidden while writing");
    assert.ok(metrics.draftHeight <= 165, `draft capped around 3 lines, got ${metrics.draftHeight}`);
    assert.ok(metrics.mainHeight >= 90, `room keeps space to read, got ${metrics.mainHeight}`);
    assert.equal(metrics.noteVisible, true, "answered note stays visible");
    await page.screenshot({ path: shots + "room-post-320x330-typing.png" });
    await close();
  });
});
