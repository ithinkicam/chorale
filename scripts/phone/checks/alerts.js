// Which alerts a phone asks for, on the phone page, with a pretend Mac and a
// pretend push service. Nothing leaves the page.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());
const usual = { needs: true, finishes: false, quiet: null };

// Stands in for the browser's own notifications and subscription.
const pretend = ({ permission, subscribed }) => {
  const state = (window.push = { permission, asked: 0, next: 1, stuck: false, live: null });
  const make = () => ({
    endpoint: "https://web.push.apple.com/" + state.next++,
    options: { applicationServerKey: new Uint8Array([4, 5, 6]).buffer },
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "p", auth: "a" } }; },
    async unsubscribe() {
      if (state.stuck) return false;
      state.live = null;
      return true;
    },
  });
  if (subscribed) state.live = make();
  const pushManager = { getSubscription: async () => state.live, subscribe: async () => (state.live = make()) };
  Object.defineProperty(navigator, "serviceWorker", { value: { register: async () => ({ pushManager }), ready: Promise.resolve(), addEventListener() {} } });
  window.PushManager = class {};
  window.Notification = class {
    static get permission() { return state.permission; }
    static async requestPermission() {
      state.asked++;
      if (state.permission === "default") state.permission = "granted";
      return state.permission;
    }
  };
};

async function open(world = {}, { permission = "granted", subscribed = true, width = 390, context, query = "" } = {}) {
  Object.assign(world, { posts: [], choices: null, ...world });
  context ??= await browser.newContext({ viewport: { width, height: 760 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, timezoneId: "America/New_York" });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(pretend, { permission, subscribed });
  await page.route("https://chorale.test/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: await readFile("artifacts/phone/index.html") });
    if (/\/api\/(agents\/t\d|june)$/.test(path)) {
      if (world.lost) return route.abort();
      (world.asks ??= []).push([path.at(-1), request.headers()["x-chorale-showing"] ?? null]);
      return route.fulfill({ json: { name: "Wren", face: null, address: "t2", app: "claude-code", key: "k", draftKey: "d", status: "working", canSend: false, transcript: true, turns: [{ by: "Wren", text: "Hello." }], ...world.says } });
    }
    if (!path.endsWith("/api/push")) return route.fulfill({ json: { agents: [], queue: { counts: {}, unsent: [], problem: "" } } });
    if (world.missing) return route.fulfill({ status: 404 });
    if (request.method() === "GET") return route.fulfill({ json: { publicKey: "BAUG" } });
    const post = request.postDataJSON();
    world.posts.push(post);
    await world.gate;
    if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
    if (world.down) return route.abort();
    if (world.old) return post.off ? route.fulfill({ status: 400 }) : route.fulfill({ json: { ok: true } });
    if (post.off) return (world.choices = null), route.fulfill({ json: { ok: true } });
    if (post.choices) world.choices = post.choices;
    return route.fulfill({ json: { ok: true, choices: world.choices, usual } });
  });
  await page.goto("https://chorale.test/chorale/" + query);
  await page.locator("main").waitFor();
  const settings = async () => {
    await page.evaluate(() => document.querySelector("#options").showModal());
  };
  await settings();
  const close = async () => (assert.deepEqual(errors, []), context.close());
  const box = (name) => page.getByRole("checkbox", { name });
  return { page, context, close, settings, box, note: page.locator("#notifyNote"), on: page.locator("#notify"), off: page.getByRole("button", { name: "Turn alerts off on this phone" }),
    needs: box("When a singer needs me"), finishes: box("When a singer finishes"), quiet: box("Quiet hours"),
    from: page.getByLabel("From", { exact: true }), to: page.getByLabel("Until", { exact: true }) };
}
const until = async (test, what) => {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await test()) return;
  assert.fail("Waited too long: " + what);
};
const says = (at, words) => until(async () => words.test(await at.note.textContent()), String(words));

