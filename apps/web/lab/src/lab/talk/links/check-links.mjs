// The links page in the built app, through the server's own route, store and picture drawing. Every singer, note and
// picture is made up and in a temporary folder. The project reader is stood in for, as it has checks of its own.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { pictureAt } from "../../../../../../../scripts/phone-images.js";
import { linksApi } from "../../../../../../../scripts/phone/answers/links/api.js";
import { reactRoute } from "../../../../../../../scripts/phone/answers/react.js";
import { grantGate } from "../../../../../../../scripts/phone/grant.js";
import { inPrivateFolder } from "../../../../../../../shared/choir/room/left.js";
import { noteAt } from "../../../../../../../shared/choir/room/records/links/proof.js";
import { linkStore } from "../../../../../../../shared/choir/room/records/links/store.js";

const file = (path) => fileURLToPath(new URL(path, import.meta.url)), client = file("../../../../dist/client"), icon = file("../../../../../../../docs/design/references/choir.png");
const engine = process.env.LAB_BROWSER ?? "chromium", shots = file(`../../../../dist/shots-links-${engine}/`);
const temp = mkdtempSync(join(tmpdir(), "react-links-")), work = join(temp, "work");
const run = async (program, args) => ({ code: 0, ...(await promisify(execFile)(program, args)) });
let server, browser, origin, route, store, world;

before(async () => {
  for (const folder of [work, shots]) mkdirSync(folder, { recursive: true });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", join(temp, "key.pem"), "-out", join(temp, "cert.pem")], { stdio: "ignore" });
  server = createServer({ key: readFileSync(join(temp, "key.pem")), cert: readFileSync(join(temp, "cert.pem")) }, async (req, res) => {
    world.asked.push(`${req.method} ${req.url}`);
    if (world.wait && req.url.includes("/api/")) await new Promise((done) => setTimeout(done, world.wait));
    if (world.down && req.url.includes("/api/")) return res.destroy();
    Object.assign(req.headers, { "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": world.allow ? [{ access: true }] : [] }) });
    if (world.lose && req.method === "POST") res.end = () => res.destroy();
    route(req, res) || res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const host = `localhost:${server.address().port}`, granted = grantGate("1", { host, login: "owner" });
  origin = "https://" + host;
  const read = async ([id, target]) => {
    if (id === "nest") return JSON.stringify({ name: "Nest plan", place: "plan.md", text: "# Nest plan\n\nLine it with **wool**, then see [the shop](https://wool.example/)." });
    return target.endsWith("plan.md") ? JSON.stringify({ id: "nest", key: "k", same: true }) : "null";
  };
  const wren = { address: "t1", name: "Wren", face: null, app: "codex", status: "idle", pronouns: null, story: null };
  route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: client, CHORALE_REACT_SEND: "1" }, host, granted,
    singers: { list: async () => [wren], about: async () => wren },
    talk: { links: (req, res) => linksApi({ host, login: "owner", granted, store, read, draw: (path, signal) => pictureAt(path, run, "large", signal), isPrivate: inPrivateFolder })(req, res) },
  });
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(temp, { recursive: true, force: true });
});
beforeEach(async () => {
  world = { allow: true, down: false, lose: false, asked: [], private: [] };
  store = linkStore({ root: join(mkdtempSync(join(temp, "records-")), "records"), closed: async (_, path) => world.private.some((name) => path.endsWith(name)) });
  for (const name of ["plan.md", "scratch.md", "page.html"]) writeFileSync(join(work, name), "<script>window.ran = true</script>");
  cpSync(icon, join(work, "nest.png"));
  writeFileSync(join(work, "broken.png"), "not a picture");
  const made = (name, words = "") => ({ target: join(work, name), words, made: true });
  await store.add({ session: "a", folder: work, singer: "Wren", at: Date.now() - 86400000 * 3 }, [made("plan.md", "The nest plan"), made("nest.png", "A drawing of the nest"), made("page.html"), made("gone.md"), { target: "https://wool.example/", words: "Where wool comes from", made: false }]);
  await store.add({ session: "b", folder: work, singer: "Robin", at: Date.now() }, [made("scratch.md", "Scratch notes"), made("broken.png"), { target: "https://mac.example/nest", words: "The nest page", made: true }]);
});

