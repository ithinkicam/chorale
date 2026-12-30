// Turning alerts on for the first time, and tapping one, in the built app with the phone page's real worker and the
// real policy. The singers, the Mac and every subscription are made up. No alert is shown, and no push service is asked.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { policy } from "../../scripts/phone/answers/react.js";

const root = fileURLToPath(new URL("../../", import.meta.url)), client = join(root, "apps/web/dist/client");
const engine = process.env.WEB_BROWSER ?? "chromium", chromium = engine === "chromium";
const types = { ".js": "text/javascript", ".css": "text/css" };
const home = "/chorale/", base = home + "react/";
const png = { name: "lantern.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
// What phones hold from before the app could answer: a tap loads the page again.
const older = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (event) => event.waitUntil(clients.matchAll({ type: "window" }).then(([one]) => one.navigate(event.notification.data.url))));`;
let server, browser, origin, world;

before(async () => {
  server = createServer(async (req, res) => {
    const [path, query = ""] = req.url.split("?");
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = (value) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
    const file = (at, type, more) => res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", ...more }).end(readFileSync(at));
    if (path === home + "sw.js" && world.older) return res.writeHead(200, { "Content-Type": types[".js"] }).end(older);
    if (path === home + "sw.js") return file(join(root, "mobile/sw.js"), types[".js"]);
    if (path === home) {
      if (query.includes("classic")) return file(join(root, "artifacts/phone/index.html"), "text/html; charset=utf-8");
      return res.writeHead(302, { Location: base + (query && "?" + query) }).end();
    }
    if (!path.startsWith(base)) return res.writeHead(404).end();
    const part = path.slice(base.length);
    if (part.startsWith("api/")) {
      world.asked.push(`${req.method} ${part}`);
      if (world.refuse) return res.writeHead(403).end();
      if (part === "api/push") {
        if (req.method === "GET") return json({ publicKey: "BAECAw" });
        const sent = JSON.parse(body);
        world.posts.push(sent);
        if (world.failPost) return res.writeHead(world.failPost).end();
        if (sent.choices) world.choices = sent.choices;
        return json({ ok: true, choices: world.choices, usual: { needs: true, finishes: false, quiet: null } });
      }
      if (part === "api/talk/agents") return json({ agents: world.singers.map(({ address, name, june }) => ({ address, name, face: null, status: "idle", pronouns: null, june })) });
      const singer = world.singers.find(({ address }) => part === "api/talk/agents/" + address);
      if (!singer) return res.writeHead(404).end();
      return json({
        name: singer.name, status: "idle", transcript: true, face: null, key: "k", draftKey: "draft-" + singer.name, canSend: true, canQueue: false, readOnly: false,
        terminalOnly: false, stopped: false, photos: true, queue: null, left: null, turns: [{ id: "a/0", by: singer.name, text: `The invented song of ${singer.name}.` }],
      });
    }
    try {
      if (extname(part)) return file(join(client, normalize(part)), types[extname(part)] ?? "application/octet-stream");
      const shell = readFileSync(join(client, "index.html"), "utf8");
      let rules = policy(req.headers.host, shell);
      if (!rules.includes("worker-src")) rules += `; worker-src https://${req.headers.host}/chorale/sw.js`;
      file(join(client, "index.html"), "text/html; charset=utf-8", { "Content-Security-Policy": rules.replaceAll("https://", "http://") });
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});
beforeEach(() => {
  world = {
    asked: [], posts: [], choices: null, refuse: false, failPost: 0,
    singers: [{ address: "t1", name: "Wren" }, { address: "t2", name: "Sage" }, { address: "t9", name: "June", june: true }],
  };
});

