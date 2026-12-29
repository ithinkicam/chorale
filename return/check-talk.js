// Talking with someone about a project, in the built phone page. Everyone, every
// project and every answer from the Mac is made up, and any message sent is a failure.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const near = (path) => new URL(path, import.meta.url);
const html = await readFile(near("../artifacts/phone/index.html"), "utf8");
const talk = html.includes("function projectTalk(") ? "" : await readFile(near("page/talk.js"), "utf8");
const shots = fileURLToPath(near("../artifacts/talk-shots/"));
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const project = { id: "paper-lanterns", title: "Paper lanterns", lead: "Wren" };
const face = (name) => `api/faces/000001-${name.toLowerCase()}-idle-aabbcc.svg`;
const june = { address: "t1", name: "June", status: "idle", face: null, pinned: true };
const wren = { address: "t2", name: "Wren", status: "done", face: face("wren") };
const start = "I’d like to talk about “Paper lanterns”.\nThe project: ?view=projects&project=paper-lanterns\nNotes in its margins: chorale margins paper-lanterns\n\n";

async function open({ agents = [june, wren], home = [], homeStatus = 200, chat = {}, p = project, width = 390, size = 20 } = {}) {
  const mac = { agents, home, homeStatus, chat, fail: false };
  const context = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
  const page = await context.newPage(), asked = [], posts = [], errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((size) => localStorage.setItem("choraleSize", size), size);
  await page.route("**/*", (route) => {
    const request = route.request(), { pathname } = new URL(request.url());
    if (!pathname.includes("/api/")) return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    const path = pathname.split("/api/")[1];
    asked.push(path);
    if (request.method() !== "GET") {
      posts.push(path);
      return route.fulfill({ status: 500 });
    }
    if (path === "agents") return mac.fail ? route.abort() : route.fulfill({ json: { agents: mac.agents, queue: { counts: {}, unsent: [], problem: "" } } });
    if (path === "home") return route.fulfill({ status: mac.homeStatus, json: { singers: mac.home } });
    if (path === "shelf") return route.fulfill({ json: { projects: [], unread: 0 } });
    if (path === "june" && "running" in mac.chat) return route.fulfill({ status: mac.chat.status ?? 200, json: { name: "June", running: mac.chat.running } });
    if (path !== "june" && !path.startsWith("agents/")) return route.fulfill({ status: 404 });
    const address = path === "june" ? "t1" : path.slice(7);
    const name = mac.agents.find((agent) => agent.address === address)?.name;
    return route.fulfill({ json: { name, address, face: null, status: "done", key: "key-" + address, draftKey: "draft-" + address, canSend: true, transcript: true,
      turns: [{ by: "Cami", text: "Hello there." }, { by: name, text: "Good evening." }], ...mac.chat } });
  });
  await page.goto("https://chorale.test/chorale/?view=projects");
  if (talk) await page.addScriptTag({ content: talk });
  const show = async (one = p) => {
    await page.evaluate((one) => {
      go("?view=projects");
      const article = document.createElement("article");
      article.append(projectTalk(one));
      document.querySelector("#view").replaceChildren(article);
    }, one);
  };
  await page.evaluate(() => projects.asking);
  await show();
  const to = (name) => page.getByRole("button", { name: "Talk to " + name, exact: true });
  const said = async (words) => {
    await page.locator("article [role=status]", { hasText: words }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "projects", "nobody was opened");
  };
  const box = page.locator("#box, footer textarea").first();
  const noticed = (words) => page.getByText(words).first().waitFor();
  const close = async () => (assert.deepEqual(errors, []), assert.deepEqual(posts, [], "nothing was sent"), context.close());
  return { page, mac, asked, show, to, said, box, noticed, close };
}