async function open({ path = "?talk=true&links=", width = 390, size } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 740 }, hasTouch: true }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((size) => {
    if (size) localStorage.setItem("choraleSize", size);
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  }, size);
  await page.goto(`${origin}/chorale/react/${path}`);
  const list = page.getByRole("list", { name: "Links" });
  return {
    page, list, context,
    names: () => list.locator("li span.font-semibold").allTextContents(),
    until: (count) => page.waitForFunction((count) => document.querySelectorAll('ul[aria-label="Links"] > li').length === count, count),
    button: (name) => page.getByRole("button", { name, exact: true }),
    sheet: page.getByRole("dialog"),
    async close() {
      assert.deepEqual([errors, await page.evaluate(() => violations)], [[], []]);
      await context.close();
    },
  };
}
const made = ["The nest page", "Scratch notes", "broken.png", "A drawing of the nest", "The nest plan", "gone.md", "page.html"];

test("From the front page, what singers made is listed, and the rest can be searched for", async () => {
  const { page, list, names, until, button, close } = await open({ path: "?talk=true" });
  await button("Links").tap();
  await until(7);
  assert.deepEqual((await names()).toSorted(), made.toSorted());
  assert.equal((await names()).slice(0, 3).includes("The nest page"), true, "newest first");
  await page.getByRole("checkbox", { name: "Show pages they cited too" }).check();
  await until(8);
  const box = page.getByRole("searchbox", { name: "Find a link" });
  const before = world.asked.length;
  await box.pressSequentially("nest robin", { delay: 20 });
  await until(1);
  assert.deepEqual(await names(), ["The nest page"]);
  assert.ok(world.asked.slice(before).filter((line) => line.includes("words=")).length <= 2, "it waits for a pause in typing");
  await box.fill("nothing like this");
  await page.getByText("Nothing matches.").waitFor();
  await list.waitFor({ state: "detached" });
  await button("All singers").tap();
  await page.getByRole("link", { name: /^Wren(?!’)/ }).waitFor();
  await close();
});

test("A profile leads to that singer's links and no one else's", async () => {
  await store.add({ session: "c", folder: work, singer: "Owl", at: Date.now() }, [{ target: join(work, "wrench.md"), words: "Wrench sizes", made: true }]);
  const { page, names, until, close } = await open({ path: "?talk=true&agent=t1&profile=true" });
  await page.getByRole("link", { name: "Links from Wren" }).tap();
  await until(4);
  assert.deepEqual((await names()).toSorted(), ["A drawing of the nest", "The nest plan", "gone.md", "page.html"].toSorted());
  await page.getByRole("checkbox", { name: "Only from Wren" }).uncheck();
  await until(8);
  await close();
});

test("Notes and pictures open over the list, and nothing else pretends to", async () => {
  const { page, list, until, button, sheet, close } = await open();
  await until(7);
  const row = (name) => list.getByRole("button", { name: new RegExp("^" + name) });
  await row("The nest plan").tap();
  await sheet.getByRole("heading", { name: "Nest plan", exact: true }).waitFor();
  assert.equal(await sheet.getByRole("link", { name: "the shop" }).getAttribute("rel"), "noopener noreferrer");
  await button("Close").tap();
  assert.match(await page.evaluate(() => document.activeElement.textContent), /The nest plan/);
  await row("A drawing").tap();
  const picture = sheet.getByRole("img", { name: "A drawing of the nest" });
  await picture.waitFor();
  assert.ok(await picture.evaluate((img) => img.src.startsWith("data:image/jpeg") && img.decode().then(() => img.naturalWidth > 100)));
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  for (const [name, words] of [["Scratch notes", "This note isn’t one the phone can open."], ["broken.png", "This picture can’t be shown here."]]) {
    await row(name).tap();
    await sheet.getByRole("alert").getByText(words).waitFor();
    await button("Close").tap();
  }
  for (const [name, words] of [["page.html", "Mac only"], ["gone.md", "gone"]]) {
    assert.equal(await row(name).count(), 0);
    assert.match(await list.getByRole("listitem").filter({ hasText: name }).textContent(), new RegExp(words));
  }
  assert.equal(await page.evaluate(() => window.ran), undefined);
  await close();
});