async function open(at = "", { size = 20, width = 390, permission = "default", answer = "granted" } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 740 }, reducedMotion: "reduce" });
  await context.addInitScript(({ size, permission, answer }) => {
    if (!localStorage.getItem("choraleSize")) localStorage.setItem("choraleSize", size);
    // Nothing here reaches a push service. The worker itself is registered for real where the browser can.
    const held = () => JSON.parse(localStorage.getItem("fake-subscription") || "null");
    const subscription = () => held() && {
      ...held(), options: { applicationServerKey: new Uint8Array(held().key).buffer }, toJSON: () => ({ endpoint: held().endpoint, keys: { p256dh: "k", auth: "a" } }),
      unsubscribe: async () => (localStorage.removeItem("fake-subscription"), true),
    };
    const manager = {
      getSubscription: async () => subscription(),
      subscribe: async ({ applicationServerKey }) => {
        window.subscribed = (window.subscribed ?? 0) + 1;
        localStorage.setItem("fake-subscription", JSON.stringify({ endpoint: "https://push.invalid/new", key: [...applicationServerKey] }));
        return subscription();
      },
    };
    const define = (on, name, value) => Object.defineProperty(on, name, { value, configurable: true });
    define(window, "PushManager", function PushManager() {});
    define(window, "Notification", { permission: localStorage.getItem("fake-permission") ?? permission, async requestPermission() {
      window.order = [...(window.order ?? []), "permission"];
      localStorage.setItem("fake-permission", answer);
      return (this.permission = answer);
    } });
    window.registered = [];
    const container = navigator.serviceWorker;
    if (!container) return;
    // A paused page hears nothing.
    const listen = container.addEventListener.bind(container);
    container.addEventListener = (type, hear) => listen(type, (event) => window.deaf || hear(event));
    const register = container.register.bind(container);
    container.register = async (url, options) => {
      window.registered.push([url, options.scope]);
      window.order = [...(window.order ?? []), "register"];
      return register(url, options);
    };
    Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { get: () => manager, configurable: true });
  }, { size: String(size), permission, answer });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + (at.startsWith("/") ? at : base + at));
  return {
    context, page, errors,
    song: (name) => page.getByText(`The invented song of ${name}.`).waitFor(),
    settings: () => page.getByRole("button", { name: "Settings", exact: true }).click(),
    on: page.getByRole("button", { name: "Turn on alerts for this phone" }),
    group: page.getByRole("group", { name: "Alert me" }),
    at: () => page.url().replace(origin, ""),
    mark: () => page.evaluate(() => void (window.kept = true)),
    kept: () => page.evaluate(() => window.kept === true),
    /** What the worker asks of an open page. */
    ask: (open, tap) => page.evaluate(({ open, tap }) => new Promise((done) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => done(true);
      setTimeout(() => done(false), 300);
      navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: new URL(open, location.origin + "/chorale/").href, tap }, ports: [port2] }));
    }), { open, tap }),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

test("alerts are turned on here for the first time, with the phone page's own worker and scope", async () => {
  const { page, settings, on, group, close } = await open();
  await settings();
  await on.waitFor();
  assert.deepEqual([await page.evaluate(() => window.registered), world.posts], [[], []], "nothing before she asks");
  await on.click();
  await group.waitFor();
  assert.deepEqual(await page.evaluate(() => [window.registered, window.order, window.subscribed]), [[["/chorale/sw.js", "/chorale/"]], ["permission", "register"], 1]);
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(({ scope }) => new URL(scope).pathname).join()), "/chorale/");
  assert.deepEqual(world.posts.map(({ endpoint }) => endpoint), ["https://push.invalid/new"]);
  await page.reload();
  await settings();
  await group.waitFor();
  assert.equal(await page.evaluate(() => window.registered.length), 0, "one registration serves every visit");
  await close();
});

test("refusing permission registers nothing", async () => {
  const { page, settings, on, close } = await open("", { answer: "denied" });
  await settings();
  await on.click();
  await page.getByText("Allow them in iPhone Settings").waitFor();
  assert.deepEqual([await page.evaluate(() => window.registered), world.posts], [[], []]);
  await close();
});

test("access refused while alerts are being turned on says so, offers nothing more, and takes the singers away", async () => {
  const { page, settings, on, close } = await open();
  await page.getByText("Wren").first().waitFor();
  await settings();
  await on.waitFor();
  world.refuse = true;
  await on.click();
  await page.getByText("This device isn’t allowed to manage alerts.").waitFor();
  assert.equal(await on.count(), 0);
  await page.getByText("Wren").first().waitFor({ state: "detached" });
  await close();
});

