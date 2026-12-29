// The built page with the real API behind it, and a pretend Herdr behind that.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { Readable } from "node:stream";
import { chromium } from "playwright";
import { changes, stage, uuid } from "../../../../tests/choir/singers/going-home/stage.js";
import { temporary } from "../../../../tests/tidy/temporary.js";
import { grantGate } from "../../grant.js";
import { homeApi } from "./api.js";

const host = "chorale.test", login = "owner";
const browser = await chromium.launch({ channel: "chrome" });
await mkdir("artifacts", { recursive: true });
after(() => browser.close());
const face = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#8deacb"/></svg>';

async function open(t, { width = 390, size, released = true, ...options } = {}) {
  const all = await stage(t, { callBack: true, ...options });
  await all.ready();
  if (released) await all.release();
  const { world, home } = all;
  world.grant = true;
  const api = homeApi({ host, login, granted: grantGate("1", { host, login }), home });
  const names = { t1: "June", t2: "Wren", t3: "Rowan" };
  const listed = () =>
    Object.values(world.records).map(({ address, status }) => ({
      address, name: names[address], face: null, status: status.state, where: "~ / 1", pinned: address === "t1", remote: false,
    }));
  const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  if (size) await page.addInitScript((px) => localStorage.setItem("choraleSize", px), String(size));
  await page.route("**/*", (route) => route.fulfill({ status: 404 }));
  await page.route("**/chorale/?*", async (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html") }),
  );
  await page.route("**/api/faces/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: face }));
  await page.route("**/api/agents", (route) => route.fulfill({ json: { agents: listed(), queue: { counts: world.counts ?? {}, unsent: [], problem: "" } } }));
  await page.route("**/api/agents/*", (route) => {
    const address = route.request().url().split("/").pop();
    return route.fulfill({
      json: {
        name: names[address], address, face: null, status: "done", key: "key", draftKey: "draft-" + address, photos: true, canSend: true, transcript: true,
        turns: [{ by: "Cami", text: "Tidy the song sheets" }, { by: names[address], text: "All tidy." }],
      },
    });
  });
  await page.route("**/api/home", async (route) => {
    if (world.down) return route.abort();
    const asked = route.request(), method = asked.method();
    const headers = {
      ...asked.headers(), host, "tailscale-user-login": login,
      ...(world.grant && { "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) }),
      ...(method === "POST" && { origin: "https://" + host }),
    };
    const answer = { status: 200, body: "" };
    const res = { writeHead: (code) => ((answer.status = code), res), end: (body = "") => void (answer.body = body) };
    await api(Object.assign(Readable.from(method === "POST" ? [asked.postData()] : []), { method, headers }), res);
    if (world.lose && method === "POST") return route.abort();
    await route.fulfill({ ...answer, contentType: "application/json" });
  });
  await page.goto(`https://${host}/chorale/?view=agents`);
  await page.locator(".agent").first().waitFor();
  const section = page.locator(".homeward"), button = (name) => page.getByRole("button", { name });
  const rows = () => page.locator(".agent b").allTextContents();
  // The page looks at once when it comes back into sight.
  const look = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  return { ...all, page, section, button, rows, look };
}

test("Cami sends a singer home and calls them back, and nothing closes", async (t) => {
  const { page, section, button, rows, world } = await open(t);
  await section.getByText("Work is over, and June agrees.").waitFor();
  assert.deepEqual(await rows(), ["June", "Wren", "Rowan"]);
  await button("Send home: Wren").tap();
  await section.getByText("Gone home · 1").waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".agent").length === 2);
  assert.deepEqual(await rows(), ["June", "Rowan"]);
  await section.locator("summary").tap();
  await section.getByText("Their terminal is still open on the Mac, at Songs / 2 (t2).").waitFor();
  await section.getByText("press Command Shift W").waitFor();
  await button("Call back: Wren").tap();
  await page.waitForFunction(() => document.querySelectorAll(".agent").length === 3);
  assert.equal(await section.isVisible(), false);
  assert.deepEqual(changes(world), []);
});

test("Someone whose terminal has closed is called back to their own conversation", async (t) => {
  const { act, close, page, section, button, world, look } = await open(t);
  await act("home");
  close("t2");
  await look();
  await section.getByText("Gone home · 1").waitFor();
  await section.locator("summary").tap();
  await section.getByText("Calling back opens their conversation again.").waitFor();
  assert.equal(await section.getByText("press Command Shift W").isVisible(), false, "there is nothing left to close");
  await button("Call back: Wren").tap();
  await page.waitForFunction(() => document.querySelector(".homeward").hidden);
  assert.deepEqual(changes(world).map((c) => c.at(-1)), [uuid(2)]);
});

test("With calling back off, the page shows the command for the Mac instead", async (t) => {
  const { act, close, section, button, look } = await open(t, { callBack: false });
  await act("home");
  close("t2");
  await look();
  await section.getByText("Gone home · 1").waitFor();
  await section.locator("summary").tap();
  await section.getByText("claude --resume " + uuid(2)).waitFor();
  assert.equal(await button("Call back: Wren").count(), 0);
});

test("There is no Send home until the lead agrees, and either way they can be kept", async (t) => {
  const { section, button } = await open(t, { released: false });
  await section.getByText("June hasn’t agreed yet.").waitFor();
  assert.equal(await button("Send home: Wren").count(), 0);
  await button("Keep here: Wren").tap();
  await section.waitFor({ state: "hidden" });
});

test("An unsent draft on this phone stops it before the Mac is asked", async (t) => {
  const { page, section, button, files } = await open(t);
  await page.locator(".agent", { hasText: "Wren" }).tap();
  await page.getByText("All tidy.").waitFor();
  await page.locator("textarea").fill("And the hymn numbers?");
  await page.locator("a.back").tap();
  await button("Send home: Wren").tap();
  await section.getByText("You have an unsent message to Wren.").waitFor();
  await page.reload();
  await button("Send home: Wren").tap();
  await section.getByText("You have an unsent message to Wren.").waitFor();
  assert.equal((await files()).length, 2);
});

test("A refusal gives its reason, and a lost answer isn't called a success", async (t) => {
  const { page, section, button, world, wren } = await open(t);
  world.queued.add("t2");
  await button("Send home: Wren").tap();
  await section.getByText("A message is waiting for them").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Going home");
  world.queued.clear();
  world.lose = true;
  await button("Send home: Wren").tap();
  await section.getByText("Not confirmed.").waitFor();
  assert.equal((await wren()).state, "home");
  await section.getByText("Gone home · 1").waitFor();
});

test("Someone who has gone home shows again as soon as they work or have a message waiting", async (t) => {
  const { page, act, world, look } = await open(t);
  await act("home");
  const count = async (n) => (await look(), page.waitForFunction((n) => document.querySelectorAll(".agent").length === n, n));
  await count(2);
  world.counts = { t2: { waiting: 1, aside: 0 } };
  await count(3);
  world.counts = {};
  await count(2);
  world.records.t2.status.state = "blocked";
  await count(3);
});

test("When the Mac can't say who went home, they are back on the list and can be opened", async (t) => {
  const { page, act, world, section, rows, look } = await open(t);
  await act("home");
  await look();
  await page.waitForFunction(() => document.querySelectorAll(".agent").length === 2);
  world.down = true;
  await look();
  await section.getByText("Can’t check this just now.").waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".agent").length === 3);
  assert.deepEqual(await rows(), ["June", "Wren", "Rowan"]);
  world.down = false;
  await look();
  await page.waitForFunction(() => document.querySelectorAll(".agent").length === 2);
  world.down = true;
  await look();
  await page.locator(".agent", { hasText: "Wren" }).tap();
  await page.getByText("All tidy.").waitFor();
});

