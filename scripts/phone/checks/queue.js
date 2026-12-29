// Messages that wait, on the phone page, against a pretend server.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z";

function mac() {
  return {
    status: "working", canSend: false, canQueue: true, waiting: [], aside: [], received: [], note: "", problem: "", unsent: [],
    posts: [], said: [], looks: 0, next: 1, down: false, lose: null, draftKey: "conversation-one", key: "key",
    push(text, extra = {}) { this.waiting.push({ id: "aaaa." + this.next++, text, photos: 0, ...extra }); },
  };
}
async function open(world, { width = 390, height = 700, query = "?view=live&agent=t2", context } = {}) {
  context ??= await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("https://chorale.test/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.includes("/api/"))
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html") });
    if (world.down) return route.abort();
    const post = request.method() === "POST" ? request.postDataJSON() : null;
    if (path.endsWith("/api/agents/queue")) {
      world.posts.push(post);
      if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
      const id = post.edit ?? post.remove;
      const item = [...world.waiting, ...world.aside, ...world.unsent.flatMap((u) => u.items)].find((i) => i.id === id);
      if (world.gone || (post.edit && !item)) return route.fulfill({ status: 409 });
      if (post.edit) {
        world.waiting = world.waiting.filter((i) => i !== item);
        if (!world.aside.includes(item)) world.aside.push(Object.assign(item, { why: "Taken back to edit" }));
        if (world.lose === "edit") return (world.lose = null), route.abort();
        return route.fulfill({ json: { text: item.text, images: Array(item.photos).fill(jpeg) } });
      }
      for (const list of ["waiting", "aside"]) world[list] = world[list].filter((i) => i.id !== id);
      world.unsent = world.unsent.map((u) => ({ ...u, items: u.items.filter((i) => i.id !== id) })).filter((u) => u.items.length);
      return route.fulfill({ json: { ok: true } });
    }
    if (path.endsWith("/api/agents"))
      return route.fulfill({ json: {
        agents: [{ address: "t2", name: "Wren", face: null, status: world.status, where: "~ / 2" }],
        queue: { counts: { t2: { waiting: world.waiting.length, aside: world.aside.length } }, unsent: world.unsent, problem: world.problem },
      } });
    if (post) {
      world.posts.push(post);
      if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
      if (world.lose === "before") return (world.lose = null), route.abort();
      if (post.queue && !world.received.includes(post.id)) {
        world.received.push(post.id);
        world.push(post.text, { photos: post.images.length });
      }
      if (!post.queue) world.said.push({ by: "Cami", text: post.text });
      if (world.lose === "after") return (world.lose = null), route.abort();
      return route.fulfill({ json: { ok: true, ...(post.queue ? { queued: true } : {}) } });
    }
    const { status, canSend, canQueue, waiting, aside, note, received, problem, draftKey, key, stop } = world;
    const answer = JSON.stringify({
      name: "Wren", face: null, app: "claude-code", address: "t2", status, key, draftKey, photos: true, canSend, transcript: true,
      ...(stop ? { stop } : {}), ...(world.old ? {} : { canQueue, queue: { waiting, aside, note, received: world.late ? [] : received, problem } }),
      turns: Array.from({ length: 12 }, (_, i) => ({ by: i % 2 ? "Wren" : "Cami", text: "Line " + i + " about the supper plan, long enough to wrap." })).concat(world.said),
    });
    const { lag } = world;
    world.looks++;
    if (lag) await new Promise((done) => setTimeout(done, lag));
    return route.fulfill({ contentType: "application/json", body: answer });
  });
  await page.goto("https://chorale.test/chorale/" + query);
  await page.locator("main").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const close = async () => (assert.deepEqual(errors, []), context.close());
  const box = page.locator("textarea"), send = page.locator("#send"), list = page.locator("#queue");
  if (query.includes("live")) await page.locator("article").last().waitFor();
  return { page, box, send, list, context, close };
}
const summary = (list) => list.locator("summary");
const words = (list) => list.locator("li .words").allTextContents();

