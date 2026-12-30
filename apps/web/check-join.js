// The Green Room, Projects and conversations as one built app, over the server's own route and the phone's own handlers.
// The room, its key, the projects, the margins and the singers are all made up, in a temporary folder. Nothing is sent.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { projectsApi } from "../../return/index/api.js";
import { marginStore } from "../../return/margins/store.js";
import { ownApi } from "../../return/own/api.js";
import { roomApi, roomReactApi } from "../../scripts/phone-api.js";
import { marginsApi } from "../../scripts/phone/answers/margins.js";
import { policy, reactRoute } from "../../scripts/phone/answers/react.js";
import { grantGate } from "../../scripts/phone/grant.js";
import { roomNotes, roomPost, roomReact } from "../../scripts/phone/room.js";
import { newestNotes, noteIds, writeNote } from "../../shared/choir/room/store.js";

const client = fileURLToPath(new URL("dist/client/", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "react-join-"));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const face = "api/faces/251100-claude-working-603995.svg";
const base = "/chorale/react/";
const project = (id, title, said) => ({
  id, title, state: "under way", mark: "aaaa", updated: "2026-12-20", stopped: said, changed: "The whistle came.", returnLabel: "Read about it",
  source: "Revisions: 12ab.", ideas: [], passages: [],
});
let server, browser, origin, world, rooms = 0;

// A project nobody knows is looked for in the private selection too, so that is pointed at nothing.
process.env.CHORALE_SHELF = join(temp, "no-such-shelf");

before(async () => {
  server = createServer(async (req, res) => {
    const path = req.url.split("?")[0], part = path.slice((base + "api/").length), key = `${req.method} ${part}`;
    if (path.startsWith(base + "api/")) {
      world.asked.push(key);
      if (world.fail[key]) return res.writeHead(world.fail[key]).end();
      if (world.down) return req.socket.destroy();
      if (part === "talk/usage" && world.plans) return world.allow ? res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(world.plans)) : res.writeHead(403).end();
      const one = /^talk\/agents\/(\w+)$/.exec(part)?.[1], singer = world.singers.find(({ address }) => address === one);
      if (singer) return world.allow ? res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        name: singer.name, status: "idle", transcript: true, face, key: "k", draftKey: "draft-" + one, canSend: true, canQueue: false, readOnly: false, terminalOnly: false, stopped: false, photos: true, queue: null, left: null,
        turns: [{ id: "a/0", by: singer.name, text: `The invented song of ${singer.name}.` }],
      })) : res.writeHead(403).end();
      Object.assign(req.headers, { "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": world.allow ? [{ access: true }] : [] }) });
      if (req.headers.origin === origin) req.headers.origin = origin.replace("http:", "https:");
      const hold = world.hold[key], end = res.end.bind(res);
      if (hold) res.end = (...sent) => void hold.then(() => end(...sent));
      return world.route(req, res);
    }
    if (!path.startsWith(base)) return res.writeHead(404).end();
    try {
      const page = !extname(path), body = readFileSync(join(client, page ? "index.html" : normalize(path.slice(base.length))));
      const rules = page ? { "Content-Security-Policy": policy(req.headers.host, body.toString()).replaceAll("https://", "http://") } : {};
      res.writeHead(200, { "Content-Type": types[page ? ".html" : extname(path)] ?? "application/octet-stream", ...rules }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(temp, { recursive: true, force: true });
});

