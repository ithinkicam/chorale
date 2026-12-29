// Reading a file from the Mac on the phone page. Every file, singer and answer is made up.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const near = (path) => new URL("../../../../" + path, import.meta.url);
const html = await readFile(near("artifacts/phone/index.html"), "utf8");
const shots = fileURLToPath(near("artifacts/reader-shots/"));
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });

const guide = { key: "a".repeat(16), name: "The garden guide", place: "wiki:garden/guide.md", kind: "markdown", updated: "2026-12-20" };
const beds = { key: "b".repeat(16), name: "Bean beds", place: "wiki:garden/beds/beans.md", kind: "markdown", updated: "2026-12-21" };
const list = { key: "c".repeat(16), name: "seeds.txt", place: "wiki:garden/seeds.txt", kind: "text", updated: "" };
const words = {
  [guide.key]: "# The garden guide\n\n<script>window.bad = 1</script><img src=x onerror=\"window.bad = 2\">\n\n![A map](https://elsewhere.test/map.png) and [a shop](https://shop.test/) and [no](javascript:alert(1)).\n\n" +
    "Beans are in [the beds](beds/beans.md).\n\n```mermaid\ngraph TD; A-->B\n```\n\n| Bed | Holds |\n| --- | --- |\n| North | " + "Kale".repeat(30) + " |\n\n" + "A long line about soil.\n\n".repeat(60) + "## Next year\n\nTry peas.\n",
  [beds.key]: "# Bean beds\n\nBack to `../guide.md`, or `gone.md`.\n",
  [list.key]: "beans\n  <b>peas</b>\n",
};
const project = { id: "pretend-garden", title: "The pretend garden", stopped: "The plan is in garden/guide.md.", changed: "Beds were dug.", updated: "2026-12-20", source: "wiki:garden/guide.md.", returnLabel: "Look at the beds", ideas: [], state: "under way",
  passages: [{ note: "wiki:garden/guide.md", heading: "Next year", path: "wiki:garden/guide.md", blocks: [{ text: "Try peas." }] }] };
const talk = [
  { id: "m1", by: "Cami", text: "Is it in docs/plan.md?" },
  { id: "m2", by: "Wren", text: "Filler.\n\n".repeat(30) },
  { id: "m3", by: "Wren", text: "See `/Users/someone/wiki/garden/guide.md:12`, [the end](/Users/someone/wiki/garden/guide.md#next-year) and **notes/a.md**. Not https://shop.test/readme.md or a.mdx.\n\n```\ncat inside.md\n```" },
];

async function open({ view = "live&agent=t2", width = 390, size = 20 } = {}) {
  const mac = { turns: talk, status: 200, documents: [guide, beds, list], unread: 0, same: true, hold: null };
  const context = await browser.newContext({ viewport: { width, height: 720 }, isMobile: true, hasTouch: true });
  const page = await context.newPage(), asked = [], outside = [], errors = [], posts = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((size) => localStorage.setItem("choraleSize", size), size);
  await page.route("**/*", async (route) => {
    const request = route.request(), url = new URL(request.url());
    if (url.hostname !== "chorale.test") return outside.push(url.href), route.abort();
    if (!url.pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (request.method() !== "GET") return posts.push(url.pathname), route.fulfill({ status: 500 });
    const path = url.pathname.split("/api/")[1];
    if (path === "diagram") return asked.push("diagram"), route.fulfill({ status: 500 });
    if (path === "shelf") return route.fulfill({ json: { projects: [project], unread: 0 } });
    if (path === "agents") return route.fulfill({ json: { agents: [{ address: "t1", name: "June", face: null, status: "done", where: "~", pinned: true }, { address: "t2", name: "Wren", face: null, status: "done", where: "~" }] } });
    if (path === "reader") {
      asked.push(url.search);
      await mac.hold;
      if (mac.status !== 200) return route.fulfill({ status: mac.status });
      const query = Object.fromEntries(url.searchParams);
      if (query.agent) return /\/guide\.md$/.test(query.path) ? route.fulfill({ json: { id: project.id, key: guide.key, name: guide.name, place: guide.place, same: mac.same } }) : route.fulfill({ status: 404 });
      if (!query.document) return route.fulfill({ json: { documents: mac.documents, unread: mac.unread } });
      const one = mac.documents.find(({ key }) => key === query.document);
      return one ? route.fulfill({ json: { ...one, text: words[one.key] } }) : route.fulfill({ status: 404 });
    }
    if (path !== "june" && !path.startsWith("agents/")) return route.fulfill({ status: 404 });
    return route.fulfill({ json: { name: path === "june" ? "June" : "Wren", face: null, address: "t2", status: "done", turns: path === "june" ? mac.turns.map((turn) => (turn.by === "Wren" ? { ...turn, by: "June" } : turn)) : mac.turns, key: "k", draftKey: "d", canSend: true, transcript: true } });
  });
  await page.goto("https://chorale.test/chorale/?view=" + view);
  await page.locator(view.startsWith("live") ? "main article >> nth=2" : "#way >> xpath=..").waitFor().catch((error) => assert.fail([...errors, error.message].join("\n")));
  const box = page.locator("#reader"), way = (name) => page.locator("main").getByRole("button", { name, exact: true });
  const reading = (name) => box.getByRole("heading", { name, exact: true, level: 2 }).first().waitFor();
  const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.textContent);
  const wide = () => page.evaluate(() => [document.documentElement, document.querySelector("#reader")].some((el) => el.scrollWidth > el.clientWidth));
  const shut = async () => (await box.getByRole("button", { name: "Close" }).tap(), box.waitFor({ state: "hidden" }));
  const close = async () => (assert.deepEqual([errors, outside, posts], [[], [], []]), context.close());
  return { page, mac, asked, box, way, reading, focused, wide, shut, close };
}