describe("Messages that wait", { concurrency: true, timeout: 60000 }, () => {
  test("While a singer works the button says Queue, and the message is listed until it goes", async () => {
    const world = mac(), { box, send, list, close } = await open(world);
    assert.equal(await list.isVisible(), false);
    await box.fill("Then the tables");
    assert.equal(await send.innerText(), "Queue");
    assert.equal(await send.getAttribute("aria-label"), "Queue for Wren’s next turn");
    await send.tap();
    await summary(list).getByText("1 message waiting").waitFor();
    assert.equal(await box.inputValue(), "");
    assert.equal(world.posts[0].queue, true);
    await summary(list).tap();
    assert.deepEqual(await words(list), ["Then the tables"]);
    await list.getByText("The next one goes when Wren finishes.").waitFor();
    Object.assign(world, { waiting: [], status: "idle", canSend: true, canQueue: false });
    await list.waitFor({ state: "hidden" });
    await box.fill("hello");
    assert.equal(await send.getAttribute("aria-label"), "Send to live Wren");
    await send.tap();
    await box.and(box.page().locator(":not([readonly])")).waitFor();
    assert.equal(world.posts[1].queue, undefined);
    await close();
  });

  test("A draft that another tab sends or changes follows here, and words of her own stay", async () => {
    const world = Object.assign(mac(), { status: "idle", canSend: true, canQueue: false }), here = await open(world);
    const there = await open(world, { context: here.context });
    await there.box.fill("Hello once");
    await here.page.waitForFunction(() => document.querySelector("textarea").value === "Hello once");
    await there.send.tap();
    await here.page.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.equal(await here.send.isDisabled(), true, "it can't go twice");
    assert.equal(world.posts.length, 1);
    await there.box.fill("A long draft");
    await here.page.waitForFunction(() => document.querySelector("textarea").value === "A long draft");
    await here.box.press("End");
    await here.box.pressSequentially("!");
    assert.equal(await here.box.inputValue(), "A long draft!");
    // Words this tab couldn't save are only here, so nothing may replace them.
    await here.page.evaluate(() => (Storage.prototype.setItem = () => { throw Error("full"); }));
    await here.box.fill("Only here");
    await there.box.fill("Something else");
    await here.page.waitForTimeout(400);
    assert.equal(await here.box.inputValue(), "Only here");
    await here.close();
  });

  test("Going back to a page kept as it was can't add a waiting message twice", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
    // A kept page hears nothing while it is away.
    await context.addInitScript(() => addEventListener("storage", (event) => window.asleep && event.stopImmediatePropagation(), true));
    const world = mac(), here = await open(world, { context });
    const there = await open(world, { context });
    await here.page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await here.page.evaluate(() => (window.asleep = true));
    world.lose = "after";
    world.late = true;
    await there.box.fill("Wait for me");
    await there.send.tap();
    await there.page.waitForFunction(() => document.querySelector("#notice, [role=status]") && !document.querySelector("textarea").readOnly);
    await there.page.close();
    assert.equal(await here.box.inputValue(), "");
    await here.page.evaluate(() => {
      window.asleep = false;
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await here.page.waitForFunction(() => document.querySelector("textarea").value === "Wait for me");
    await here.send.tap();
    await here.page.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.deepEqual([world.waiting.map(({ text }) => text), new Set(world.posts.map(({ id }) => id)).size], [["Wait for me"], 1]);
    await here.close();
  });

  test("New words written in another tab while this one sends are kept", async () => {
    const world = Object.assign(mac(), { status: "idle", canSend: true, canQueue: false, slow: 1200 }), here = await open(world);
    const there = await open(world, { context: here.context });
    await here.box.fill("Going now");
    await there.page.waitForFunction(() => document.querySelector("textarea").value === "Going now");
    await here.send.tap();
    await there.box.fill("And the next thing");
    await here.box.and(here.page.locator(":not([readonly])")).waitFor();
    assert.deepEqual([await here.box.inputValue(), await there.box.inputValue()], ["And the next thing", "And the next thing"]);
    assert.equal(await there.page.evaluate(() => JSON.parse(localStorage["choraleDraft:conversation-one"]).text), "And the next thing");
    await here.close();
  });

  test("With messages waiting, the next one joins them even when the singer rests", async () => {
    const world = Object.assign(mac(), { status: "done", canSend: true });
    world.push("first");
    const { box, send, close } = await open(world);
    await box.fill("second");
    await send.tap();
    await send.and(send.page().locator(":disabled")).waitFor();
    assert.equal(world.posts[0].queue, true);
    await close();
  });

  for (const later of [true, false])
    test(`A look at the Mac that began before ${later ? "Queue" : "Send"} doesn't hold back what she sees`, async () => {
      const world = Object.assign(mac(), later ? {} : { status: "idle", canSend: true, canQueue: false }), { page, box, send, list, close } = await open(world);
      await box.fill("the late one");
      Object.assign(world, { lag: 1500, looks: 0 });
      for (const end = Date.now() + 6000; !world.looks && Date.now() < end; ) await page.waitForTimeout(20);
      world.lag = 0;
      await send.tap();
      await page.getByText(later ? "Queued." : "Sent.", { exact: true }).waitFor();
      const seen = later ? summary(list).getByText("1 message waiting") : page.locator("article").getByText("the late one");
      await seen.waitFor({ timeout: 3000 });
      await close();
    });

  test("A double tap queues one message", async () => {
    const world = Object.assign(mac(), { slow: 150 }), { page, box, send, list, close } = await open(world);
    await box.fill("once");
    await send.dblclick();
    await summary(list).waitFor();
    await page.waitForTimeout(300);
    assert.equal(world.posts.length, 1);
    await close();
  });

  test("A lost reply keeps the draft, and trying again can't queue it twice", async () => {
    const world = Object.assign(mac(), { lose: "before" }), { page, box, send, list, close } = await open(world);
    await box.fill("carefully");
    await send.tap();
    await page.getByText("Not confirmed").waitFor();
    assert.equal(await box.inputValue(), "carefully");
    await send.tap();
    await summary(list).waitFor();
    assert.equal(world.posts[0].id, world.posts[1].id);
    // Queued, but this time the reply is lost on the way back.
    world.lose = "after";
    await box.fill("again");
    await send.tap();
    await summary(list).getByText("2 messages waiting").waitFor();
    await page.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.notEqual(world.posts[2].id, world.posts[1].id);
    assert.deepEqual(world.waiting.map((i) => i.text), ["carefully", "again"]);
    await close();
  });

  for (const again of [false, true])
    test("After a lost reply a different photo is a different message, " + (again ? "queued at once" : "and stays in the draft"), async () => {
      const world = Object.assign(mac(), { lose: "after", late: true }), { page, send, close } = await open(world);
      const pick = async (clip) => {
        const buffer = await page.screenshot({ clip });
        await page.locator("#files").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer });
        await page.locator("#tray img").waitFor();
        return page.locator("#tray img").getAttribute("src");
      };
      const first = await pick({ x: 0, y: 0, width: 90, height: 60 });
      await send.tap();
      await page.getByText("Not confirmed").waitFor();
      await page.locator("#tray button").tap();
      const second = await pick({ x: 0, y: 200, width: 70, height: 90 });
      assert.notEqual(first, second);
      if (again) {
        await send.tap();
        await page.locator("#tray img").waitFor({ state: "detached" });
        assert.notEqual(world.posts[1].id, world.posts[0].id);
        assert.deepEqual(world.posts.map((p) => p.images), [[first], [second]]);
      } else {
        world.late = false;
        await page.getByText("The earlier message was queued.").waitFor();
        assert.equal(await page.locator("#tray img").getAttribute("src"), second);
      }
      await close();
    });

  test("A page iOS closed before the reply came knows its message was queued", async () => {
    const world = Object.assign(mac(), { slow: 1500 }), { page, box, send, context } = await open(world);
    await box.fill("before I lock the phone");
    await send.tap();
    await page.waitForTimeout(200);
    await page.close();
    await new Promise((done) => setTimeout(done, 1700));
    Object.assign(world, { slow: 0, key: "after a restart" });
    const later = await open(world, { context });
    await later.page.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.equal(world.waiting.length, 1);
    await later.close();
  });

  test("Edit brings back the words and photos, and only into an empty draft", async () => {
    const world = mac();
    world.push("one\nmore", { photos: 1 });
    world.push("two");
    const { page, box, list, close } = await open(world);
    await summary(list).tap();
    await box.fill("half a thought");
    await summary(list).tap();
    await list.getByRole("button", { name: "Edit: one more" }).tap();
    await page.getByText("Send or clear this draft first").waitFor();
    assert.deepEqual(world.posts, []);
    await box.fill("");
    if (!(await list.locator("ul").isVisible())) await summary(list).tap();
    await list.getByRole("button", { name: "Edit: one more" }).tap();
    await page.waitForFunction(() => document.querySelector("textarea").value === "one\nmore");
    assert.equal(await page.locator("#tray img").count(), 1);
    await summary(list).getByText("1 message waiting").waitFor();
    assert.deepEqual(world.posts, [{ edit: "aaaa.1" }, { remove: "aaaa.1" }]);
    await close();
  });

  test("When Edit's reply is lost the message is still listed, and can be edited again", async () => {
    const world = Object.assign(mac(), { lose: "edit" });
    world.push("one");
    const { page, box, list, close } = await open(world);
    await summary(list).tap();
    await list.getByRole("button", { name: "Edit: one" }).tap();
    await list.getByText("Taken back to edit").waitFor();
    assert.equal(await box.inputValue(), "");
    await page.waitForTimeout(800);
    await list.getByRole("button", { name: "Edit: one" }).tap();
    await page.waitForFunction(() => document.querySelector("textarea").value === "one");
    await close();
  });

  test("Remove takes one away, and a second tap in the same place takes nothing", async () => {
    const world = mac();
    for (const text of ["one", "two", "three"]) world.push(text);
    const { page, list, close } = await open(world);
    await summary(list).tap();
    const { x, y, width, height } = await list.getByRole("button", { name: "Remove: one" }).boundingBox();
    const again = () => page.touchscreen.tap(x + width / 2, y + height / 2);
    await again();
    await again();
    await page.waitForFunction(() => document.querySelectorAll("#queue .words").length === 2 && document.querySelector("#queue ul").inert);
    await again();
    await page.waitForFunction(() => !document.querySelector("#queue ul").inert);
    await page.waitForTimeout(200);
    assert.deepEqual(world.waiting.map((i) => i.text), ["two", "three"]);
    await close();
  });

  test("One already on its way can't be changed, and the page says why", async () => {
    const world = Object.assign(mac(), { gone: true });
    world.push("going", { sending: true });
    world.push("two");
    const { page, list, close } = await open(world);
    await summary(list).tap();
    assert.equal(await list.getByRole("button").count(), 2);
    await list.getByText("Sending…").waitFor();
    await list.getByRole("button", { name: "Remove: two" }).tap();
    await page.getByText("That message has gone, or is on its way.").waitFor();
    await close();
  });

  test("What was set aside says why, first, and that it won't go by itself", async () => {
    const world = Object.assign(mac(), { status: "idle", canSend: true, canQueue: false });
    world.aside.push({ id: "aaaa.8", text: "unsure", photos: 0, why: "May have been sent · check Terminal" });
    world.push("held");
    world.note = "out of usage, so they go after your next message";
    const { list, close } = await open(world);
    await summary(list).getByText("1 not sent · 1 waiting").waitFor();
    await summary(list).tap();
    await list.getByText("won’t go by themselves").waitFor();
    await list.getByText("May have been sent · check Terminal").waitFor();
    await list.getByText("Waiting: out of usage, so they go after your next message").waitFor();
    assert.deepEqual(await words(list), ["unsure", "held"]);
    await close();
  });

  test("A Mac that can't be reached offers no Queue and marks the list as possibly out of date", async () => {
    const world = mac();
    world.push("one");
    const { page, box, send, list, close } = await open(world);
    await box.fill("draft");
    world.down = true;
    await page.getByText("may be out of date").waitFor({ timeout: 12000 });
    assert.equal(await send.isDisabled(), true);
    assert.equal(await summary(list).isVisible(), true);
    await close();
  });

  test("With an older server the page works as it did", async () => {
    const world = Object.assign(mac(), { old: true }), { box, send, list, close } = await open(world);
    await box.fill("draft");
    assert.equal(await send.isDisabled(), true);
    assert.equal(await list.isVisible(), false);
    await close();
  });

  test("The list of agents counts what waits, and keeps the words meant for a singer who has gone", async () => {
    const world = mac();
    world.push("one");
    world.aside.push({ id: "aaaa.9", text: "two", photos: 0, why: "Held" });
    world.unsent = [{ name: "Rook", items: [{ id: "bbbb.1", text: "<b>kettle</b> please", photos: 2, why: "Terminal closed" }] }];
    const { page, close } = await open(world, { query: "?view=agents" });
    await page.locator(".agent").getByText("1 not sent · 1 waiting").waitFor();
    const gone = page.locator(".unsent");
    await gone.getByText("Not sent to Rook").waitFor();
    assert.equal(await gone.locator(".words").innerText(), "<b>kettle</b> please · 2 photos");
    await gone.getByText("Terminal closed").waitFor();
    await gone.getByRole("button", { name: /^Remove/ }).tap();
    await gone.waitFor({ state: "detached" });
    assert.deepEqual(world.posts, [{ remove: "bbbb.1" }]);
    world.problem = "Messages saved from the phone can’t be read. None were sent.";
    await page.getByText(world.problem).waitFor();
    await close();
  });

  for (const [width, height] of [[320, 568], [390, 700], [700, 340]])
    test(`At ${width} by ${height} with the largest text, the list opens, fits and leaves the message box on screen`, async () => {
      const world = mac();
      for (let i = 0; i < 8; i++) world.push("Message " + i + " unbrokenwordunbrokenwordunbrokenwordunbroken and more words");
      world.aside.push({ id: "aaaa.99", text: "x", photos: 1, why: "May have been sent · check Terminal" });
      const { page, box, send, list, close } = await open(world, { width, height });
      await page.locator(".aa").tap();
      for (let i = 0; i < 3; i++) await page.locator("#more").tap();
      await page.locator("#finished").tap();
      await summary(list).tap();
      await box.evaluate((el) => (el.value = "Some words that take the room they need"));
      const found = await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect();
        const small = [...document.querySelectorAll("#queue button, #queue summary, #send")].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width < 44 || r.height < 44;
        });
        return { small: small.length, bottom: Math.max(box("textarea").bottom, box("#send").bottom) <= innerHeight, thread: box("main").height,
          wide: [...document.querySelectorAll("footer, #queue, #queue ul, #queue li")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName) };
      });
      await page.screenshot({ path: `artifacts/phone-queue-${width}.png` });
      assert.deepEqual([found.small, found.bottom, found.wide], [0, true, []]);
      assert.ok(found.thread > 40, "thread " + found.thread);
      // Typing needs the room more.
      await box.tap();
      assert.equal(await list.locator("ul").isVisible(), false);
      assert.equal(await send.isVisible(), true);
      await close();
    });
});
