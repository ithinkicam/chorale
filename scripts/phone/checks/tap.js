// Tapping an alert, and leaving for the Playroom, with the real page and its real
// service worker in Chrome. The server and the tap are pretend. No alert is shown or sent.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { playroom } from "../../../playroom/places.js";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z";
// CHORALE_OLD_PHONE names an earlier build, to try one with the other for real.
const built = (file, old) => readFile((old && process.env.CHORALE_OLD_PHONE ? process.env.CHORALE_OLD_PHONE : "artifacts/phone") + "/" + file, "utf8");
const oldWorker = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (event) => event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(([client]) =>
  client.navigate(new URL(event.notification.data.url, self.registration.scope).href).then((c) => (c || client).focus()).catch(() => client.focus()))));`;

/** A pretend Mac with two made-up singers. Wren has a photo waiting. */
async function mac({ oldPage = false, worker = "new" } = {}) {
  const world = { waiting: [{ id: "abc.1", text: "The made-up shelf", photos: 1 }], posts: [], slow: 0, worker, looks: {} };
  const names = { t2: "Wren", t3: "Rook" };
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0].replace(/^\/chorale\//, "");
    const reply = (type, body) => res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
    const json = (value) => reply("application/json", JSON.stringify(value));
    let body = "";
    for await (const chunk of req) body += chunk;
    const post = body ? JSON.parse(body) : null;
    if (post) world.posts.push(post);
    if (path === "") return reply("text/html; charset=utf-8", await built("index.html", oldPage));
    if (path.startsWith("previews/")) return reply("text/html; charset=utf-8", "<!doctype html><title>Preview</title><h1>Preview</h1>");
    if (path === "sw.js")
      return reply("text/javascript", world.worker === "new" ? await built("sw.js") : process.env.CHORALE_OLD_PHONE ? await built("sw.js", true) : oldWorker);
    if (path === "api/agents/queue") {
      if (post.edit) return json({ text: "The made-up shelf", images: [jpeg] });
      world.waiting = [];
      return json({ ok: true });
    }
    if (path === "api/agents")
      return json({ agents: Object.entries(names).map(([address, name]) => ({ address, name, face: null, status: "working", where: "" })), queue: { counts: {}, unsent: [], problem: "" } });
    const address = path.split("/").at(-1), name = names[address];
    if (!name) return res.writeHead(404).end();
    if (post) {
      await new Promise((done) => setTimeout(done, world.slow));
      return json({ ok: true, queued: true });
    }
    world.looks[address] = (world.looks[address] ?? 0) + 1;
    json({ name, face: null, address, app: "claude-code", key: "k", draftKey: "d-" + name, status: "working", canSend: false, canQueue: true, transcript: true, photos: true,
      turns: [{ by: name, text: name + " says hello." }], queue: { waiting: name === "Wren" ? world.waiting : [], aside: [], received: [], note: "", problem: "" } });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  const origin = "http://localhost:" + server.address().port, base = origin + "/chorale/";
  const context = await browser.newContext({ viewport: { width: 390, height: 760 } });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "?view=live&agent=t2");
  await page.getByText("Wren says hello.").waitFor();
  const register = () => page.evaluate(() => navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(() => {}));
  await register();
  // A page that has been loaded again can be told apart from one that hasn't.
  const mark = () => page.evaluate(() => (window.kept = true));
  const kept = () => page.evaluate(() => window.kept === true);
  await mark();
  /** The tap, as the worker hears it. Chrome only makes a real one for a real alert. */
  const tap = (url, stuck = false) =>
    context.serviceWorkers().at(-1).evaluate(({ url, stuck }) => {
      // Chrome lets only a real tap bring a window forward.
      WindowClient.prototype.focus = async function () {
        self.focused = (self.focused ?? 0) + 1;
        if (stuck) await new Promise(() => {});
        return this;
      };
      let work;
      self.dispatchEvent(Object.assign(new Event("notificationclick"), { notification: { close() {}, data: { url } }, waitUntil: (doing) => (work = doing) }));
      return Promise.resolve(work).then(() => {});
    }, { url, stuck });
  const edit = async () => {
    await page.locator("#queue summary").click();
    await page.getByRole("button", { name: /^Edit/ }).click();
    await page.locator("#tray img").waitFor();
  };
  const close = async () => {
    assert.deepEqual(errors, []);
    await context.close();
    server.close();
  };
  return { world, page, context, base, tap, edit, mark, kept, register, close };
}
const rook = "./?view=live&agent=t3", wren = "./?view=live&agent=t2";
const at = (page, base) => page.url().replace(base, "./");

describe("Tapping an alert", { concurrency: 3, timeout: 60000 }, () => {
  test("An alert opens its conversation in the open page, and photos and words stay in the one she left", async () => {
    const { page, context, base, tap, edit, kept, close } = await mac();
    await edit();
    await tap(rook);
    await page.getByText("Rook says hello.").waitFor();
    assert.deepEqual([at(page, base), await kept(), await page.title()], [rook, true, "Rook · Chorale"]);
    assert.equal(await page.locator("h1").evaluate((el) => document.activeElement === el), true);
    assert.equal(await context.serviceWorkers().at(-1).evaluate(() => self.focused), 1);
    await page.goBack();
    await page.getByText("Wren says hello.").waitFor();
    assert.deepEqual([at(page, base), await page.locator("#tray img").count(), await page.locator("textarea").inputValue()], [wren, 1, "The made-up shelf"]);
    await close();
  });

  test("A message on its way when an alert is tapped still arrives, once", async () => {
    const { world, page, tap, kept, close } = await mac();
    world.slow = 1500;
    await page.locator("textarea").fill("Nearly there");
    await page.locator("#send").click();
    await page.getByText("Queueing…").waitFor();
    await tap(rook);
    await page.getByText("Rook says hello.").waitFor();
    await page.waitForTimeout(1700);
    await page.goBack();
    await page.getByText("Wren says hello.").waitFor();
    assert.deepEqual([await kept(), world.posts.map((p) => p.text), await page.locator("textarea").inputValue()], [true, ["Nearly there"], ""]);
    await close();
  });

  test("An alert closes what is open over the page, and one for this conversation only looks again", async () => {
    const { world, page, base, tap, kept, close } = await mac();
    await page.locator(".aa").click();
    const length = await page.evaluate(() => history.length), looks = world.looks.t2;
    await tap(wren);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.waitForTimeout(500);
    assert.deepEqual([at(page, base), await kept(), await page.evaluate(() => history.length), world.looks.t2 > looks], [wren, true, length, true]);
    await page.locator(".aa").click();
    await tap("./");
    await page.getByRole("heading", { name: "The choir" }).waitFor();
    assert.deepEqual([await page.locator("dialog[open]").count(), await kept()], [0, true]);
    await close();
  });

  test("With no page open an alert opens one, and a preview is sent on at once", async () => {
    const { page, context, base, tap, close } = await mac();
    await page.goto(base + "previews/robes");
    const began = Date.now();
    await tap(rook);
    await page.getByText("Rook says hello.").waitFor();
    assert.ok(Date.now() - began < 3000, "a preview isn't waited for");
    const worker = context.serviceWorkers().at(-1);
    await worker.evaluate(() => (Clients.prototype.openWindow = async (url) => void (self.opened = url)));
    await context.newPage();
    await page.close();
    await tap(rook);
    assert.equal(await worker.evaluate(() => self.opened), base + rook.slice(2));
    await close();
  });

  test("An alert still gets there when the phone never says whether the page came forward", async () => {
    const { page, base, tap, kept, close } = await mac();
    void tap(rook, true).catch(() => {});
    await page.getByText("Rook says hello.").waitFor({ timeout: 5000 });
    assert.deepEqual([at(page, base), await kept()], [rook, true]);
    await close();
  });

  test("Two taps close together end on the later one, though the page was too busy to hear either", async () => {
    const { page, base, tap, close } = await mac();
    await page.evaluate(() => void setTimeout(() => { for (const end = Date.now() + 4500; Date.now() < end;); }, 50));
    await new Promise((done) => setTimeout(done, 200));
    const first = tap(rook);
    await new Promise((done) => setTimeout(done, 800));
    await Promise.all([first, tap("./")]);
    await page.getByRole("heading", { name: "The choir" }).waitFor();
    await page.waitForTimeout(2500);
    assert.equal(at(page, base), "./");
    await close();
  });

  test("An alert never takes the page outside Chorale", async () => {
    const { page, base, tap, close } = await mac();
    await tap("https://other.example/?view=live&agent=t3");
    await page.getByRole("heading", { name: "The choir" }).waitFor();
    assert.equal(at(page, base), "./");
    await close();
  });

  test("An older page that doesn't answer is never loaded again, so nothing unsent is lost", async () => {
    const { page, base, tap, kept, close } = await mac({ oldPage: true });
    if (!process.env.CHORALE_OLD_PHONE) {
      await page.addInitScript(() => {
        const listen = ServiceWorkerContainer.prototype.addEventListener;
        ServiceWorkerContainer.prototype.addEventListener = function (type, ...rest) {
          if (type !== "message") listen.call(this, type, ...rest);
        };
      });
      await page.reload();
      await page.evaluate(() => (window.kept = true));
    }
    await page.locator("textarea").fill("Only words");
    await tap(rook);
    assert.deepEqual([at(page, base), await kept(), await page.locator("textarea").inputValue()], [wren, true, "Only words"]);
    await close();
  });

  test("An older worker still moves a new page, and the new worker takes over without closing it", async () => {
    const { world, page, context, base, tap, mark, kept, register, close } = await mac({ worker: "old" });
    await tap(rook);
    await page.getByText("Rook says hello.").waitFor();
    assert.deepEqual([at(page, base), await kept()], [rook, false]);
    await mark();
    world.worker = "new";
    const next = context.waitForEvent("serviceworker");
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => {}));
    await next;
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => r.active && !r.waiting && !r.installing), null, { timeout: 4000 });
    await register();
    await tap(wren);
    await page.getByText("Wren says hello.").waitFor();
    assert.deepEqual([at(page, base), await kept()], [wren, true]);
    await close();
  });
});

describe("Leaving for the Playroom", { concurrency: 3, timeout: 60000 }, () => {
  const list = async (page) => {
    await page.locator(".back").click();
    await page.getByRole("heading", { name: "The choir" }).waitFor();
  };
  const link = (page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: playroom });
  const there = (page) => page.getByRole("heading", { name: "Preview" });

  test("The Playroom opens at once when no photo is waiting", async () => {
    const { page, close } = await mac();
    await page.locator("textarea").fill("Only words");
    await list(page);
    await link(page).click();
    await there(page).waitFor();
    await page.goBack();
    await page.getByRole("link", { name: /Wren/ }).click();
    await page.getByText("Wren says hello.").waitFor();
    assert.equal(await page.locator("textarea").inputValue(), "Only words");
    await close();
  });

  for (const large of [false, true])
    test("The Playroom asks before it clears a waiting photo, and staying keeps it" + (large ? ", at 320 pixels with the largest text" : ""), async () => {
      const { page, edit, tap, kept, close } = await mac();
      if (large) {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.evaluate(() => { while (!document.querySelector("#more").disabled) document.querySelector("#more").onclick(); });
      }
      await edit();
      await list(page);
      await link(page).click();
      const words = page.getByText("Opening the " + playroom + " clears the photo you haven’t sent to Wren.");
      await words.waitFor();
      assert.equal(await words.evaluate((el) => document.activeElement === el), true);
      assert.equal(await page.getByRole("dialog").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
      const [stay, leave] = [page.getByRole("button", { name: "Stay here" }), page.getByRole("button", { name: "Clear it and open the " + playroom })];
      for (const button of [stay, leave]) assert.ok((await button.boundingBox()).height >= 44);
      assert.equal(await stay.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight), true);
      await stay.click();
      assert.equal(await stay.isVisible(), false);
      assert.equal(await link(page).evaluate((el) => document.activeElement === el), true);
      // The Green Room has the same bar, and an alert puts the question away.
      await page.getByRole("link", { name: "Green Room" }).click();
      await link(page).click();
      await words.waitFor();
      await tap(wren);
      await page.getByText("Wren says hello.").waitFor();
      assert.deepEqual([await kept(), await page.locator("dialog[open]").count(), await page.locator("#tray img").count()], [true, 0, 1]);
      await page.evaluate((photo) => {
        chats.get("t2").photos.restore([photo, photo]);
        chat("t3").name = "Rook";
        chat("t3").photos.restore([photo]);
      }, jpeg);
      await list(page);
      await link(page).click();
      await page.getByText("Opening the " + playroom + " clears the photos you haven’t sent to Wren and Rook.").waitFor();
      await page.getByRole("button", { name: "Clear them and open the " + playroom }).click();
      await there(page).waitFor();
      await close();
    });

  test("The Playroom waits while a message is on its way", async () => {
    const { world, page, kept, close } = await mac();
    world.slow = 2500;
    await page.locator("textarea").fill("Nearly there");
    await page.locator("#send").click();
    await page.getByText("Queueing…").waitFor();
    await list(page);
    await link(page).click();
    await page.getByText("A message is still on its way. Try again in a moment.").waitFor();
    assert.equal(await page.getByRole("button", { name: /open the/ }).isVisible(), false);
    await page.getByRole("button", { name: "Stay here" }).click();
    await page.waitForTimeout(2700);
    assert.deepEqual([await kept(), world.posts.length], [true, 1]);
    await link(page).click();
    await there(page).waitFor();
    await close();
  });
});