describe("Talking about a project", { concurrency: 3, timeout: 60000 }, () => {
  after(() => browser.close());

  test("Its last singer's conversation opens with a start in the box, unsent", async () => {
    const { page, asked, to, box, noticed, close } = await open();
    assert.ok(!asked.some((path) => path !== "shelf"), "drawing it asks the Mac nothing");
    await to("Wren").tap();
    await noticed("The project is in the box.");
    assert.equal(new URL(page.url()).search, "?view=live&agent=t2");
    assert.equal(await box.inputValue(), start);
    assert.ok(await box.isEditable());
    await page.screenshot({ path: shots + "start.png" });
    await box.fill("Never mind.");
    await page.reload();
    await page.getByText("Good evening.").waitFor();
    assert.equal(await box.inputValue(), "Never mind.");
    await close();
  });

  test("June can be asked instead, wherever June is", async () => {
    const { page, to, box, noticed, close } = await open({ agents: [{ ...june, address: "t9" }, wren], chat: { name: "June", turns: [{ by: "June", text: "Hi." }] } });
    await to("June").tap();
    await noticed("The project is in the box.");
    assert.equal(new URL(page.url()).search, "?view=live");
    assert.equal(await box.inputValue(), start);
    await close();
  });

  for (const lead of [undefined, null, "", "  ", "June", "Cami", 7])
    test(`Only June is offered when the last singer is ${JSON.stringify(lead)}`, async () => {
      const { page, close } = await open({ p: { ...project, lead } });
      assert.deepEqual(await page.getByRole("button", { name: /^Talk to/ }).allInnerTexts(), ["Talk to June"]);
      assert.doesNotMatch(await page.locator("article").innerText(), /worked on this last/);
      await close();
    });

  test("A message she had started is left alone", async () => {
    const { page, show, to, box, noticed, close } = await open();
    await page.evaluate(() => go("?view=live&agent=t2"));
    await page.getByText("Good evening.").waitFor();
    await box.fill("half a thought");
    await show();
    await to("Wren").tap();
    await noticed("so it was left alone");
    assert.equal(await box.inputValue(), "half a thought");
    await close();
  });

  test("A photo she had added is left alone", async () => {
    const { page, mac, show, to, box, noticed, close } = await open();
    mac.chat = { photos: true };
    await page.evaluate(() => go("?view=live&agent=t2"));
    await page.getByText("Good evening.").waitFor();
    await page.locator("#files").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
    await page.locator("#tray img").waitFor();
    await show();
    await to("Wren").tap();
    await noticed("so it was left alone");
    assert.equal(await box.inputValue(), "");
    assert.equal(await page.locator("#tray img").count(), 1);
    await close();
  });

  test("Someone new in that terminal is not given the start", async () => {
    const { mac, to, box, noticed, close } = await open();
    mac.chat = { name: "Rowan", turns: [{ by: "Rowan", text: "Just arrived." }] };
    await to("Wren").tap();
    await noticed("This is Rowan now, not Wren");
    assert.equal(await box.inputValue(), "");
    await close();
  });

  test("The start waits until the Mac knows the session, and goes if she leaves first", async () => {
    const { page, mac, to, box, noticed, close } = await open();
    mac.chat = { draftKey: null };
    await to("Wren").tap();
    await page.getByText("Good evening.").waitFor();
    assert.equal(await box.inputValue(), "");
    mac.chat = {};
    await noticed("The project is in the box.");
    assert.equal(await box.inputValue(), start);
    await box.fill("");
    await page.evaluate(() => {
      openWith({ address: "t2", name: "Wren" }, "left behind");
      go("?view=agents");
      go("?view=live&agent=t2");
    });
    await page.waitForTimeout(500);
    assert.equal(await box.inputValue(), "");
    await close();
  });

  test("A draft from an earlier session stays with it, and she is told", async () => {
    const { page, mac, show, to, box, noticed, close } = await open();
    await page.evaluate(() => go("?view=live&agent=t2"));
    await page.getByText("Good evening.").waitFor();
    await box.fill("for the earlier session");
    await show();
    mac.chat = { key: "key-new", draftKey: "draft-new" };
    await to("Wren").tap();
    await noticed(/not carried over\. The project is in the box/);
    assert.equal(await box.inputValue(), start);
    assert.match(await page.evaluate(() => localStorage.getItem("choraleDraft:draft-t2")), /for the earlier session/);
    await close();
  });

  const gone = { id: "w", name: "Wren", state: "away", lead: "June", address: null };
  const cases = [
    ["two singers share the name", { agents: [june, wren, { ...wren, address: "t3" }] }, "More than one singer is called Wren", "Open The choir"],
    ["a terminal only borrows the name", { agents: [june, { ...wren, face: null }] }, "can’t say it’s the same singer", "Open The choir"],
    ["the singer is on another Mac", { agents: [june, { ...wren, remote: true }] }, "runs on another Mac"],
    ["the singer can be called back", { agents: [june], home: [{ ...gone, canCall: true }] }, "You can call them back from The choir", "Open The choir"],
    ["there is a command to resume", { agents: [june], home: [{ ...gone, command: "claude --resume made-up" }] }, "This command resumes them", null, "claude --resume made-up"],
    ["nothing was written down", { agents: [june], home: [gone] }, "no way back was written down"],
    ["the Mac has no record", { agents: [june] }, "no sure way back"],
    ["two who left share the name", { agents: [june], home: [{ ...gone, command: "one" }, { ...gone, id: "x", command: "two" }] }, "no sure way back"],
    ["going home can’t be read", { agents: [june], homeStatus: 500 }, "can’t say right now"],
  ];
  for (const [when, mac, words, link, command] of cases)
    test(`Nobody is opened when ${when}`, async () => {
      const { page, to, said, close } = await open(mac);
      await to("Wren").tap();
      await said(words);
      assert.deepEqual(await page.locator("article a").allInnerTexts(), link ? [link] : []);
      assert.deepEqual(await page.locator("article code").allInnerTexts(), command ? [command] : []);
      assert.ok(await to("June").isVisible());
      await close();
    });

  test("June away, or a Mac that can't answer, opens nobody, and she can try again", async () => {
    const { page, mac, to, said, noticed, close } = await open({ agents: [{ ...june, pinned: false }], chat: { running: false } });
    await to("June").tap();
    await said("June isn’t running right now");
    assert.equal(await page.locator("article a").getAttribute("href"), "?view=profile");
    mac.fail = true;
    await to("June").tap();
    await said("Can’t reach the Mac. Nobody was opened.");
    assert.equal(await page.locator("article a").count(), 0);
    // Not on the list isn't the same as gone. June's terminal may be open with nobody sure who is in it.
    mac.fail = false;
    for (const chat of [{ running: null }, { running: undefined }, { running: false, status: 503 }]) {
      mac.chat = chat;
      await to("June").tap();
      await said("The Mac can’t tell right now whether June is running, so nobody was opened. You can try again.");
      assert.equal(await page.locator("article a").count(), 0);
    }
    Object.assign(mac, { agents: [june], chat: {} });
    await to("June").tap();
    await noticed("The project is in the box.");
    await close();
  });

  test("An id a shell could misread brings no command, and strange words stay words", async () => {
    const { page, close } = await open({ p: { id: "a; echo hi", title: "One\n<b>two</b>", lead: "<i>Wren</i>" } });
    await page.locator("summary").tap();
    const words = await page.locator("details p").innerText();
    assert.match(words, /^I’d like to talk about “One <b>two<\/b>”\.\nThe project: \S+project=a%3B%20echo%20hi$/);
    assert.equal(await page.locator("article :is(b, i)").count(), 0);
    await close();
  });

  for (const [width, size] of [[390, 20], [320, 30]])
    test(`It fits at ${width} pixels with ${size} pixel text`, async () => {
      const { page, to, said, close } = await open({ width, size, agents: [june], home: [{ ...gone, command: "claude --resume 00000000-0000-4000-8000-000000000000" }] });
      await to("Wren").tap();
      await said("This command resumes them");
      await page.locator("summary").tap();
      const wrong = await page.evaluate(() => [...document.querySelectorAll("article *")].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.right > innerWidth + 0.5 || box.left < 0 || (el.matches("button, a, summary") && box.height < 44);
      }).map((el) => el.outerHTML.slice(0, 80)));
      assert.deepEqual(wrong, []);
      await page.screenshot({ path: `${shots}gone-${width}.png` });
      await close();
    });
});