test("a subscription the phone page made is reused, and choices the Mac never got are sent again", async () => {
  const quiet = { needs: true, finishes: false, quiet: { from: "21:00", to: "06:30", zone: "America/New_York" } };
  const { page, settings, group, close } = await open("", { permission: "granted" });
  await page.evaluate(async (quiet) => {
    await navigator.serviceWorker.register("/chorale/sw.js", { scope: "/chorale/" });
    localStorage.setItem("fake-subscription", JSON.stringify({ endpoint: "https://push.invalid/phone", key: [4, 1, 2, 3] }));
    localStorage.setItem("choraleAlerts", JSON.stringify(quiet));
  }, quiet);
  await page.reload();
  await settings();
  await group.waitFor();
  assert.deepEqual([await page.evaluate(() => window.subscribed), [...new Set(world.posts.map(({ endpoint }) => endpoint))]], [undefined, ["https://push.invalid/phone"]]);
  assert.deepEqual([world.choices.quiet.from, await page.evaluate(() => JSON.parse(localStorage.getItem("choraleAlerts")).quiet.from)], ["21:00", "21:00"]);
  await close();
});

test("turning on fits 320 pixels with the largest text, and has no accessibility faults", async () => {
  const { page, settings, on, close } = await open("", { width: 320, size: 30 });
  await settings();
  await on.scrollIntoViewIfNeeded();
  const box = await on.boundingBox();
  assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box));
  assert.deepEqual((await new AxeBuilder({ page }).include("#live-settings").analyze()).violations.map(({ id }) => id), []);
  await close();
});

for (const [name, address, lands, title] of [
  ["a singer", "/chorale/?view=live&agent=t2", "?agent=t2", "Sage"],
  ["June, wherever June is", "/chorale/?view=live", "?agent=t9", "June"],
]) test(`with no page open, an alert opens ${name}`, async () => {
  const { page, song, at, close } = await open(address);
  await song(title);
  await page.waitForURL(origin + base + lands);
  assert.equal(at(), base + lands);
  await close();
});

test("the phone page's profile addresses open profiles here", async () => {
  const { page, at, close } = await open("/chorale/?view=profile&agent=t2");
  await page.waitForURL(/profile=true/);
  assert.match(at(), /agent=t2/);
  await page.goto(origin + "/chorale/?view=profile");
  await page.waitForURL(/agent=t9/);
  assert.match(at(), /profile=true/);
  await close();
});

test("an alert for June says so when June can't be found, and shows the list", async () => {
  world.singers.pop();
  const { page, close } = await open("/chorale/?view=live");
  await page.getByText("The Mac can’t find June’s conversation right now.").waitFor();
  await page.getByText("Wren").first().waitFor();
  await close();
});

test("an alert moves the open page without loading it, and an unsent photo and words are there on the way back", async () => {
  const { page, ask, song, at, mark, kept, close } = await open("?agent=t1");
  await song("Wren");
  const box = page.getByRole("textbox");
  await box.fill("The made-up shelf");
  await page.locator("input[type=file]").first().setInputFiles(png);
  const photo = page.getByRole("button", { name: /remove/i });
  await photo.waitFor();
  await mark();
  assert.equal(await ask("./?view=live&agent=t2", "one"), true);
  await song("Sage");
  assert.deepEqual([at(), await kept(), await box.inputValue()], [base + "?agent=t2", true, ""]);
  await page.getByRole("button", { name: "Wren" }).click();
  await song("Wren");
  await photo.waitFor();
  assert.deepEqual([await kept(), await box.inputValue()], [true, "The made-up shelf"]);
  await close();
});