describe("Alert choices", { concurrency: 4 }, () => {
  test("The page says which conversation it is showing only while that is really in front of her", async () => {
    const world = {}, at = await open(world, { query: "?view=live&agent=t2" });
    const mine = createHash("sha256").update("https://web.push.apple.com/1").digest("hex");
    // What the next look says, without waiting for its turn.
    const says = async () => {
      await at.page.waitForFunction(() => !current.polling);
      world.asks = [];
      await at.page.evaluate(() => void poll(current));
      await until(() => world.asks.length, "a look");
      return world.asks[0];
    };
    await until(async () => (await at.note.textContent()).startsWith("Alerts are on"), "alerts on");
    assert.deepEqual(await says(), ["2", null], "Settings is open over it");
    await at.page.evaluate(() => document.querySelector("#options").close());
    assert.deepEqual(await says(), ["2", mine]);
    // An answer that never came, or that the page threw away, was not shown.
    const settled = () => at.page.waitForFunction(() => !current.polling);
    await settled();
    world.lost = true;
    await at.page.evaluate(() => poll(current));
    world.lost = false;
    assert.deepEqual(await says(), ["2", null], "the last answer never came");
    assert.deepEqual(await says(), ["2", mine]);
    await settled();
    // The page would ask again at once, before this could listen.
    await at.page.evaluate(async () => { const asked = poll(current); current.acts++; await asked; clearTimeout(current.timer); });
    assert.deepEqual(await says(), ["2", null], "the last answer was not drawn");
    assert.deepEqual(await says(), ["2", mine]);
    const hide = (hidden) => at.page.evaluate((hidden) => Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden }), hidden);
    await hide(true);
    assert.deepEqual(await says(), ["2", null], "the page is hidden");
    await hide(false);
    await at.page.evaluate(() => go("?view=profile&agent=t2"));
    assert.deepEqual(await says(), ["2", null], "the profile is showing");
    await at.page.evaluate(() => go("?view=live&agent=t2"));
    assert.deepEqual(await says(), ["2", mine]);
    await at.settings();
    await at.off.click();
    await until(async () => (await at.note.textContent()).startsWith("Alerts are off"), "alerts off");
    await at.page.evaluate(() => document.querySelector("#options").close());
    assert.deepEqual(await says(), ["2", null], "alerts are off");
    await at.close();
  });

  for (const [what, query, says, broken] of [
    ["the Mac can't find the conversation", "?view=live&agent=t2", { transcript: false, turns: [] }],
    ["the Mac can't find June's conversation", "?view=live", { name: "June", transcript: false, turns: [] }],
    ["the conversation can't be understood and comes empty", "?view=live&agent=t2", { turns: [] }],
    ["drawing the page fails", "?view=live&agent=t2", { turns: [{ by: "Wren", text: "All done." }] }, true],
  ])
    test(`The page never says it is showing a conversation when ${what}`, async () => {
      const world = {}, at = await open(world, { query });
      const look = async () => {
        await at.page.waitForFunction(() => !current.polling);
        world.asks = [];
        await at.page.evaluate(() => poll(current).catch(() => {}));
        return world.asks[0][1];
      };
      await until(async () => (await at.note.textContent()).startsWith("Alerts are on"), "alerts on");
      await at.page.evaluate(() => document.querySelector("#options").close());
      await look();
      assert.ok(await look(), "a conversation in front of her counts");
      world.says = says;
      if (broken) await at.page.evaluate(() => (current.paint = () => { throw Error("Can't draw"); }));
      await look();
      assert.deepEqual([await look(), await look()], [null, null]);
      await at.page.context().close();
    });

  test("A phone that already has alerts keeps them, with nothing to press", async () => {
    const world = {}, at = await open(world);
    await at.needs.waitFor();
    assert.deepEqual([await at.needs.isChecked(), await at.finishes.isChecked(), await at.quiet.isChecked(), await at.on.isVisible(), await at.from.isVisible()], [true, false, false, false, false]);
    await says(at, /Alerts are on for this phone/);
    assert.equal(world.posts.length, 1);
    assert.equal("choices" in world.posts[0], false);
    assert.equal(await at.page.evaluate(() => window.push.asked), 0);
    await at.close();
  });

  test("Each choice is saved as it is made, and shown again on the next visit", async () => {
    const world = {}, at = await open(world);
    await at.finishes.check();
    await until(() => world.choices?.finishes === true, "finishes is saved");
    await at.needs.uncheck();
    await until(() => world.choices.needs === false, "needs is saved");
    await at.quiet.check();
    await until(() => world.choices.quiet, "quiet hours are saved");
    assert.deepEqual(world.choices.quiet, { from: "22:00", to: "07:00", zone: "America/New_York" });
    await at.from.fill("21:30");
    await until(() => world.choices.quiet.from === "21:30", "the start is saved");
    const next = await open(world, { context: at.context });
    await next.quiet.waitFor();
    assert.deepEqual([await next.needs.isChecked(), await next.finishes.isChecked(), await next.quiet.isChecked(), await next.from.inputValue(), await next.to.inputValue()], [false, true, true, "21:30", "07:00"]);
    await next.close();
  });

  test("Quick changes end with the last one, on the page and the Mac", async () => {
    const world = { slow: 150 }, at = await open(world);
    await at.finishes.waitFor();
    await at.finishes.check();
    await at.needs.uncheck();
    await at.finishes.uncheck();
    await until(() => world.choices?.needs === false && !world.choices.finishes, "the last choice is saved");
    await at.page.waitForTimeout(400);
    assert.deepEqual([world.choices, await at.needs.isChecked(), await at.finishes.isChecked()], [{ needs: false, finishes: false, quiet: null }, false, false]);
    await at.close();
  });

  test("A choice the Mac didn't take goes back, and says so", async () => {
    const world = {}, at = await open(world);
    await at.finishes.waitFor();
    world.down = true;
    await at.finishes.click();
    await says(at, /Couldn’t save that/);
    assert.equal(await at.finishes.isChecked(), false);
    world.down = false;
    await at.finishes.check();
    await until(() => world.choices?.finishes, "it is saved the second time");
    await says(at, /Alerts are on for this phone/);
    await at.close();
  });

  test("Quiet hours that begin and end together, or have no time, aren't saved", async () => {
    const world = {}, at = await open(world);
    await at.quiet.check();
    await until(() => world.choices?.quiet, "quiet hours are saved");
    const before = world.posts.length;
    await at.to.fill("22:00");
    await says(at, /two different times/);
    await at.to.fill("");
    await says(at, /two different times/);
    assert.equal(world.posts.length, before);
    await at.to.fill("06:00");
    await until(() => world.choices.quiet.to === "06:00", "the new end is saved");
    await says(at, /Alerts are on/);
    await at.close();
  });

  test("An answer that comes after a bad time leaves the warning and the time, and earlier changes are saved", async () => {
    const quiet = { from: "22:00", to: "07:00", zone: "America/New_York" };
    const world = { choices: { ...usual, quiet } }, at = await open(world);
    await at.finishes.waitFor();
    let answer;
    world.gate = new Promise((done) => (answer = done));
    await at.finishes.check();
    await until(() => world.posts.at(-1).choices?.finishes, "the first change is on its way");
    await at.needs.uncheck();
    await at.to.fill("22:00");
    await says(at, /two different times/);
    answer();
    const wanted = { needs: false, finishes: true, quiet };
    // The phone's own copy is written once the Mac has answered.
    await until(() => at.page.evaluate(() => JSON.parse(localStorage.getItem("choraleAlerts")).needs === false), "both changes are saved");
    assert.deepEqual(world.choices, wanted);
    assert.deepEqual([await at.note.textContent(), await at.to.inputValue(), await at.finishes.isChecked(), await at.needs.isChecked()], ["These quiet hours aren’t saved. They need two different times.", "22:00", true, false]);
    await at.to.fill("06:00");
    await until(() => world.choices.quiet.to === "06:00", "the new end is saved");
    assert.deepEqual(world.choices, { ...wanted, quiet: { ...quiet, to: "06:00" } });
    await says(at, /Alerts are on/);
    await at.close();
  });

  test("A switch flipped while a bad time shows is saved at once, with the last quiet hours that were fine", async () => {
    const quiet = { from: "22:00", to: "07:00", zone: "America/New_York" };
    const world = { choices: { needs: false, finishes: false, quiet } }, at = await open(world);
    await at.needs.waitFor();
    const before = world.posts.length;
    await at.to.fill("22:00");
    await says(at, /^These quiet hours aren’t saved\. They need two different times\.$/);
    await at.needs.check();
    await until(() => world.choices.needs, "the switch is saved");
    assert.deepEqual(world.choices, { needs: true, finishes: false, quiet });
    assert.equal(world.posts.length, before + 1);
    // Better hours still on their way count as the last fine ones, and so do switches.
    let answer;
    world.gate = new Promise((done) => (answer = done));
    await at.to.fill("06:00");
    await at.finishes.check();
    await at.to.fill("");
    await at.needs.uncheck();
    await at.finishes.uncheck();
    answer();
    const last = { needs: false, finishes: false, quiet: { ...quiet, to: "06:00" } };
    await until(() => at.page.evaluate(() => { const kept = JSON.parse(localStorage.getItem("choraleAlerts")); return !kept.needs && !kept.finishes && kept.quiet.to === "06:00"; }), "the last switches are saved");
    assert.deepEqual(world.choices, last);
    assert.deepEqual([await at.note.textContent(), await at.to.inputValue()], ["These quiet hours aren’t saved. They need two different times.", ""]);
    // A switch that can't be saved goes back, and can be tried again.
    world.down = true;
    await at.needs.click();
    await says(at, /^Couldn’t save your last change/);
    assert.equal(await at.needs.isChecked(), false);
    world.down = false;
    await at.needs.check();
    await until(() => world.choices.needs, "the second try is saved");
    assert.deepEqual(world.choices, { ...last, needs: true });
    await says(at, /^These quiet hours aren’t saved/);
    await at.close();
  });

  test("A change that fails while a bad time shows goes back, and the page says both", async () => {
    const world = { choices: { ...usual, quiet: { from: "22:00", to: "07:00", zone: "America/New_York" } } }, at = await open(world);
    await at.finishes.waitFor();
    let answer;
    world.gate = new Promise((done) => (answer = done));
    await at.finishes.check();
    await at.to.fill("22:00");
    await says(at, /two different times/);
    world.down = true;
    answer();
    await says(at, /^Couldn’t save your last change\. These quiet hours aren’t saved\. They need two different times\.$/);
    assert.deepEqual([await at.finishes.isChecked(), await at.needs.isChecked(), await at.to.inputValue()], [false, true, "22:00"]);
    await at.close();
  });

  test("With both alerts off, the page says none will come", async () => {
    const world = { choices: { ...usual, needs: false } }, at = await open(world);
    await says(at, /No alerts will come/);
    await at.close();
  });

  test("Turning alerts off tells the phone and the Mac, and they stay off", async () => {
    const world = { choices: { ...usual, finishes: true } }, at = await open(world);
    await at.off.click();
    await says(at, /Alerts are off for this phone/);
    assert.deepEqual([world.posts.at(-1), await at.page.evaluate(() => window.push.live)], [{ endpoint: "https://web.push.apple.com/1", off: true }, null]);
    assert.deepEqual([await at.on.isVisible(), await at.needs.isVisible(), await at.off.isVisible()], [true, false, false]);
    assert.equal(await at.on.evaluate((el) => document.activeElement === el), true);
    const posts = world.posts.length, next = await open(world, { context: at.context, subscribed: false });
    await next.on.waitFor();
    await next.page.waitForTimeout(300);
    assert.deepEqual([world.posts.length, await next.needs.isVisible()], [posts, false]);
    // Turned on again, it remembers what this phone chose.
    await next.on.click();
    await until(() => world.choices?.finishes === true, "the choices come back");
    assert.equal(await next.finishes.isChecked(), true);
    await next.close();
  });

  test("Alerts turned off while the Mac is away still stop, and a failure is never called off", async () => {
    const world = {}, at = await open(world);
    await at.off.waitFor();
    await at.page.evaluate(() => (window.push.stuck = true));
    await at.off.click();
    await says(at, /Couldn’t turn alerts off/);
    assert.equal(await at.needs.isVisible(), true);
    await at.page.evaluate(() => (window.push.stuck = false));
    world.down = true;
    await at.off.click();
    await says(at, /Alerts are off for this phone/);
    await at.close();
  });

  test("Before alerts are on there is one button, and an older or missing server offers no choices", async () => {
    const fresh = await open({}, { permission: "default", subscribed: false });
    assert.deepEqual([await fresh.on.isVisible(), await fresh.needs.isVisible(), await fresh.off.isVisible()], [true, false, false]);
    await fresh.on.click();
    await fresh.needs.waitFor();
    await fresh.close();
    const refused = await open({}, { permission: "denied", subscribed: false });
    await refused.on.click();
    await says(refused, /iPhone Settings/);
    assert.equal(await refused.needs.isVisible(), false);
    await refused.close();
    const old = await open({ old: true });
    await says(old, /Alerts are on for this phone/);
    assert.deepEqual([await old.needs.isVisible(), await old.off.isVisible()], [false, true]);
    await old.close();
    const missing = await open({ missing: true });
    await says(missing, /aren.t set up on the Mac yet/);
    assert.equal(await missing.needs.isVisible(), false);
    await missing.close();
  });

  test("The controls are named, large, and fit 320 pixels with the largest text", async () => {
    const at = await open({ choices: { ...usual, quiet: { from: "22:00", to: "07:00", zone: "America/New_York" } } }, { width: 320 });
    await at.from.waitFor();
    const more = at.page.locator("#more");
    while (await more.isEnabled()) await more.tap();
    assert.equal(await at.page.locator("#sample").textContent(), "30 px");
    const sizes = await at.page.evaluate(() => {
      const dialog = document.querySelector("#options");
      return { wide: dialog.scrollWidth - dialog.clientWidth, small: [...document.querySelectorAll("#alertChoices label, #alertChoices input[type=time], #alertsOff")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 44).map((el) => el.outerHTML) };
    });
    assert.deepEqual(sizes, { wide: 0, small: [] });
    await at.close();
  });
});
