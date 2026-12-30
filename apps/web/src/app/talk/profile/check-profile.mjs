// The profile and the usage row in a real browser, reading through the server's own route from invented singers.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import * as engines from "playwright";
import { build } from "vite";
import { reactRoute } from "../../../../../../scripts/phone/answers/react.js";
import { resumeCommand } from "../../../../../../shared/choir/people.js";
import { grantGate } from "../../../../../../scripts/phone/grant.js";

const web = fileURLToPath(new URL("../../../..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "react-profile-"));
const shots = process.env.PROFILE_SHOTS;
const base = "/chorale/react/";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const minute = 60000;
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const face = "api/faces/251100-claude-working-603995.svg";
let server, browser, origin, world;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,"><link rel="stylesheet" href="${base}part.css"><title>Profile and usage check</title></head>
<body><div id="root"></div><script type="module" src="${base}part.js"></script></body></html>`;

before(async () => {
  const release = join(temp, "release");
  await build({
    root: web, configFile: false, base, logLevel: "error",
    plugins: [react(), tailwindcss()],
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: { "@": join(web, "src") } },
    build: { outDir: release, emptyOutDir: true, lib: { entry: join(web, "src/app/talk/profile/check-harness.tsx"), formats: ["es"], fileName: () => "part.js", cssFileName: "part" } },
  });
  writeFileSync(join(release, "index.html"), page);
  let route;
  server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path.startsWith(base + "api/")) {
      world.asked.push(path.slice(base.length));
      // Access is what it was when the look was asked for.
      const { allow } = world;
      if (world.wait) await new Promise((done) => setTimeout(done, world.wait));
      if (world.down) return req.socket.destroy();
      Object.assign(req.headers, { "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": allow ? [{ access: true }] : [] }) });
      return route(req, res);
    }
    const file = path === base ? "index.html" : path.slice(base.length);
    try {
      res.writeHead(200, { "Content-Type": types[extname(file)] }).end(readFileSync(join(release, file)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${server.address().port}`;
  origin = `http://${host}`;
  route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: release, CHORALE_REACT_SEND: "1" }, host, warn() {},
    granted: grantGate("1", { host, login: "owner" }),
    singers: { about: async (address) => (address === "t9" ? world.singer : null), conversation: async () => world.open },
    talk: { isPrivate: async (session) => world.closed.includes(session) }, usage: async () => world.plans,
  });
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(temp, { recursive: true, force: true });
});
beforeEach(() => {
  const at = Date.now();
  world = {
    asked: [], allow: true, down: false, closed: [],
    open: { command: resumeCommand("claude-code", id(3), "/made-up/kept in/a folder"), session: id(3), earlier: [id(1), id(2)], folders: ["/made-up/kept in/a folder", "/made-up/kept-on-the-mac"] },
    singer: {
      address: "t9", name: "Invented Wren", face, app: "codex", status: "blocked", where: "Songs / 4", remote: false,
      chosen: {
        terms: { gender: "Neutral", pronouns: "ze/zir <b>or</b> name only, whichever comes to hand first" },
        story: { about: "I count rests out loud.\nEven the long ones.", keepsake: "<img src=x onerror=alert(1)>", memories: ["The night the pitch pipe rolled under the organ", "Incomprehensibilities".repeat(6)] },
      },
    },
    plans: [
      { app: "claude", name: "Claude", limits: [
        { name: "5 hours", used: 85, resetsAt: at + 60 * minute, minutes: 300, at: at - 5 * minute },
        { name: "Week", used: 30, resetsAt: at - minute, minutes: 10080, at: at - 5 * minute }] },
      { app: "codex", name: "Codex", limits: [] },
    ],
  };
});