test("an alert for what is already showing closes the settings, looks again, and keeps the photo and the history", async () => {
  const { page, ask, song, settings, close } = await open("?agent=t1");
  await song("Wren");
  await page.getByRole("textbox").fill("The made-up shelf");
  await page.locator("input[type=file]").first().setInputFiles(png);
  await page.getByRole("button", { name: /remove/i }).waitFor();
  await settings();
  const length = await page.evaluate(() => history.length), looks = () => world.asked.filter((one) => one.endsWith("agents/t1")).length, before = looks();
  assert.equal(await ask("./?view=live&agent=t1", "one"), true);
  await page.locator("#live-settings").waitFor({ state: "detached" });
  await page.waitForTimeout(500);
  assert.ok(looks() > before);
  await page.getByRole("button", { name: /remove/i }).waitFor();
  assert.deepEqual([await page.getByRole("textbox").inputValue(), await page.evaluate(() => history.length)], ["The made-up shelf", length]);
  await close();
});

test("an alert for June while June is showing adds nothing to the history", async () => {
  const { page, ask, song, at, close } = await open();
  await page.getByText("June").first().waitFor();
  await ask("./?view=live", "one");
  await song("June");
  const length = await page.evaluate(() => history.length);
  await ask("./?view=live", "two");
  await page.waitForTimeout(500);
  await song("June");
  assert.deepEqual([at(), await page.evaluate(() => history.length)], [base + "?agent=t9", length]);
  await close();
});

test("one tap asked twice moves the page once, and other addresses are left to the worker", async () => {
  const { page, ask, song, at, close } = await open("?agent=t1");
  await song("Wren");
  const length = await page.evaluate(() => history.length);
  await ask("./?view=live&agent=t2", "one");
  await song("Sage");
  await page.getByRole("button", { name: "Wren" }).click();
  await song("Wren");
  assert.equal(await ask("./?view=live&agent=t2", "one"), true, "it still answers");
  await page.waitForTimeout(300);
  assert.deepEqual([at(), await page.evaluate(() => history.length)], [base + "?agent=t1", length + 1]);
  for (const other of ["https://other.example/?view=live&agent=t2", "./previews/robes", "./?view=room", "./#lyra"]) assert.equal(await ask(other, other), false, other);
  assert.equal(at(), base + "?agent=t1");
  assert.equal(await ask("./", "list"), true);
  await page.getByRole("heading", { level: 1, name: "Chorale" }).waitFor();
  await close();
});

// Only Chromium lets a check reach inside a worker.
const inWorker = { skip: !chromium && "needs a look inside the worker" };
async function worker(one) {
  await one.page.evaluate(() => navigator.serviceWorker.register("/chorale/sw.js", { scope: "/chorale/" }).then(() => navigator.serviceWorker.ready).then(() => {}));
  return tapper(one);
}
/** Taps an alert, as whichever worker is there hears it. */
function tapper({ context }) {
  return (url) => context.serviceWorkers().at(-1).evaluate((url) => {
    // Only a real tap may bring a window forward or open one.
    WindowClient.prototype.focus = async function () { return (self.focused = this.url), this; };
    Clients.prototype.openWindow = async (url) => void (self.opened = url);
    let work;
    self.dispatchEvent(Object.assign(new Event("notificationclick"), { notification: { close() {}, data: { url } }, waitUntil: (doing) => (work = doing) }));
    return Promise.resolve(work).then(() => ({ focused: self.focused, opened: self.opened }));
  }, url);
}

test("the real worker moves this page and opens nothing else", inWorker, async () => {
  const one = await open("?agent=t1"), tap = await worker(one);
  await one.song("Wren");
  await one.mark();
  const { opened } = await tap("./?view=live&agent=t2");
  await one.song("Sage");
  assert.deepEqual([one.at(), await one.kept(), opened], [base + "?agent=t2", true, undefined]);
  await one.close();
});

async function drafted() {
  const one = await open("?agent=t1"), tap = await worker(one);
  await one.song("Wren");
  await one.page.getByRole("textbox").fill("The made-up shelf");
  await one.page.locator("input[type=file]").first().setInputFiles(png);
  await one.page.getByRole("button", { name: /remove/i }).waitFor();
  await one.mark();
  return { ...one, tap };
}