const started = Date.now() - 3 * 3600000, idOf = (n) => `${started + n}-${String(n).padStart(12, "0")}`;
const add = (n) => writeNote(world.folder, {
  v: 1, id: idOf(n), at: started + n, text: `PRIVATE-NOTE ${n}. The lantern song is in the folder.`, to: null, project: null, links: [],
  author: { name: n % 2 ? "Rowan" : "Gable", face: null, app: "codex", session: "made-up-" + (n % 2), verified: true },
});
beforeEach(async () => {
  const at = join(temp, String(++rooms));
  mkdirSync(at);
  const folder = join(at, "room"), keyPaths = { keyPath: join(at, "cami.key"), pubPath: join(at, "cami.pub") };
  const host = origin.slice(7), granted = grantGate("1", { host, login: "owner" }), guard = { host, login: "owner", granted };
  world = {
    folder, asked: [], allow: true, down: false, fail: {}, hold: {},
    singers: ["Wren", "Sage"].map((name, i) => ({ address: `t${i + 1}`, name, face, app: "claude", status: "working" })),
  };
  world.route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: client, CHORALE_REACT_SEND: "1" }, host, warn() {}, granted,
    singers: { list: async () => world.singers },
    talk: {
      room: roomApi({ ...guard, notes: roomNotes(folder, keyPaths), post: roomPost({ folder, keyPaths }) }), roomReact: roomReactApi({ ...guard, react: roomReact({ folder, keyPaths }) }),
      projects: projectsApi({ granted, read: async () => JSON.stringify({ version: 1, projects: [project("chorale-lantern", "The lantern", "PRIVATE-OURS")] }) }),
      shelf: ownApi({ granted, read: async () => JSON.stringify({ projects: [project("pretend-kettle", "The kettle", "PRIVATE-KETTLE")], unread: 0 }) }),
      margins: marginsApi({ ...guard, store: marginStore(join(at, "margins")) }),
    },
  });
  for (let n = 0; n < 30; n++) await add(n);
});

async function open(at, { width = 390, height = 740, size = 20, setup } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: "reduce" });
  await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  if (setup) await setup(page);
  await page.goto(origin + base + at);
  const bar = page.getByRole("navigation", { name: "Main" });
  return {
    page, note: (n) => page.locator(`article[data-id="${idOf(n)}"]`), box: page.getByRole("textbox", { name: "Note for the Green Room" }),
    notes: page.getByLabel("Green Room notes"), kettle: page.getByText("The kettle", { exact: true }).first(),
    async to(name) {
      await bar.getByRole("link", { name }).click();
      await page.getByRole("heading", { level: 1, name: name === "Singers" ? "Chorale" : name }).waitFor();
    },
    /** From here on, counts every time a private word is on the page, however briefly. */
    watch: () => page.evaluate(() => {
      const look = () => /PRIVATE/.test(document.body.textContent) && window.seen++;
      window.seen = 0;
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
      look();
    }),
    seen: () => page.evaluate(() => window.seen),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const refusedRoom = (page) => page.getByRole("alert").filter({ hasText: "isn’t allowed in the Green Room" }).waitFor();
const refusedShelf = (page) => page.getByText("This device isn’t allowed to read your projects.").waitFor();
const words = async () => (await newestNotes(world.folder, await noteIds(world.folder), { most: 99 })).notes.map(({ text }) => text);

test("an unsent note and a thought both last while she moves between the places, and one post is one note", async () => {
  const { page, note, box, to, kettle, close } = await open("room");
  await note(29).waitFor();
  await box.fill("Half a note.");
  await to("Projects");
  await kettle.waitFor();
  const thought = page.locator("main textarea").last();
  await thought.fill("Half a thought.");
  await to("Singers");
  await to("Green Room");
  await note(29).waitFor();
  assert.equal(await box.inputValue(), "Half a note.");
  await to("Projects");
  assert.equal(await thought.inputValue(), "Half a thought.");
  await to("Green Room");
  await page.getByRole("button", { name: "Post note" }).click();
  await page.getByRole("status").filter({ hasText: "Posted." }).waitFor();
  assert.equal((await words()).filter((one) => one === "Half a note.").length, 1);
  assert.deepEqual(world.asked.filter((one) => one.startsWith("POST")), ["POST room"]);
  await close();
});

test("a singer opened from the Green Room leads back to it, by name and to the same place", async () => {
  const { page, note, notes, close } = await open("room");
  await note(29).waitFor();
  await page.waitForTimeout(300);
  await notes.evaluate((el) => (el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -10 })), (el.scrollTop = 900)));
  await page.waitForTimeout(100);
  const top = () => note(8).evaluate((el) => el.getBoundingClientRect().top), was = await top();
  await page.getByRole("link", { name: "Wren" }).click();
  await page.getByText("The invented song of Wren.").waitFor();
  assert.equal(await page.getByRole("button", { name: "All singers" }).count(), 0);
  await page.getByRole("button", { name: "Green Room", exact: true }).click();
  await note(8).waitFor();
  await page.waitForTimeout(400);
  assert.ok(Math.abs((await top()) - was) < 3, `moved ${(await top()) - was}`);
  await close();
});