describe("Reading a file", { concurrency: 3, timeout: 60000 }, () => {
  after(() => browser.close());

  test("Drawing a conversation asks for no file, and a tap asks for that one", async () => {
    const { page, asked, way, reading, box, close } = await open();
    assert.deepEqual(await page.locator("main .open-file").allTextContents(), ["docs/plan.md", "/Users/someone/wiki/garden/guide.md:12", "the end", "notes/a.md"]);
    assert.deepEqual(asked, []);
    await way("/Users/someone/wiki/garden/guide.md:12").tap();
    await reading("The garden guide");
    assert.equal(await box.getByRole("heading", { name: "The garden guide" }).count(), 1, "its title is there once");
    assert.deepEqual(asked, ["?agent=t2&path=%2FUsers%2Fsomeone%2Fwiki%2Fgarden%2Fguide.md", "?id=pretend-garden&document=" + guide.key]);
    assert.match(await box.locator("#readerAbout").innerText(), /^wiki:garden\/guide\.md · Sunday, December 20/);
    await close();
  });

  test("A file is only words: no markup, pictures, diagrams or links but to the web", async () => {
    const { page, asked, box, way, reading, close } = await open();
    await way("the end").tap();
    await reading("The garden guide");
    assert.equal(await page.evaluate(() => window.bad), undefined);
    assert.equal(await box.locator("img, script, iframe, svg").count(), 0);
    assert.match(await box.innerText(), /<script>window\.bad = 1<\/script>/);
    assert.match(await box.innerText(), /graph TD; A-->B/);
    assert.deepEqual(await box.locator("a").evaluateAll((all) => all.map((a) => a.href)), ["https://elsewhere.test/map.png", "https://shop.test/"]);
    assert.ok(!asked.includes("diagram"));
    await close();
  });

  test("Closing leaves the place, the draft and the focus as they were, and keeps none of the file", async () => {
    const { page, box, way, reading, focused, shut, close } = await open();
    await page.locator("footer textarea").fill("Half a thought");
    const link = way("/Users/someone/wiki/garden/guide.md:12");
    await page.locator("main").evaluate((main) => (main.scrollTop = main.scrollHeight - main.clientHeight - 60));
    await page.waitForTimeout(100);
    const top = () => page.locator("main").evaluate((main) => main.scrollTop);
    const url = page.url(), before = await top();
    await link.tap();
    await reading("The garden guide");
    assert.equal(await focused(), "readerTitle");
    await shut();
    assert.ok(Math.abs((await top()) - before) < 2);
    assert.equal(await page.locator("footer textarea").inputValue(), "Half a thought");
    assert.equal(await focused(), "/Users/someone/wiki/garden/guide.md:12");
    assert.equal(page.url(), url);
    await page.waitForFunction(() => !/garden|soil/i.test(document.querySelector("#reader").textContent));
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])), /garden|soil/i);
    await close();
  });

  test("The keyboard opens a file, a heading is found, and Back returns to where the last one was", async () => {
    const { page, asked, box, way, reading, focused, close } = await open();
    await way("the end").focus();
    await page.keyboard.press("Enter");
    await reading("The garden guide");
    assert.equal(await focused(), "Next year");
    assert.ok(await box.evaluate((el) => el.scrollTop > 500));
    assert.equal(await box.getByRole("button", { name: "Back" }).count(), 0);
    const link = box.getByRole("button", { name: "the beds" });
    await link.scrollIntoViewIfNeeded();
    const y = await box.evaluate((el) => el.scrollTop);
    await link.press("Space");
    await reading("Bean beds");
    assert.deepEqual(asked.slice(-2), ["?id=pretend-garden", "?id=pretend-garden&document=" + beds.key]);
    await box.getByRole("button", { name: "gone.md" }).tap();
    await box.getByText("This isn’t a file the phone can open.").waitFor();
    await box.getByRole("button", { name: "Back" }).tap();
    await reading("Bean beds");
    await box.getByRole("button", { name: "Back" }).tap();
    await reading("The garden guide");
    assert.ok(Math.abs((await box.evaluate((el) => el.scrollTop)) - y) < 2);
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "hidden" });
    await close();
  });

  test("What can’t be read says so plainly, and Try again is there only when it could help", async () => {
    const { page, mac, box, way, reading, shut, close } = await open();
    for (const [status, said, again] of [[404, /isn’t a file the phone can open/, 0], [403, /refused access/, 0], [503, /can’t be read right now/, 1]]) {
      mac.status = status;
      await way("the end").tap();
      await box.getByText(said).waitFor();
      assert.equal(await box.getByRole("button", { name: "Try again" }).count(), again);
      if (!again) await shut();
    }
    mac.status = 200;
    mac.same = false;
    await box.getByRole("button", { name: "Try again" }).tap();
    await reading("The garden guide");
    assert.match(await box.locator("#readerAbout").innerText(), /shelf’s copy/);
    await page.evaluate(() => go("?view=agents"));
    await box.waitFor({ state: "hidden" });
    await close();
  });

  test("An answer that comes after Close shows nothing", async () => {
    const { page, mac, box, way, shut, close } = await open();
    let free;
    mac.hold = new Promise((done) => (free = done));
    await way("the end").tap();
    await box.getByText("Opening…").waitFor();
    await shut();
    free();
    await page.waitForTimeout(150);
    assert.equal(await box.locator("#readerView").evaluate((el) => el.textContent), "");
    await close();
  });

  test("June’s conversation asks with the address she has on the list", async () => {
    const { asked, way, reading, close } = await open({ view: "live" });
    await way("the end").tap();
    await reading("The garden guide");
    assert.match(asked[0], /^\?agent=t1&path=/);
    await close();
  });

  test("A project offers its files and the note behind the way back, and asks only on a tap", async () => {
    const { page, mac, asked, box, way, reading, shut, focused, close } = await open({ view: "projects&project=pretend-garden" });
    assert.deepEqual(asked, []);
    await way("garden/guide.md").tap();
    await reading("The garden guide");
    await shut();
    await way("Look at the beds").tap();
    await page.locator("#way").getByRole("button", { name: "wiki:garden/guide.md" }).tap();
    await reading("The garden guide");
    await shut();
    assert.ok(await page.locator("#way").isVisible(), "the way back stays open");
    await way("Read the files").tap();
    await reading("The pretend garden");
    await box.getByRole("button", { name: /^seeds\.txt/ }).tap();
    await reading("seeds.txt");
    assert.equal(await box.locator("pre").innerText(), "beans\n  <b>peas</b>\n");
    await box.getByRole("button", { name: "Back" }).tap();
    await reading("The pretend garden");
    await shut();
    assert.equal(await focused(), "Read the files");
    Object.assign(mac, { documents: [], unread: 0 });
    await way("Read the files").tap();
    await box.getByText("There’s nothing to read here yet.").waitFor();
    await close();
  });

  test("One name for two files opens neither", async () => {
    const { page, close } = await open();
    const named = (...given) => page.evaluate((given) => documentNamed(...given)?.place ?? null, given);
    const all = ["docs/a.md", "docs/sub/b.md", "wiki:docs/b.md", "README.md"].map((place) => ({ place }));
    assert.equal(await named(all, "docs/a.md"), "docs/a.md");
    assert.equal(await named(all, "../a.md", "docs/sub/b.md"), "docs/a.md");
    assert.equal(await named(all, "b.md", "wiki:docs/x.md"), "wiki:docs/b.md");
    assert.equal(await named(all, "/x/docs/a.md"), "docs/a.md");
    assert.equal(await named([{ place: "docs/b.md" }, { place: "wiki:docs/b.md" }], "/x/docs/b.md"), null);
    assert.equal(await named(all, "/x/other.md"), null);
    await close();
  });

  for (const [width, size] of [[320, 30], [390, 20], [900, 20]])
    test(`Nothing runs off a ${width} pixel page at ${size}, and what is tapped is big enough`, async () => {
      const { page, box, way, reading, wide, shut, close } = await open({ view: "projects&project=pretend-garden", width, size });
      await way("Read the files").tap();
      await reading("The pretend garden");
      assert.equal(await wide(), false);
      await page.screenshot({ path: shots + `files-${width}-${size}.png` });
      const heights = await box.locator("button:visible").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
      assert.ok(heights.every((height) => height >= 44), String(heights));
      await box.getByRole("button", { name: /^The garden guide/ }).tap();
      await reading("The garden guide");
      assert.equal(await wide(), false);
      await page.screenshot({ path: shots + `file-${width}-${size}.png` });
      await shut();
      await close();
    });
});
