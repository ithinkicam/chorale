// What the phone says about each plan, on the built page with made-up readings.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { chromium } from "playwright";

const html = await readFile("artifacts/phone/index.html");
const browser = await chromium.launch({ channel: "chrome" });
await mkdir("artifacts", { recursive: true });
after(() => browser.close());
const minute = 60000, now = new Date(2030, 0, 7, 10, 0).getTime();
const limit = (name, minutes, used, left, at = now - 2 * minute) => ({ name, minutes, used, resetsAt: now + left * minute, at });
const three = () => [
  { app: "claude", name: "Claude", limits: [limit("5 hours", 300, 12, 200), limit("Week", 10080, 40, 3000)] },
  { app: "codex", name: "Codex", limits: [limit("5 hours", 300, 60, 180), limit("Week", 10080, 16, 8000)] },
  { app: "antigravity", name: "Antigravity", limits: [] },
];

async function open(t, { plans = three(), status = 200, width = 390, size } = {}) {
  const world = { plans, status, asked: 0 };
  const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true, locale: "en-US" });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.clock.install({ time: now });
  if (size) await page.addInitScript((px) => localStorage.setItem("choraleSize", px), String(size));
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (pathname.endsWith("/api/agents"))
      return route.fulfill({ json: { agents: [{ address: "t2", name: "Wren", status: "idle", face: null, where: "~" }], queue: { counts: {}, unsent: [], problem: "" } } });
    if (!pathname.endsWith("/api/usage")) return route.fulfill({ status: 404 });
    world.asked++;
    return world.status === 200 ? route.fulfill({ json: { plans: world.plans } }) : route.fulfill({ status: world.status });
  });
  await page.goto("https://chorale.test/chorale/?view=agents");
  await page.getByRole("link", { name: /^Wren Idle/ }).waitFor();
  const part = page.locator(".usage"), summary = part.locator("summary");
  const words = async () => (await part.locator("div").innerText()).replace(/\u202f/g, " ");
  // The list looks every five seconds of the page's own clock.
  const pass = async (ms) => {
    await page.clock.runFor(ms);
    await page.waitForTimeout(100);
  };
  return { page, part, summary, words, world, pass };
}

test("Each plan says what is left, when it starts again and how old that is", async (t) => {
  const { summary, words, part } = await open(t);
  await summary.getByText("Usage · Codex 40% left").waitFor();
  await summary.tap();
  assert.deepEqual((await words()).split(/\n+/), [
    "Claude", "5 hours", "88% left, resets 1:20 PM", "Week", "60% left, resets Wed 12:00 PM", "Read 2 min ago.",
    "Codex", "5 hours", "40% left, resets 1:00 PM", "At this pace it runs out about 11:16 AM.", "Week", "84% left, resets Sat 11:20 PM", "Read 2 min ago.",
    "Antigravity", "Not known yet.",
  ]);
  assert.equal(await part.evaluate((el) => el.classList.contains("near")), false);
});

test("A limit nearly used up shows without opening anything", async (t) => {
  const plans = three();
  plans[0].limits[1].used = 100;
  const { part, summary } = await open(t, { plans });
  await summary.getByText("Usage · Claude used up").waitFor();
  assert.equal(await part.evaluate((el) => el.classList.contains("near")), true);
});

test("The Mac is asked every five minutes, and it stays open meanwhile", async (t) => {
  const { summary, part, world, pass } = await open(t);
  await summary.tap();
  await pass(4 * minute);
  assert.equal(world.asked, 1);
  world.plans[1].limits[0].used = 72;
  await pass(minute + 10000);
  await summary.getByText("Codex 28% left").waitFor();
  assert.equal(world.asked, 2);
  assert.equal(await part.evaluate((el) => el.open), true);
});

test("When the Mac can't answer the last reading stays and says so", async (t) => {
  const { summary, part, world, pass } = await open(t);
  await summary.tap();
  world.status = 503;
  await pass(5 * minute + 10000);
  await part.getByText("The Mac can’t be asked just now.").waitFor();
  await summary.getByText("Codex 40% left").waitFor();
  world.status = 200;
  await pass(40000);
  await part.getByText("The Mac can’t be asked just now.").waitFor({ state: "detached" });
});

test("Without the grant, or with a server from before this, nothing shows", async (t) => {
  for (const status of [403, 404, 503]) {
    const { part, pass } = await open(t, { status });
    await pass(6000);
    assert.equal(await part.isVisible(), false, status);
  }
});

for (const [width, size] of [[390, 20], [320, 30]])
  test(`Usage fits at ${width} pixels with ${size} pixel text`, async (t) => {
    const plans = three();
    plans[0].limits[0].used = 91;
    const { page, part, summary } = await open(t, { width, size, plans });
    await summary.tap();
    assert.ok((await summary.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth), true);
    await part.evaluate((el) => el.scrollIntoView());
    await page.screenshot({ path: `artifacts/usage-${width}.png` });
  });