test("the Green Room opens by its address, and Back and Forward go through the places in turn", async () => {
  const { page, note, kettle, to, close } = await open("room");
  await note(29).waitFor();
  const here = async () => [new URL(page.url()).pathname.slice(base.length), await page.title(), await page.getByRole("navigation", { name: "Main" }).locator("[aria-current=page]").innerText()];
  const room = ["room", "Green Room · Chorale", "Green Room"];
  assert.deepEqual([await here(), await page.evaluate(() => document.activeElement.tagName)], [room, "BODY"]);
  await to("Projects");
  await kettle.waitFor();
  await page.goBack();
  await note(29).waitFor();
  assert.deepEqual(await here(), room);
  await page.getByRole("link", { name: "Wren" }).click();
  await page.getByText("The invented song of Wren.").waitFor();
  await page.goBack();
  await note(29).waitFor();
  assert.deepEqual(await here(), room);
  await page.goForward();
  await page.getByText("The invented song of Wren.").waitFor();
  await page.reload();
  await page.getByText("The invented song of Wren.").waitFor();
  await page.goBack();
  await note(29).waitFor();
  await close();
});

for (const size of [20, 30])
  test(`with the keyboard up at ${size} px, the room's box has the page to itself, and the frame returns after posting`, async () => {
    const { page, note, box, close } = await open("room", { width: 320, height: 640, size });
    await note(29).waitFor();
    // A phone's keyboard takes the bottom of the page and leaves the window as it was.
    const keyboard = (left) => page.evaluate((left) => {
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => left });
      visualViewport.dispatchEvent(new Event("resize"));
    }, left);
    await box.click();
    await keyboard(330);
    const bar = page.getByRole("navigation", { name: "Main" }), header = page.getByRole("banner"), cast = page.getByLabel("Working now");
    await bar.waitFor({ state: "detached" });
    assert.deepEqual([await header.isVisible(), await cast.count()], [false, 0]);
    await box.fill("A note long enough to make the box as tall as it goes, and then a little more again.");
    const send = page.getByRole("button", { name: "Post note" });
    const facts = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      return { send: box(document.querySelector("form button[type=submit]")).bottom <= 330, box: box(document.querySelector("form textarea")).top >= 0, notes: box(document.querySelector("[aria-label='Green Room notes']")).height >= 40, wide: document.documentElement.scrollWidth > innerWidth };
    });
    assert.deepEqual(facts, { send: true, box: true, notes: true, wide: false });
    await send.click();
    await page.getByRole("status").filter({ hasText: "Posted." }).waitFor();
    await keyboard(640);
    await bar.waitFor();
    assert.deepEqual([await header.isVisible(), await cast.isVisible(), await box.inputValue()], [true, true, ""]);
    assert.equal((await words()).length, 31);
    await close();
  });

for (const [from, other] of [["Green Room", "Projects"], ["Projects", "Green Room"]])
  test(`access refused in ${from} shows nothing private there, in ${other}, or once the Mac is out of reach`, async () => {
    const start = from === "Projects" ? "projects" : "room", refused = { Projects: refusedShelf, "Green Room": refusedRoom };
    const { page, to, note, kettle, watch, seen, close } = await open(start === "room" ? "projects" : "room");
    // Both have been read once, so either could have been kept.
    await (start === "room" ? kettle : note(29)).waitFor();
    await to(from);
    await (start === "room" ? note(29) : kettle).waitFor();
    world.allow = false;
    if (start === "projects") {
      await to("Singers");
      await page.getByRole("alert").first().waitFor();
      await watch();
      await to(from);
    }
    await refused[from](page);
    await watch();
    await to(other);
    await refused[other](page);
    world.down = true;
    for (const name of [from, other, "Singers", from]) {
      await to(name);
      await page.waitForTimeout(300);
    }
    await page.goBack();
    await page.goBack();
    await page.waitForTimeout(300);
    assert.equal(await seen(), 0);
    assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("PRIVATE")), false);
    await close();
  });