test("A note its singer wrote opens as words, and says so once it has changed", async () => {
  const path = join(work, "scratch.md");
  writeFileSync(path, "# Scratch\n\n<script>window.ran = true</script>\n\nTwigs, then **moss**, then a little more moss.\n");
  await store.prove("b", path, await noteAt(path, async () => false));
  const { page, until, list, sheet, button, close } = await open();
  await until(7);
  await list.getByRole("button", { name: /^Scratch notes/ }).tap();
  await sheet.getByText("a little more moss").waitFor();
  assert.equal(await page.evaluate(() => window.ran), undefined);
  await button("Close").tap();
  writeFileSync(path, "Something else is here now.");
  await list.getByRole("button", { name: /^Scratch notes/ }).tap();
  await sheet.getByRole("alert").getByText("This note has changed since its singer wrote it, so it opens on the Mac only.").waitFor();
  assert.deepEqual([await button("Try again").count(), await sheet.getByText("Something else").count()], [0, 0]);
  await close();
});

test("A web page opens only when tapped, in a tab that learns nothing", async () => {
  const { page, until, close } = await open(), reached = [];
  await page.context().route("https://mac.example/**", (request) => (reached.push(request.request().headers().referer), request.fulfill({ contentType: "text/html", body: "<title>Nest</title>" })));
  await until(7);
  assert.deepEqual(reached, []);
  const link = page.getByRole("link", { name: /^The nest page/ });
  assert.deepEqual([await link.getAttribute("target"), await link.getAttribute("rel")], ["_blank", "noopener noreferrer"]);
  const [tab] = await Promise.all([page.context().waitForEvent("page"), link.tap()]);
  await tab.waitForURL("https://mac.example/nest");
  assert.deepEqual([await tab.evaluate(() => window.opener), reached], [null, [undefined]]);
  await tab.close();
  await close();
});

test("Forgetting asks first, says when it isn't sure, and keeps the file", async () => {
  const { page, until, names, button, sheet, close } = await open();
  await until(7);
  await button("Forget The nest plan").tap();
  await button("Keep it").tap();
  assert.equal((await names()).length, 7);
  world.lose = true;
  await button("Forget The nest page").tap();
  await sheet.getByRole("button", { name: "Forget" }).tap();
  await sheet.getByText("Not confirmed. Check the list before trying again.").waitFor();
  world.lose = false;
  await sheet.getByRole("button", { name: "Forget" }).tap();
  await sheet.waitFor({ state: "detached" });
  await page.getByRole("status").getByText("Forgotten.").waitFor();
  await until(6);
  await page.waitForFunction(() => document.activeElement.tagName === "H1");
  const collecting = page.getByRole("checkbox", { name: "Collect links as singers write them" });
  await collecting.click();
  await page.getByText("No longer collecting links.").waitFor();
  assert.deepEqual([await collecting.isChecked(), await store.collecting()], [false, false]);
  await button("Forget all links").tap();
  await sheet.getByText("every link from every singer, not only the ones listed here").waitFor();
  await sheet.getByRole("button", { name: "Forget" }).tap();
  await page.getByText("Nothing here.").waitFor();
  assert.equal((await store.find({ all: true })).length, 0);
  assert.match(readFileSync(join(work, "plan.md"), "utf8"), /script/);
  await close();
});

