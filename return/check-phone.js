import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { suggestions, projectGroups } from "./page/quests.js";
import { buildIndex } from "./index/index.js";

// The shelf inside the built phone page, with invented singers around it.
const near = (name) => new URL(name, import.meta.url);
const shots = near("../artifacts/return-shots/");
await mkdir(shots, { recursive: true });
const html = await readFile(near("../artifacts/phone/index.html"), "utf8");
const { projects } = buildIndex(fileURLToPath(near("selection.json")));
const [first, second] = projects.filter((p) => p.state === "resting");
const browser = await chromium.launch({ channel: "chrome" });
const base = "https://chorale.test/chorale/";
const policy = "default-src 'none'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const turns = Array.from({ length: 40 }, (_, i) => ({ id: "r" + i, by: "Wren", text: `Reply ${i}. ` + "The altos want biscuits and the kettle is on. ".repeat(3) }));

async function open(query = "", { width = 390, height = 693, size, agents = 3 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  const page = await context.newPage(), errors = [], asked = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => /Content Security|Refused/.test(m.text()) && errors.push(m.text()));
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  if (size) await page.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  await page.route(base + "**", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": policy }, body: html }));
  await page.route("**/version.txt", (route) => route.fulfill({ body: "" }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/shelf")) return route.fulfill({ json: { projects: [], unread: 0 } });
    if (path.endsWith("/room")) return route.fulfill({ json: { notes: [], more: false } });
    if (path.endsWith("/agents"))
      return route.fulfill({ json: { agents: Array.from({ length: agents }, (_, i) => ({ address: "t" + (i + 2), name: "Wren", status: "idle", where: "~ / " + i })) } });
    return route.fulfill({ json: { name: "Wren", key: "key", draftKey: "one", status: "idle", canSend: true, photos: true, transcript: true, turns } });
  });
  await page.goto(base + query);
  await page.locator("h1").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return {
    page, asked,
    link: (name) => page.getByRole("link", { name }),
    h1: () => page.locator("h1").innerText(),
    top: () => page.locator("main").evaluate((m) => m.scrollTop),
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
/** Opens the folded groups, so that every card can be reached. */
async function unfold(page) {
  await page.locator("#shelf").waitFor();
  await page.evaluate(() => document.querySelectorAll("#shelf details").forEach((one) => (one.open = true)));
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
const place = (page) => page.evaluate(() => {
  const top = document.querySelector("main").getBoundingClientRect().top;
  const p = [...document.querySelectorAll("article p")].find((el) => el.getBoundingClientRect().bottom > top);
  return { text: p.textContent.slice(0, 9), y: Math.round(p.getBoundingClientRect().top - top) };
});

test("The page carries the notes named in the selection, and nothing that could end its script", () => {
  const carried = /const projectIndex = (\{.*?\});const camiFace|const projectIndex = (.*);\n/.exec(html);
  const text = carried[1] ?? carried[2];
  assert.deepEqual(JSON.parse(text).projects, projects);
  assert.ok(!text.includes("<"));
});

describe("The shelf on the phone", { concurrency: 3, timeout: 60000 }, () => {
  after(() => browser.close());

  for (const [width, size] of [[390, 20], [320, 20], [320, 30]])
    test(`Every project fits at ${width} pixels with ${size} pixel text`, async () => {
      const { page, link, h1, close } = await open("", { width, size });
      const shot = (what) => page.screenshot({ path: fileURLToPath(new URL(`phone-${what}-${width}-${size}.png`, shots)) });
      await page.locator(".agent").first().waitFor();
      assert.deepEqual(await troubles(page), []);
      await shot("choir");
      await link("Projects").tap();
      assert.equal(await h1(), "Projects");
      assert.deepEqual(await troubles(page), []);
      assert.equal(await page.locator("main strong").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize) >= parseFloat(document.documentElement.style.fontSize)), true);
      await shot("shelf");
      for (const { id, title, returnLabel } of projects) {
        await unfold(page);
        await link(title).tap();
        assert.equal(await h1(), title);
        await shot(id);
        await page.getByRole("button", { name: returnLabel, exact: true }).tap();
        for (const more of await page.locator("main summary").all()) await more.tap();
        assert.deepEqual(await troubles(page), [], title);
        await shot(id + "-open");
        await link("Back to Projects").tap();
      }
      await close();
    });

  test("A conversation keeps its draft, its photo and the place being read", async () => {
    const { page, link, h1, close } = await open("?view=live&agent=t2", { size: 30, width: 320 });
    await page.locator("article").last().waitFor();
    await page.locator("textarea").fill("half a thought for Wren");
    await page.locator("#files").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
    await page.locator("#tray img").waitFor();
    await page.locator("main").evaluate((m) => (m.scrollTop = 1500));
    await page.locator("#latest").waitFor();
    const was = await place(page);
    await link("Back to live agents").tap();
    await link("Projects").tap();
    await link(first.title).tap();
    await page.locator("#thought").fill("a passing one");
    for (const name of ["Back to Projects", "Back to The choir"]) await link(name).tap();
    await page.locator('a[href*="agent=t2"]').tap();
    await page.locator("article").last().waitFor();
    assert.deepEqual(await place(page), was);
    assert.equal(await page.locator("textarea").inputValue(), "half a thought for Wren");
    assert.equal(await page.locator("#tray img").count(), 1);
    // The phone's own Back goes through the same places.
    for (let i = 0; i < 6; i++) await page.goBack();
    await page.locator("article").last().waitFor();
    assert.deepEqual(await place(page), was);
    assert.equal(await page.locator("textarea").inputValue(), "half a thought for Wren");
    await close();
  });

  test("Going back returns to the same card, and to the place in a project", async () => {
    const { page, link, h1, top, close } = await open("?view=projects");
    // The last one sits in a folded group, which opens again on the way back.
    const last = projects.at(-1).title;
    await unfold(page);
    await page.locator("main").evaluate((m) => (m.scrollTop = 260));
    await link(last).tap();
    assert.equal(await h1(), last);
    assert.equal(await top(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1");
    await page.locator("main").evaluate((m) => (m.scrollTop = 120));
    await page.waitForTimeout(50);
    const left = await top();
    assert.ok(left > 0);
    await page.goBack();
    assert.match(await page.evaluate(() => document.activeElement.innerText), new RegExp(last.slice(0, 12)));
    assert.ok((await top()) > 0);
    await page.goForward();
    assert.equal(await h1(), last);
    assert.equal(await top(), left);
    await link("Back to Projects").tap();
    assert.match(await page.evaluate(() => document.activeElement.innerText), new RegExp(last.slice(0, 12)));
    await close();
  });

  test("A half-written thought stays with its project, and never reaches a conversation", async () => {
    const { page, link, asked, close } = await open("?view=projects&project=" + first.id);
    const thought = page.locator("#thought");
    await thought.fill("half of one");
    await link("Back to Projects").tap();
    assert.equal(await thought.inputValue(), "");
    await link(second.title).tap();
    assert.equal(await thought.inputValue(), "");
    await link("Back to Projects").tap();
    await link(first.title).tap();
    assert.equal(await thought.inputValue(), "half of one");
    await page.reload();
    assert.equal(await thought.inputValue(), "half of one");
    await page.getByRole("button", { name: "Keep this thought" }).tap();
    assert.equal(await page.locator("#thoughts p").innerText(), "half of one");
    assert.deepEqual([...new Set(asked)].filter((path) => !/^\/chorale\/(version\.txt|icon-48\.png|manifest\.webmanifest)?$/.test(path)), ["/chorale/api/shelf"], "the shelf asks the Mac only for the projects kept elsewhere");
    await close();
  });

  test("Something new is marked on the shelf until the project is opened", async () => {
    const { page, link, close } = await open("?view=projects&project=" + first.id);
    const marks = () => page.locator("#shelf a", { hasText: "Something new here" }).count();
    await link("Back to Projects").tap();
    assert.equal(await marks(), 0);
    // As if the notes had said something else when she last looked.
    await page.evaluate((id) => localStorage.setItem("chorale-return-told:" + id, "Older words."), first.id);
    await link("Back to The choir").tap();
    await link("Projects").tap();
    assert.equal(await marks(), 1);
    assert.match(await page.locator("#shelf a", { hasText: "Something new here" }).innerText(), new RegExp(first.title));
    assert.deepEqual(await troubles(page), []);
    await page.screenshot({ path: fileURLToPath(new URL("phone-shelf-new.png", shots)) });
    await link(first.title).tap();
    await link("Back to Projects").tap();
    assert.equal(await marks(), 0);
    await close();
  });

  test("A project that has gone, or a strange address, opens the shelf", async () => {
    for (const id of ["nothing-here", "%3Cimg%20src%3Dx%3E", "__proto__"]) {
      const { page, h1, close } = await open("?view=projects&project=" + id);
      await page.locator("#shelf").waitFor();
      assert.equal(await h1(), "Projects");
      assert.equal(await page.locator("#shelf a").count(), projects.length);
      assert.equal(await page.locator("main img").count(), 0);
      await close();
    }
  });

  test("It can be used without touch, in a sensible order", async () => {
    const { page, link, close } = await open("?view=projects", { width: 1000 });
    const names = [];
    await unfold(page);
    const next = suggestions(projects);
    const groups = [...projectGroups(projects)];
    const expected = ["Back to The choir", "Settings", "Projects", "Catch a thought",
      ...(next.length ? ["Up next"] : []),...next.map(item=>item.text),
      ...groups.flatMap(([group,items])=>[group,...items.map(item=>item.title)])];
    for (const step of expected) {
      await page.keyboard.press("Tab");
      names.push(await page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.innerText.split("\n")[0].split("\t")[0]));
    }
    assert.deepEqual(names,expected);
    assert.equal(await page.locator("nav a[aria-current]").count(), 0);
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.innerText), groups.at(-1)[1].at(-1).returnLabel, "the way back is the first stop after the title");
    await close();
  });
  test("Only a shared margin note reaches the Mac and returns on reload", async () => {
    const { page, close } = await open("?view=projects&project=sending-home");
    const notes = [], writes = [];
    await page.route("**/api/margins*", route => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push(body);
        notes.push({author:"Cami",text:body.text});
      }
      return route.fulfill({json:{notes}});
    });
    await page.locator("#thought").fill("only here");
    const margin = page.locator(".margin summary");
    await margin.click();
    const text = "Keep <b>both</b> options";
    await page.locator("#margin-text").fill(text);
    await page.getByRole("button",{name:"Leave a note",exact:true}).click();
    await page.getByText("Kept with the project. Nobody was called.").waitFor();
    await page.reload();
    await margin.click();
    await page.getByText(text,{exact:true}).waitFor();
    assert.deepEqual(writes,[{id:"sending-home",text}]);
    assert.equal(await page.locator("#thought").inputValue(),"only here");
    await close();
  });
});