test("opening the app replaces an older worker in place, before a tap can load over a photo", inWorker, async () => {
  world.older = true;
  const one = await open("?agent=t1");
  await worker(one);
  world.older = false;
  await one.page.reload();
  await one.song("Wren");
  const replaced = () => one.context.serviceWorkers().at(-1).evaluate(() => typeof visit === "function").catch(() => false);
  for (let tries = 0; tries < 40 && !(await replaced()); tries++) await one.page.waitForTimeout(100);
  await one.page.getByRole("textbox").fill("The made-up shelf");
  await one.page.locator("input[type=file]").first().setInputFiles(png);
  await one.page.getByRole("button", { name: /remove/i }).waitFor();
  await one.mark();
  assert.deepEqual(await one.page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, window.registered.length]), [1, 0]);
  await tapper(one)("./?view=live&agent=t2");
  await one.song("Sage");
  assert.equal(await one.kept(), true);
  await one.page.goBack();
  await one.page.getByRole("button", { name: /remove/i }).waitFor();
  await one.close();
});

test("a page that never answers is not loaded again, so its unsent photo and words stay", inWorker, async () => {
  const { page, tap, at, kept, close } = await drafted();
  await page.evaluate(() => (window.deaf = true));
  await tap("./?view=live&agent=t2");
  assert.deepEqual([at(), await kept(), await page.getByRole("textbox").inputValue()], [base + "?agent=t1", true, "The made-up shelf"]);
  await page.getByRole("button", { name: /remove/i }).waitFor();
  await close();
});

test("a paused page is asked again, and moves when it wakes", inWorker, async () => {
  const { page, tap, song, at, kept, close } = await drafted();
  await page.evaluate(() => (window.deaf = true));
  const tapped = tap("./?view=live&agent=t2");
  await page.waitForTimeout(1000);
  assert.equal(at(), base + "?agent=t1");
  await page.evaluate(() => (window.deaf = false));
  await tapped;
  await song("Sage");
  assert.equal(await kept(), true);
  await close();
});

test("two taps close together end on the later one, though the page was too busy to hear either", inWorker, async () => {
  for (const busy of [4500, 6500]) {
    const one = await open("?agent=t1");
    await worker(one);
    await one.song("Wren");
    const tap = tapper(one), length = await one.page.evaluate(() => history.length);
    await one.page.evaluate((busy) => void setTimeout(() => { for (const end = Date.now() + busy; Date.now() < end;); }, 50), busy);
    await new Promise((done) => setTimeout(done, 200));
    const first = tap("./?view=live&agent=t2");
    await new Promise((done) => setTimeout(done, 800));
    await Promise.all([first, tap("./?view=live&agent=t9")]);
    await one.song("June");
    await one.page.waitForTimeout(2500);
    assert.equal(one.at(), base + "?agent=t9");
    assert.ok((await one.page.evaluate(() => history.length)) <= length + 2);
    await one.close();
  }
});

test("the page used last is the one that moves, with the phone page open too", inWorker, async () => {
  const one = await open("?agent=t1"), tap = await worker(one);
  await one.song("Wren");
  const classic = await one.context.newPage();
  await classic.goto(origin + home + "?classic=1");
  // A browser lists windows with the one used last first.
  const first = (part) => one.context.serviceWorkers().at(-1).evaluate((part) => {
    const all = (Clients.prototype.all ??= Clients.prototype.matchAll);
    Clients.prototype.matchAll = async function (options) { return [...await all.call(this, options)].sort((a, b) => b.url.includes(part) - a.url.includes(part)); };
  }, part);
  await first("/react/");
  assert.match((await tap("./?view=live&agent=t2")).focused, /\/react\//);
  await one.song("Sage");
  assert.match(classic.url(), /classic=1$/);
  await first("classic");
  assert.match((await tap("./?view=live&agent=t1")).focused, /classic=1/);
  await classic.waitForURL(/view=live&agent=t1/);
  assert.equal(one.at(), base + "?agent=t2");
  await one.context.close();
});