test("What becomes private leaves the page, and a refusal clears it", async () => {
  const { page, until, names, list, sheet, button, close } = await open();
  await until(7);
  world.private = ["nest.png"];
  await list.getByRole("button", { name: /^A drawing/ }).tap();
  await sheet.getByRole("alert").getByText("This picture isn’t there any more, or can’t be shown.").waitFor();
  await button("Close").tap();
  await until(6);
  assert.ok(!(await names()).includes("A drawing of the nest"));
  world.down = true;
  await page.waitForFunction(() => /Trying again/.test(document.querySelector("[role=alert]:not(:empty)")?.textContent), null, { timeout: 20000 });
  assert.equal((await names()).length, 6, "a dropped connection leaves the list");
  Object.assign(world, { down: false, allow: false });
  await list.waitFor({ state: "detached", timeout: 20000 });
  await page.getByRole("alert").getByText("This device isn’t allowed to read conversations.").waitFor();
  await close();
});

test("What is open closes once it may not be seen, and focus has somewhere to be", async () => {
  const { page, until, list, sheet, close } = await open();
  await until(7);
  const onHeading = () => page.waitForFunction(() => document.activeElement.tagName === "H1");
  await list.getByRole("button", { name: /^A drawing/ }).tap();
  await sheet.getByRole("img").waitFor();
  world.private = ["nest.png"];
  await sheet.waitFor({ state: "detached", timeout: 20000 });
  await page.getByRole("status").getByText("That link can’t be shown any more.").waitFor();
  await onHeading();
  await list.getByRole("button", { name: /^The nest plan/ }).tap();
  await sheet.getByText("Line it with").waitFor();
  world.allow = false;
  await sheet.waitFor({ state: "detached", timeout: 20000 });
  assert.equal(await page.getByText(/nest|wool/i).count(), 0);
  await onHeading();
  await close();
});

test("After a refusal, no old title comes back while the Mac is asked again", async () => {
  const { page, until, list, close } = await open();
  await until(7);
  world.allow = false;
  await page.getByRole("searchbox").fill("plan");
  await page.getByRole("alert").getByText("This device isn’t allowed").waitFor();
  world.wait = 1500;
  await page.waitForRequest(/links\?words=plan/, { timeout: 20000 });
  const seen = [];
  for (let i = 0; i < 10; i++) {
    seen.push(await list.count());
    await page.waitForTimeout(100);
  }
  assert.deepEqual(new Set(seen), new Set([0]), "while the Mac has yet to answer");
  Object.assign(world, { allow: true, wait: 0 });
  await page.getByRole("searchbox").fill("");
  await until(7);
  await close();
});

test("A note that can't be reached offers another try, and a search says what it found", async () => {
  const { page, until, list, sheet, button, close } = await open();
  await until(7);
  await page.getByRole("status").getByText("7 links").waitFor();
  await page.getByRole("searchbox").fill("nothing like this");
  await page.getByRole("status").getByText("Nothing matches.").waitFor();
  await page.getByRole("searchbox").fill("nest plan");
  await page.getByRole("status").getByText("1 link", { exact: true }).waitFor();
  world.down = true;
  await list.getByRole("button", { name: /^The nest plan/ }).tap();
  await sheet.getByRole("alert").getByText("This couldn’t be opened just now.").waitFor();
  world.down = false;
  await button("Try again").tap();
  await sheet.getByText("Line it with").waitFor();
  await close();
});

for (const [width, size] of [[390, "20"], [320, "30"], [1100, "20"]])
  test(`At ${width} wide with ${size} pixel words, it all fits and can be read aloud`, async () => {
    const { page, until, button, sheet, close } = await open({ width, size });
    await until(7);
    const check = async (name) => {
      const found = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(found.violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll("*")].filter((el) => getComputedStyle(el).overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1 && !el.matches(".sr-only, h1, pre, input")).length), 0, name + " fits");
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("button, li a, label")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 43.5).map((el) => el.textContent)), []);
      await page.screenshot({ path: `${shots}${name}-${width}.png` });
      await page.evaluate(() => (window.violations = window.violations.filter((words) => !/style/.test(words))));
    };
    await check("list");
    await page.getByRole("button", { name: /^A drawing/ }).click();
    await sheet.getByRole("img").waitFor();
    await check("picture");
    await button("Close").click();
    await button("Forget The nest plan").click();
    await check("forget");
    await close();
  });