async function open(part, { width = 390, size = 20 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await page.goto(`${origin}${base}?part=${part}&size=${size}`);
  return { page, context, errors };
}
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const passes = async (page) => assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
const shoot = (page, name) => shots && page.screenshot({ path: join(shots, name + ".png"), fullPage: true });

for (const width of [320, 390])
  for (const size of [20, 30])
    test(`both fit and pass axe at ${width} pixels with ${size} pixel text`, async () => {
      const profile = await open("profile", { width, size });
      await profile.page.getByText("I count rests out loud.").waitFor();
      assert.deepEqual(await profile.page.evaluate(() => [...document.querySelectorAll("article *")].filter((el) => el.getBoundingClientRect().right > innerWidth).map((el) => el.outerHTML.slice(0, 200))), []);
      assert.equal(await fits(profile.page), true);
      await passes(profile.page);
      await shoot(profile.page, `profile-${width}-${size}`);
      const usage = await open("usage", { width, size });
      const row = usage.page.locator("summary");
      await row.waitFor();
      await passes(usage.page);
      assert.ok((await row.boundingBox()).height >= 44);
      await shoot(usage.page, `usage-closed-${width}-${size}`);
      await row.tap();
      await usage.page.getByText("Not known yet.").waitFor();
      assert.equal(await fits(usage.page), true);
      await passes(usage.page);
      await shoot(usage.page, `usage-${width}-${size}`);
      assert.deepEqual([profile.errors, usage.errors], [[], []]);
      await profile.context.close();
      await usage.context.close();
    });

test("a profile shows the singer's words as written, never as markup, and takes focus on its heading", async () => {
  const { page, context } = await open("profile");
  await page.getByText("ze/zir <b>or</b> name only").waitFor();
  assert.equal(await page.locator("article b, article img[src=x]").count(), 0);
  const heading = page.getByRole("heading", { level: 1 });
  assert.equal(await heading.innerText(), "Invented Wren");
  // The check page focuses it at once, before the Mac has answered.
  assert.equal(await heading.evaluate((el) => el === document.activeElement), true);
  assert.deepEqual(await page.locator("dt, dd").allInnerTexts(), ["Grammatical gender", "Neutral", "Program", "Codex", "Status", "Waiting", "Runs in", "Songs / 4", "Session", id(3)]);
  assert.deepEqual(world.asked, ["api/talk/agents/t9/profile"]);
  assert.equal((await page.content()).includes("kept-on-the-mac"), false);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await context.close();
});

test("a profile follows a change, and leaves blank parts out", async () => {
  const { page, context } = await open("profile");
  await page.getByText("Keepsake").waitFor();
  world.singer = { ...world.singer, stopped: true, chosen: null };
  await page.clock.runFor(6000);
  await page.getByText("Out of usage").waitFor();
  assert.deepEqual(await page.getByRole("heading").allInnerTexts(), ["Invented Wren", "Details", "Resume", "Earlier conversations"]);
  assert.equal(await page.getByText("ze/zir").count(), 0);
  await context.close();
});

test("the way to resume is copied as written, with the conversations before it", async () => {
  const { page, context } = await open("profile");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => void (window.copied = words) } }));
  await page.getByRole("heading", { name: "Resume" }).waitFor();
  await page.getByText("Use this on the Mac only once their terminal has closed").waitFor();
  assert.equal(await page.locator("article code").innerText(), world.open.command);
  assert.deepEqual(await page.getByRole("listitem").filter({ hasText: "00000000-" }).allInnerTexts(), [id(1), id(2)]);
  const copy = page.getByRole("button", { name: "Copy the command" });
  assert.ok((await copy.boundingBox()).height >= 44);
  await copy.tap();
  assert.equal(await page.evaluate(() => window.copied), world.open.command);
  assert.ok(world.asked.every((path) => path === "api/talk/agents/t9/profile"));
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.equal(page.url().includes(id(3)), false);
  await context.close();
});

test("the command, session and earlier conversations go as soon as the Mac isn't sure, and come back with it", async () => {
  const none = async (page) => assert.doesNotMatch(await page.locator("article").innerText(), /00000000-|--resume|Songs|made-up/);
  const { page, context } = await open("profile");
  const known = world.open, command = page.locator("article code");
  await command.waitFor();
  world.open = null;
  await page.clock.runFor(6000);
  await page.getByText("The Mac can’t tell right now which conversation is open here.").waitFor();
  await none(page);
  world.open = known;
  await page.clock.runFor(6000);
  await command.waitFor();
  world.closed = [id(3)];
  await page.clock.runFor(6000);
  await page.getByText("This conversation is private").waitFor();
  await none(page);
  world.closed = [];
  await page.clock.runFor(6000);
  await command.waitFor();
  // What was true before the Mac stopped answering may not be now. The words they chose still are.
  world.down = true;
  await page.clock.runFor(6000);
  await page.getByText("The Mac can’t be asked just now, so no command is shown.").waitFor();
  await none(page);
  assert.equal(await page.getByText("Neutral").count(), 1);
  world.down = false;
  await page.clock.runFor(6000);
  await command.waitFor();
  await context.close();
});

test("a singer on another Mac has no resume details, and an earlier private conversation isn't listed", async () => {
  world.closed = [id(1)];
  const near = await open("profile");
  await near.page.getByText(id(2)).waitFor();
  assert.equal(await near.page.getByText(id(1)).count(), 0);
  await near.context.close();
  world.singer = { ...world.singer, remote: true };
  const { page, context } = await open("profile");
  await page.getByText("can only be seen in its own terminal").waitFor();
  assert.doesNotMatch(await page.locator("article").innerText(), /00000000-|--resume|Songs|made-up/);
  await context.close();
});