for (const [what, key, act] of [
  ["a post", "POST room", async ({ page, box }) => (await box.fill("Hers."), page.getByRole("button", { name: "Post note" }).click())],
  ["a reaction", "POST room/react", async ({ page, note }) => (await note(29).getByRole("button", { name: /^React/ }).click(), page.getByRole("button", { name: "Thank you" }).click())],
  ["the singers", "GET talk/agents", async () => {}],
])
  test(`${what} refused in the Green Room takes its notes away, even when the next look can't reach the Mac`, async () => {
    const all = await open("room"), { page, note, watch, seen, box, close } = all;
    await note(29).waitFor();
    world.fail[key] = 403;
    world.down = true;
    await act(all);
    await page.waitForFunction(() => !document.querySelector("article"), null, { timeout: 9000 });
    await watch();
    await page.getByRole("alert").filter({ hasText: "Can’t reach the Green Room." }).waitFor();
    assert.equal(await seen(), 0);
    world.fail = {};
    world.down = false;
    await note(29).waitFor();
    if (key === "POST room") assert.equal(await box.inputValue(), "Hers.");
    await close();
  });

test("private projects go at once when access is refused, even with a finger still down", async () => {
  const { page, kettle, close } = await open("projects");
  await kettle.waitFor();
  await page.getByRole("heading", { level: 1 }).hover();
  await page.mouse.down();
  world.allow = false;
  world.asked.length = 0;
  // Coming back to the page looks again.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  for (let i = 0; i < 50 && !world.asked.includes("GET projects"); i++) await page.waitForTimeout(20);
  assert.ok(world.asked.includes("GET projects"));
  await page.waitForTimeout(300);
  assert.equal(await page.getByText("The kettle").count(), 0);
  await page.mouse.up();
  await refusedShelf(page);
  await close();
});

test("notes already on their way when access is refused don't land after it", async () => {
  const { page, note, watch, seen, close } = await open("room");
  await note(29).waitFor();
  let go;
  world.hold["GET room"] = new Promise((done) => (go = done));
  const before = world.asked.length;
  while (!world.asked.slice(before).includes("GET room")) await page.waitForTimeout(50);
  world.hold = {};
  world.allow = false;
  await page.waitForFunction(() => !document.querySelector("article"), null, { timeout: 9000 });
  await watch();
  go();
  await refusedRoom(page);
  await page.waitForTimeout(500);
  assert.equal(await seen(), 0);
  await close();
});

for (const [width, size] of [[320, 30], [390, 20]])
  test(`moving through all three keeps the bar in place and passes axe at ${width} wide, ${size} px`, async () => {
    const { page, to, note, kettle, close } = await open("room", { width, size, height: 640 });
    await note(29).waitFor();
    for (const [name, there] of [["Projects", kettle], ["Singers", page.getByRole("list", { name: "Singers" })], ["Green Room", note(29)]]) {
      await to(name);
      await there.waitFor();
      const facts = await page.evaluate(() => {
        const main = document.querySelector("main"), bar = document.querySelector("nav").getBoundingClientRect();
        return { wide: document.documentElement.scrollWidth > innerWidth, bar: Math.abs(bar.bottom - innerHeight) <= 1, under: main.scrollHeight > main.clientHeight + 1 };
      });
      assert.deepEqual(facts, { wide: false, bar: true, under: false }, name);
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0].html]), [], name);
    }
    await close();
  });

test("a new build offers a reload and leaves a Green Room draft alone", async () => {
  const { page, box, close } = await open("room", { width: 320, size: 30 });
  await box.fill("An unfinished thought");
  await box.blur();
  assert.equal(await page.locator('link[rel="manifest"]').getAttribute("href"), "/chorale/manifest.webmanifest");
  await page.route("**/api/version", (request) => request.fulfill({ json: "0000000000000000" }));

  const settings = page.getByRole("button", { name: "Settings" });
  await settings.click();
  const reload = page.getByRole("button", { name: "New version · Reload" });
  await reload.waitFor();
  assert.equal(await box.inputValue(), "An unfinished thought");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await box.waitFor();
  assert.equal(await box.inputValue(), "An unfinished thought");
  await close();
});

