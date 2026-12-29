// Projects kept outside this repository, from an invented wiki to the phone's shelf,
// through the built page and the real server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { world, write } from "./made-up.js";

const near = (path) => fileURLToPath(new URL(path, import.meta.url));
const shots = near("../../artifacts/own-shots/"), host = "chorale.test";
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const servers = [];
async function serve(made) {
  write(join(made.root, "pin.json"), { host, login: "owner" });
  const child = spawn(process.execPath, [near("../../scripts/phone-server.js")], {
    env: { HOME: made.root, CHORALE_PIN: join(made.root, "pin.json"), CHORALE_PORT: "0", CHORALE_REQUIRE_GRANT: "1", CHORALE_SHELF: made.folder, CHORALE_LYRA: join(made.root, "lyra"), CHORALE_PROFILE: join(made.root, "cami"), CHORALE_QUEUE: join(made.root, "queue") },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  servers.push(child);
  return (await once(child, "message"))[0];
}

/** Passes requests on as Tailscale Serve does. `mac` can slow, cut or refuse the shelf's. */
async function open(query, { width = 390, height = 693, size, made = world() } = {}) {
  const port = await serve(made), mac = { wait: null, down: false, granted: true, asked: 0 };
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => /Content Security|Refused/.test(m.text()) && errors.push(m.text()));
  await page.route("**/*", async (route) => {
    const asked = route.request(), { pathname, search } = new URL(asked.url()), shelf = pathname.endsWith("/api/shelf");
    if (shelf) mac.asked++, await mac.wait;
    if (shelf && mac.down) return route.abort();
    const headers = { ...asked.headers(), host, "tailscale-user-login": "owner", ...((!shelf || mac.granted) && { "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) }) };
    request({ port, host: "127.0.0.1", path: pathname + search, method: asked.method(), headers }, (res) => {
      const parts = [];
      res.on("data", (part) => parts.push(part));
      res.on("end", () => route.fulfill({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }).catch(() => {}));
    }).on("error", () => route.abort().catch(() => {})).end();
  });
  await page.goto(`https://${host}/chorale/${query}`);
  await page.locator("#app header").waitFor();
  await page.evaluate(() => document.fonts.ready);
  return {
    page, made, mac,
    link: (name) => page.getByRole("link", { name }),
    h1: () => page.locator("h1").innerText(),
    top: () => page.locator("main").evaluate((m) => m.scrollTop),
    /** Holds the shelf's answer back until it is let go. */
    hold() {
      let go;
      mac.wait = new Promise((done) => (go = done));
      return go;
    },
    shot: (name) => page.screenshot({ path: join(shots, name + ".png") }),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const troubles = (page) => page.evaluate(() => {
  const found = [];
  for (const el of document.querySelectorAll("#app *")) {
    const box = el.getBoundingClientRect(), name = el.tagName + " " + el.textContent.slice(0, 30);
    if (!box.width) continue;
    if (box.right > innerWidth + 0.5 || box.left < 0) found.push("off the page: " + name);
    if (!el.closest("nav, svg") && el.clientWidth && el.scrollWidth > el.clientWidth + 1) found.push("cut: " + name);
    if (el.matches("button, a, summary, textarea") && box.height < 44) found.push("small: " + name);
  }
  return found;
});

test("The built page holds nothing from the private selection", async () => {
  const html = await readFile(near("../../artifacts/phone/index.html"), "utf8");
  assert.doesNotMatch(html, /pretend garden|bean bed|SECRET|household-wiki/);
});

describe("Projects kept outside Chorale, on the phone", { concurrency: 3, timeout: 60000 }, () => {
  after(async () => {
    await browser.close();
    for (const one of servers) one.kill();
  });

  for (const [width, height, size] of [[390, 693, 20], [320, 568, 30], [844, 390, 26]])
    test(`They sit among the others and fit at ${width} pixels with ${size} pixel words`, async () => {
      const { page, link, h1, shot, close } = await open("?view=projects", { width, height, size });
      await link("The pretend garden").waitFor();
      const group = (name) => page.locator("#shelf section", { has: page.getByRole("heading", { name, exact: true }) }).locator("strong").allInnerTexts();
      assert.deepEqual(await group("Under way"), ["The pretend garden"]);
      assert.equal((await group("Resting")).at(-1), "The pretend quilt", "after Chorale's own, in the state she gave it");
      assert.deepEqual(await troubles(page), []);
      await shot(`shelf-${width}-${size}`);
      await link("The pretend garden").tap();
      assert.equal(await h1(), "The pretend garden");
      await page.getByRole("button", { name: "Look at the bean bed" }).tap();
      for (const more of await page.locator("main summary").all()) await more.tap();
      const words = await page.locator("main").innerText();
      for (const said of ["trellis is half built", "sunny wall", "Then the kettle", "wiki:home/garden.md#where-this-stands"]) assert.ok(words.includes(said), said);
      assert.doesNotMatch(words, /SECRET|shop\.example/);
      assert.deepEqual(await troubles(page), []);
      await shot(`garden-${width}-${size}`);
      await close();
    });

  test("Their words are never stored, and thoughts stay in this browser under each project", async () => {
    const { page, link, made, close } = await open("?view=projects");
    const thought = page.locator("#thought");
    await link("The pretend garden").tap();
    await thought.fill("half of a bean");
    await link("Back to Projects").tap();
    await link("The pretend quilt").tap();
    assert.equal(await thought.inputValue(), "");
    await link("Back to Projects").tap();
    await link("The pretend garden").tap();
    assert.equal(await thought.inputValue(), "half of a bean");
    await page.reload();
    await page.locator("h1", { hasText: "The pretend garden" }).waitFor();
    assert.equal(await thought.inputValue(), "half of a bean");
    await page.getByRole("button", { name: "Keep this thought" }).tap();
    const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.doesNotMatch(kept, /trellis|sunny|beans are|wiki/);
    // A changed note is new until it is opened.
    await link("Back to Projects").tap();
    const fresh = page.locator("#shelf a", { hasText: "Something new here" });
    assert.equal(await fresh.count(), 0);
    // A read that began before the change would rightly give the old words.
    await page.waitForFunction(() => projects.asking === null);
    const note = join(made.wiki, "home/garden.md");
    await writeFile(note, (await readFile(note, "utf8")).replace("sunny", "shady"));
    await link("Back to The choir").tap();
    await link("Projects").tap();
    await fresh.waitFor();
    await fresh.tap();
    assert.match(await page.locator("main").innerText(), /shady wall/);
    assert.equal(await page.locator("#thoughts p").innerText(), "half of a bean");
    await close();
  });

  test("A direct link waits for its project, and one that isn't there opens the shelf", async () => {
    const { page, hold, h1, close } = await open("?view=agents");
    const go = hold();
    await page.evaluate(() => (history.pushState(null, "", "?view=projects&project=pretend-quilt"), render()));
    await page.getByText("Opening this one…").waitFor();
    assert.equal(await page.locator("#thought:visible").count(), 0, "a thought here would have no sure home");
    go();
    await page.locator("h1", { hasText: "The pretend quilt" }).waitFor();
    await page.locator(".aa").tap();
    assert.equal(await page.locator("#options[open]").count(), 1, "Settings still opens");
    await page.reload();
    await page.locator("h1", { hasText: "The pretend quilt" }).waitFor();
    await page.goto(`https://${host}/chorale/?view=projects&project=never-was`);
    await page.locator("#shelf").waitFor();
    assert.equal(await h1(), "Projects");
    await close();
  });

  test("Their arrival doesn't move what is being read, typed or tapped", async () => {
    const { page, hold, h1, link, mac, close } = await open("?view=agents", { size: 30, width: 320 });
    let go = hold();
    await link("Projects").tap();
    await page.locator("#shelf").waitFor();
    const thought = page.locator("#thought");
    await thought.fill("typing this");
    await page.evaluate(() => document.querySelectorAll("#shelf details").forEach((one) => (one.open = true)));
    const name = await page.locator("#shelf a strong").nth(2).innerText();
    const top = () => page.locator("#shelf a", { hasText: name }).evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await page.locator("#shelf a").nth(2).evaluate((el) => (el.scrollIntoView(), (document.querySelector("main").scrollTop += 20)));
    const was = await top();
    go();
    await link("The pretend garden").waitFor({ state: "attached" });
    assert.equal(await top(), was);
    assert.equal(await page.evaluate(() => document.activeElement.id), "thought");
    assert.equal(await thought.inputValue(), "typing this");
    assert.equal(await page.locator("#shelf details[open]").count(), await page.locator("#shelf details").count());
    // On a fresh page, a finger is already down when they arrive.
    await page.reload();
    await page.locator("#shelf").waitFor();
    await link("The pretend garden").waitFor();
    go = hold();
    await page.reload();
    await page.locator("#shelf").waitFor();
    const first = page.locator("#shelf a").first(), title = await first.locator("strong").innerText();
    await first.evaluate(el=>el.scrollIntoView({block:"start"}));
    const box = await first.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    go();
    await page.waitForFunction(() => !projects.asking);
    assert.equal(await link("The pretend garden").count(), 0);
    await page.mouse.up();
    await page.locator("h1", { hasText: title }).waitFor();
    assert.equal(await h1(), title);
    assert.ok(mac.asked >= 3);
    await close();
  });

  test("Being out of reach keeps what was read, and a refusal takes it away", async () => {
    const { page, link, mac, shot, close } = await open("?view=projects");
    await link("The pretend garden").waitFor();
    const again = async () => {
      await link("Back to The choir").tap();
      await link("Projects").tap();
    };
    mac.down = true;
    await again();
    await page.getByText("may be out of date").waitFor();
    assert.equal(await link("The pretend garden").count(), 1);
    mac.down = false;
    mac.granted = false;
    await again();
    await page.getByText("refused (403)").waitFor();
    assert.equal(await link("The pretend garden").count(), 0);
    assert.ok((await page.locator("#shelf a").count()) > 0, "Chorale's own stay");
    assert.equal(await page.evaluate(() => JSON.stringify(projects).includes("trellis")), false);
    await shot("refused");
    await page.reload();
    await page.getByText("refused (403)").waitFor();
    await close();
  });

  test("One that can't be read is said in words, and with none chosen the shelf is as before", async () => {
    const made = world();
    made.selection.projects[0].stopped = "wiki:home/gone.md#x";
    made.select(made.selection);
    const one = await open("?view=projects", { made });
    await one.page.getByText("One project’s note couldn’t be read").waitFor();
    assert.equal(await one.link("The pretend quilt").count(), 1);
    assert.doesNotMatch(await one.page.locator("main").innerText(), /gone\.md/);
    await one.close();
    const none = world();
    none.folder = join(none.root, "nowhere");
    const { page, close } = await open("?view=projects", { made: none });
    await page.waitForFunction(() => projects.asking === null);
    assert.doesNotMatch(await page.locator("main").innerText(), /couldn’t|can’t|refused/);
    await close();
  });
});