test("a refusal met elsewhere takes the resume details away at once, even from an answer on its way", async () => {
  const { page, context } = await open("profile");
  await page.locator("article code").waitFor();
  // The next look is on its way, allowed when it was asked, as something else on the page is refused.
  world.wait = 1500;
  const before = world.asked.length;
  await page.clock.runFor(5100);
  for (let i = 0; i < 40 && world.asked.length === before; i++) await page.waitForTimeout(25);
  world.allow = false;
  const late = page.waitForResponse((answer) => answer.status() === 200).catch(() => null);
  await page.evaluate(() => window.refuseElsewhere());
  await page.waitForTimeout(100);
  assert.doesNotMatch(await page.locator("article").innerText(), /00000000-|Neutral/, "gone at once");
  await Promise.race([late, page.waitForTimeout(2000)]);
  await page.waitForTimeout(100);
  assert.doesNotMatch(await page.locator("article").innerText(), /00000000-|Neutral/, "an old answer doesn't bring it back");
  await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor();
  assert.equal(await page.getByText("Neutral").count(), 0);
  world.allow = true;
  world.wait = 0;
  await page.clock.runFor(6000);
  await page.locator("article code").waitFor();
  await context.close();
});

test("a dropped connection keeps the profile, and a refusal or a departed singer takes it away", async () => {
  for (const [change, words, kept] of [
    [() => (world.down = true), "Can’t reach the Mac. Trying again.", 1],
    [() => (world.allow = false), "This device isn’t allowed to read conversations.", 0],
    [() => (world.singer = null), "That singer has gone.", 0],
  ]) {
    world.down = false;
    world.allow = true;
    const { page, context } = await open("profile");
    await page.getByText("Neutral").waitFor();
    change();
    await page.clock.runFor(6000);
    await page.getByRole("alert").filter({ hasText: words }).waitFor();
    assert.equal(await page.getByText("Neutral").count(), kept, words);
    await context.close();
  }
});

test("the usage row names the tightest limit, and opens and closes from the keyboard", async () => {
  const { page, context } = await open("usage");
  const row = page.locator("summary");
  await row.waitFor();
  assert.equal(await row.innerText(), "Usage · Claude 15% left");
  assert.equal(await page.getByText("5 hours").isVisible(), false);
  await page.keyboard.press("Tab");
  assert.equal(await row.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await page.getByText("5 hours").waitFor();
  await page.getByText(/^15% left, resets /).waitFor();
  await page.getByText("started again since the last look").waitFor();
  await page.getByText(/^At this pace it runs out about /).waitFor();
  await page.getByText("Read 5 min ago.").waitFor();
  await page.keyboard.press("Space");
  assert.equal(await page.getByText("5 hours").isVisible(), false);
  await context.close();
});

test("usage is asked for every five minutes, and says when the Mac can't be asked", async () => {
  const { page, context } = await open("usage");
  await page.locator("summary").tap();
  await page.clock.runFor(4 * minute);
  assert.equal(world.asked.length, 1);
  await page.getByText("Read 9 min ago.").waitFor();
  world.down = true;
  await page.clock.runFor(minute + 1000);
  await page.getByText("The Mac can’t be asked just now.").waitFor();
  await page.getByText(/^15% left/).waitFor();
  world.down = false;
  await page.clock.runFor(minute / 2 + 1000);
  await page.getByText("The Mac can’t be asked just now.").waitFor({ state: "detached" });
  world.allow = false;
  await page.clock.runFor(5 * minute + 1000);
  await page.locator("details").waitFor({ state: "detached" });
  await context.close();
});

test("with no plan to show, there is no usage row", async () => {
  world.plans = [];
  const { page, context } = await open("usage");
  await page.waitForLoadState("networkidle");
  assert.equal(world.asked.length, 1);
  assert.equal(await page.locator("details").count(), 0);
  await context.close();
});

test("once access is refused, a dropped connection doesn't bring a profile or usage back", async () => {
  for (const [part, words, every] of [["profile", "Neutral", 6000], ["usage", "Usage · Claude", 5 * minute + 1000]]) {
    Object.assign(world, { allow: true, down: false });
    const { page, context } = await open(part);
    await page.getByText(words).waitFor();
    world.allow = false;
    await page.clock.runFor(every);
    await page.getByText(words).waitFor({ state: "detached" });
    const before = world.asked.length;
    world.down = true;
    await page.clock.runFor(every);
    for (let i = 0; i < 20 && world.asked.length === before; i++) await page.waitForTimeout(50);
    assert.ok(world.asked.length > before, "it asked again");
    await page.waitForTimeout(300);
    assert.equal(await page.getByText(words).count(), 0, words);
    await context.close();
  }
});

test("a refused profile says so once, and stays still while the Mac is asked again", async () => {
  world.allow = false;
  world.wait = 200;
  const { page, context } = await open("profile");
  await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor();
  await page.evaluate(() => {
    window.changed = 0;
    new MutationObserver((all) => (changed += all.length)).observe(document.querySelector("main"), { childList: true, subtree: true, characterData: true });
  });
  await page.clock.runFor(6000);
  await page.waitForTimeout(600);
  assert.ok(world.asked.length > 1, "it asked again");
  assert.equal(await page.evaluate(() => window.changed), 0);
  await context.close();
});