test("Without the grant, or when the Mac can't say, there is nothing to press", async (t) => {
  const { page, section, rows, world, look } = await open(t);
  await section.waitFor();
  world.down = true;
  await look();
  await section.getByText("Can’t check this just now.").waitFor();
  assert.equal(await section.evaluate((el) => el.inert), true);
  world.down = false;
  world.grant = false;
  await look();
  await section.waitFor({ state: "hidden" });
  await page.reload();
  await page.locator(".agent").first().waitFor();
  assert.equal(await section.isVisible(), false);
  assert.deepEqual(await rows(), ["June", "Wren", "Rowan"]);
});

for (const [width, size] of [[390, 20], [320, 30]])
  test(`It fits at ${width} pixels with ${size} pixel text`, async (t) => {
    const { page, section, button, act, close, look } = await open(t, { width, size, callBack: false });
    const fits = async (name) => {
      assert.equal(await page.evaluate(() => document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth), true);
      for (const box of await section.locator("button:visible, a:visible, summary:visible").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON())))
        assert.ok(box.height >= 44 && box.left >= 0 && box.right <= width, JSON.stringify(box));
      await section.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `artifacts/homecoming-${name}-${width}.png` });
    };
    await button("Send home: Wren").waitFor();
    await fits("ready");
    await act("home");
    await look();
    await section.getByText("Gone home · 1").waitFor();
    await section.locator("summary").tap();
    await section.getByText("press Command Shift W").waitFor();
    await fits("home");
    close("t2");
    await look();
    await section.locator("code").waitFor();
    await fits("gone");
  });

test("The real server asks for the grant, and has nothing to show without its records", async (t) => {
  const home = temporary("homecoming-server"), pin = join(home, "pin.json");
  await writeFile(pin, JSON.stringify({ host, login, session: uuid(1) }));
  const server = spawn(process.execPath, [fileURLToPath(new URL("../../../phone-server.js", import.meta.url))], {
    env: {
      HOME: home, HERDR_APP_HOME: home, CHORALE_ROOM: join(home, "room"), CHORALE_PIN: pin, CHORALE_PORT: "0",
      CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami"), CHORALE_QUEUE: join(home, "queue"),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  t.after(() => server.kill());
  const [port] = await once(server, "message");
  const caps = JSON.stringify({ "chorale.local/cap/access": [{ access: true }] });
  const ask = (method, granted, body) =>
    new Promise((done, fail) => {
      const headers = {
        host, "tailscale-user-login": login, origin: "https://" + host, "x-chorale": "1", "content-type": "application/json",
        ...(granted && { "tailscale-app-capabilities": caps }),
      };
      request({ port, host: "127.0.0.1", path: "/chorale/api/home", method, headers }, (res) => done(res.resume().statusCode)).on("error", fail).end(body);
    });
  assert.equal(await ask("GET", false), 403, "Even where the rest of the server isn't gated");
  assert.equal(await ask("POST", false, "{}"), 403);
  assert.equal(await ask("POST", true, "{}"), 400);
  assert.equal(await ask("GET", true), 503);
});