const stubPush = (page, { status = 403, holdPost } = {}) => {
  const keyBase64 = btoa(String.fromCharCode(4, 1, 2, 3));
  return Promise.all([
    page.addInitScript(() => {
      Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
      Object.defineProperty(window, "Notification", {
        value: { permission: "granted", requestPermission: async () => "granted" },
        configurable: true,
      });
      Object.defineProperty(window, "PushManager", { value: function PushManager() {}, configurable: true });
      const sub = {
        endpoint: "https://push.invalid/1",
        options: { applicationServerKey: null },
        toJSON: () => ({ endpoint: "https://push.invalid/1", keys: { p256dh: "k", auth: "a" } }),
        unsubscribe: async () => true,
      };
      Object.defineProperty(navigator, "serviceWorker", {
        value: { getRegistration: async () => ({ update: async () => {}, pushManager: { getSubscription: async () => sub, subscribe: async () => sub } }), addEventListener() {} },
        configurable: true,
      });
    }),
    page.route("**/chorale/react/api/push", async (route) => {
      if (route.request().method() === "GET") {
        if (!holdPost && status !== 200) return route.fulfill({ status, body: "" });
        return route.fulfill({ json: { publicKey: keyBase64 } });
      }
      const body = route.request().postDataJSON();
      if (!body.choices) {
        return route.fulfill({ json: { ok: true, choices: { needs: true, finishes: true, quiet: null } } });
      }
      if (holdPost) await holdPost;
      return route.fulfill({ status, body: "" });
    }),
  ]);
};

test("a 403 from api/push in Settings clears private projects right away, even if the next look can't reach the Mac", async () => {
  const { page, kettle, close } = await open("projects", { setup: (p) => stubPush(p, { status: 403 }) });
  await kettle.waitFor();
  world.fail = { "GET projects": 502, "GET shelf": 502 };
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("alert").filter({ hasText: "This device isn’t allowed to manage alerts." }).waitFor();
  await page.getByText("The kettle").waitFor({ state: "detached" });
  assert.equal(/PRIVATE/.test(await page.locator("main").innerText()), false);
  await close();
});

test("a 403 from api/push after closing Settings still clears private projects right away", async () => {
  let release;
  const holdPost = new Promise((done) => (release = done));
  const { page, kettle, close } = await open("projects", { setup: (p) => stubPush(p, { status: 403, holdPost }) });
  await kettle.waitFor();
  const settingsButton = page.getByRole("button", { name: "Settings" });
  await settingsButton.click();
  await page.getByRole("checkbox", { name: "When a singer needs me" }).click();
  await settingsButton.click();
  assert.equal((await page.getByText("The kettle").count()) > 0, true);
  world.fail = { "GET projects": 502, "GET shelf": 502 };
  release();
  await page.getByText("The kettle").waitFor({ state: "detached" });
  assert.equal(/PRIVATE/.test(await page.locator("main").innerText()), false);
  await close();
});

test("a 403 from api/push in Settings clears the singers list right away", async () => {
  const { page, close } = await open("", { setup: (p) => stubPush(p, { status: 403 }) });
  await page.getByRole("list", { name: "Singers" }).waitFor();
  world.fail = { "GET talk/agents": 502 };
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("alert").filter({ hasText: "This device isn’t allowed to manage alerts." }).waitFor();
  await page.getByRole("list", { name: "Singers" }).waitFor({ state: "detached" });
  await close();
});

test("a 403 from api/push after closing Settings clears usage and singers even when the Mac drops off", async () => {
  let release;
  const holdPost = new Promise((done) => (release = done));
  const { page, close } = await open("", { setup: (p) => stubPush(p, { status: 403, holdPost }) });
  world.plans = { plans: [{ name: "Codex", limits: [{ name: "Week", used: 10, resetsAt: null, minutes: 10080, at: Date.now() }] }] };
  await page.locator("summary").filter({ hasText: "Usage · Codex 90% left" }).waitFor();
  await page.getByRole("list", { name: "Singers" }).waitFor();
  const settingsButton = page.getByRole("button", { name: "Settings" });
  await settingsButton.click();
  await page.getByRole("checkbox", { name: "When a singer needs me" }).click();
  await settingsButton.click();
  world.down = true;
  release();
  await page.locator("summary").filter({ hasText: "Usage" }).waitFor({ state: "detached" });
  await page.getByRole("list", { name: "Singers" }).waitFor({ state: "detached" });
  assert.equal(/Codex/.test(await page.locator("main").innerText()), false);
  await close();
});

test("a 403 from api/push after closing Settings clears an open conversation even when the Mac drops off", async () => {
  let release;
  const holdPost = new Promise((done) => (release = done));
  const { page, close } = await open("?agent=t1", { setup: (p) => stubPush(p, { status: 403, holdPost }) });
  await page.getByText("The invented song of Wren.").waitFor();
  const settingsButton = page.getByRole("button", { name: "Settings" });
  await settingsButton.click();
  await page.getByRole("checkbox", { name: "When a singer needs me" }).click();
  await settingsButton.click();
  world.down = true;
  release();
  await page.getByText("The invented song of Wren.").waitFor({ state: "detached" });
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Mac. Trying again." }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(/invented song/.test(await page.locator("main").innerText()), false);
  await close();
});

test("Reload waits for a memory-only passing thought after navigation, until it is cleared", async () => {
  const { page, kettle, to, close } = await open("projects", {
    setup: (p) =>
      Promise.all([
        p.addInitScript(() => {
          const orig = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (this === window.localStorage) throw new DOMException("blocked", "SecurityError");
            return orig.call(this, key, value);
          };
        }),
        p.route("**/api/version", (request) => request.fulfill({ json: "0000000000000000" })),
      ]),
  });
  await kettle.waitFor();
  const box = page.getByRole("textbox", { name: "Your thought" });
  await box.fill("A memory thought");
  await page.getByRole("status").filter({ hasText: "This browser won’t save it, so it goes when you reload or close the page." }).waitFor();
  await to("Singers");
  let loads = 0;
  page.on("load", () => loads++);
  const settings = page.getByRole("button", { name: "Settings" });
  await settings.click();
  const reload = page.getByRole("button", { name: "New version · Reload" });
  await reload.waitFor();
  await reload.click();
  await page.getByRole("status").filter({ hasText: "A draft or thought couldn’t be saved. Copy it and clear it before reloading." }).waitFor();
  assert.equal(loads, 0);
  await settings.click();
  await to("Projects");
  await page.getByRole("button", { name: "Keep this thought" }).click();
  await to("Green Room");
  await settings.click();
  await reload.click();
  await page.getByRole("status").filter({ hasText: "A draft or thought couldn’t be saved. Copy it and clear it before reloading." }).waitFor();
  assert.equal(loads, 0);
  await settings.click();
  await to("Projects");
  await page.getByRole("button", { name: "Remove: A memory thought" }).click();
  await to("Singers");
  await settings.click();
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await close();
});

test("a margin draft warns when storage is blocked and guards Reload after navigation, until cleared", async () => {
  const { page, kettle, to, close } = await open("projects", {
    setup: (p) =>
      Promise.all([
        p.addInitScript(() => {
          const orig = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (this === window.sessionStorage) throw new DOMException("blocked", "SecurityError");
            return orig.call(this, key, value);
          };
        }),
        p.route("**/api/version", (request) => request.fulfill({ json: "0000000000000000" })),
      ]),
  });
  await kettle.waitFor();
  await kettle.click();
  await page.getByText("In the margin").click();
  const box = page.getByRole("textbox", { name: "Leave a note for the next singer" });
  await box.fill("A margin draft");
  const warning = "This browser won’t save your draft, so it goes when you reload or close the page.";
  await page.getByRole("status").filter({ hasText: warning }).waitFor();
  await to("Singers");
  let loads = 0;
  page.on("load", () => loads++);
  const settings = page.getByRole("button", { name: "Settings" });
  await settings.click();
  const reload = page.getByRole("button", { name: "New version · Reload" });
  await reload.waitFor();
  await reload.click();
  await page.getByRole("status").filter({ hasText: "A draft or thought couldn’t be saved. Copy it and clear it before reloading." }).waitFor();
  assert.equal(loads, 0);
  await settings.click();
  await to("Projects");
  await kettle.click();
  await page.getByText("In the margin").click();
  assert.equal(await box.inputValue(), "A margin draft");
  await page.getByRole("status").filter({ hasText: warning }).waitFor();
  await box.fill("");
  assert.equal((await page.getByRole("status").filter({ hasText: warning }).count()), 0);
  await settings.click();
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await close();
});
