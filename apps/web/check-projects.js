// Projects in the built page: the shelf, one project, its files, margin and thoughts, and the start it puts in a
// conversation. Chorale's own projects are the committed ones. Everything else is invented, and nothing real is asked.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";
import { policy } from "../../scripts/phone/answers/react.js";
import { faceId } from "../../shared/choir/faces.js";

const engine = process.env.WEB_BROWSER ?? "chromium";
const client = fileURLToPath(new URL("dist/client/", import.meta.url));
const shots = fileURLToPath(new URL(`dist/shots-projects-${engine}/`, import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const face = `api/faces/${faceId({ skin: 2, hair: 1, style: 0, glasses: false, beard: false, moustache: false }, "claude", "idle", "#5b3f8c")}.svg`;
const chorale = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("../../return/index/read.js", import.meta.url))], { encoding: "utf8" }));

const kettle = (extra) => ({
  id: "pretend-kettle", title: "The pretend kettle", state: "under way", group: "Around the house", lead: "Wren", mark: "aaaa", updated: "2026-12-20",
  stopped: "SECRET-STOPPED The lid is off. See home/notes/lid.md for the size.", changed: "SECRET-CHANGED You bought the wrong whistle.", returnLabel: "Read about the lid",
  source: "Stopped: wiki:home/kettle.md#stopped. Revisions: 12ab.", ideas: ["A second kettle"],
  passages: [{ note: "wiki:home/kettle.md", heading: "Stopped", path: "wiki:home/kettle.md", blocks: [{ text: "Measure the lid first." }, { items: ["Then the spout", "Then the whistle"] }] }], ...extra,
});
const quilt = { ...kettle(), id: "pretend-quilt", title: "The pretend quilt", group: undefined, lead: undefined, state: "resting", mark: "bbbb", ideas: [], passages: [] };
const documents = [
  { key: "a".repeat(16), name: "Kettle notes", place: "wiki:home/kettle.md" },
  { key: "b".repeat(16), name: "The lid", place: "wiki:home/notes/lid.md" },
  { key: "c".repeat(16), name: "plain.txt", place: "wiki:home/plain.txt" },
];
const words = {
  ["a".repeat(16)]: { name: "Kettle notes", place: documents[0].place, kind: "markdown", updated: "2026-12-20", text: "# Kettle notes\n\n" + "A quiet line.\n\n".repeat(60) + "Then see notes/lid.md#the-size and <img src=x onerror=alert(1)>.\n\n" + "More.\n\n".repeat(10) },
  ["b".repeat(16)]: { name: "The lid", place: documents[1].place, kind: "markdown", updated: "2026-12-20", text: "# The lid\n\n" + "Round.\n\n".repeat(60) + "## The size\n\nNine across." + "\n\nEnd.".repeat(40) },
  ["c".repeat(16)]: { name: "plain.txt", place: documents[2].place, kind: "text", updated: "2026-12-20", text: "# not a heading\n  two spaces" },
};
const singers = () => [{ address: "t1", name: "Wren", face, status: "idle", pronouns: null }, { address: "t2", name: "June", face, status: "idle", pronouns: null, june: true }];
const conversation = (name) => ({
  name, status: "idle", transcript: true, face, key: "k", draftKey: "draft-" + name, canSend: true, canQueue: false, readOnly: false, terminalOnly: false, stopped: false, photos: true, queue: null, left: null,
  turns: [{ id: "a/0", by: name, text: `The invented song of ${name}.` }],
});

let browser, server, origin, world;
before(async () => {
  mkdirSync(shots, { recursive: true });
  server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost"), path = url.pathname.replace(/^\/chorale\/react/, "");
    const json = (body) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    const refuse = (status) => (status ? res.writeHead(status).end() : res.destroy());
    if (path.startsWith("/api/")) world.asked.push(`${req.method} ${path}${url.search}`);
    const wait = world.wait[path] ?? 0;
    const allowed = world.late && wait;
    if (wait) await new Promise((done) => setTimeout(done, wait));
    if (!allowed && path in world.fail) return refuse(world.fail[path]);
    if (path === "/api/projects") return json(world.chorale);
    if (path === "/api/shelf") return json({ projects: world.own, unread: world.unread });
    if (path === "/api/margins") {
      if (req.method === "POST") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const { id, text } = JSON.parse(body);
        assert.equal(req.headers["x-chorale"], "1");
        if (world.keep) await world.keep;
        (world.notes[id] ??= []).push({ author: "Cami", at: Date.now(), text });
        return json({ notes: world.notes[id] });
      }
      return json({ notes: world.notes[url.searchParams.get("id")] ?? [] });
    }
    if (path === "/api/reader") {
      const key = url.searchParams.get("document");
      return key ? json(words[key]) : json({ documents, unread: 1 });
    }
    if (path === "/api/away") {
      if (req.method === "GET") return json(world.away);
      let body = "";
      for await (const chunk of req) body += chunk;
      assert.equal(req.headers["x-chorale"], "1");
      world.called.push(JSON.parse(body));
      const answer = await world.answer?.();
      if (answer === 0 || answer === 403) return refuse(answer);
      if (answer) return res.writeHead(409, { "Content-Type": "application/json" }).end(JSON.stringify({ why: answer }));
      return json({ singers: [], june: null });
    }
    if (path === "/api/talk/agents") return json({ agents: world.singers });
    const one = /^\/api\/talk\/agents\/(\w+)$/.exec(path)?.[1];
    if (one && req.method === "POST") return world.sent.push(one), json({ landed: "started" });
    const singer = one && world.singers.find(({ address }) => address === one);
    if (one) return singer ? json({ ...conversation(singer.name), ...world.talk }) : refuse(404);
    if (path.startsWith("/api/") || url.pathname === "/chorale/check-access") return refuse(404);
    if (!url.pathname.startsWith("/chorale/react")) return res.writeHead(200, { "Content-Type": "text/html" }).end("<title>Elsewhere</title>");
    const file = join(client, extname(path) ? normalize(path) : "index.html");
    try {
      const body = readFileSync(file);
      const rules = extname(path) ? {} : { "Content-Security-Policy": policy(req.headers.host, body.toString()).replaceAll("https://", "http://") };
      res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", ...rules }).end(body);
    } catch {
      refuse(404);
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://localhost:${server.address().port}`;
  browser = await engines[engine].launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open({ at = "", width = 390, height = 740, size, before, ...more } = {}) {
  world = { chorale, own: [kettle(), quilt], unread: 0, notes: {}, singers: singers(), asked: [], sent: [], called: [], away: { singers: [], june: { running: true } }, fail: {}, wait: {}, ...more };
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  if (size) await context.addInitScript((size) => localStorage.setItem("choraleSize", size), String(size));
  await context.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(event.violatedDirective + " " + event.blockedURI));
  });
  if (before) await context.addInitScript(before);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/chorale/react/projects${at}`);
  return {
    page,
    card: (title) => page.locator("[data-card]").filter({ hasText: title }),
    fold: (name) => page.locator("summary").filter({ hasText: name }),
    title: (name) => page.getByRole("heading", { level: 1, name }),
    back: page.getByRole("button", { name: "Projects", exact: true }),
    async close() {
      assert.deepEqual([errors, await page.evaluate(() => window.violations)], [[], []]);
      await context.close();
    },
  };
}
/** Pictures and axe put styles of their own in the page in WebKit. What the policy says of those isn't about the page. */
async function apart(page, work) {
  const were = await page.evaluate(() => window.violations.length);
  const done = await work();
  await page.evaluate((were) => void (window.violations.length = were), were);
  return done;
}
const scroller = (page) => page.locator("main .overflow-y-auto").first();
const place = (page) => scroller(page).evaluate((el) => el.scrollTop);
async function fits(page, name) {
  const facts = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect(), shown = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
    const inside = (el) => !el.closest(".wide");
    return {
      wide: [...document.querySelectorAll("header *, nav *, main *, dialog *")].filter((el) => shown(el) && inside(el) && box(el).right > innerWidth + 1).map((el) => el.textContent.slice(0, 60)),
      small: [...document.querySelectorAll("a, button, summary")].filter((el) => shown(el) && !el.closest(".chorale-md") && (box(el).width < 44 || box(el).height < 44)).map((el) => el.textContent),
      squeezed: [...document.querySelectorAll("h1, h2, h3")].filter((el) => shown(el) && !el.closest(".chorale-md") && box(el).width < 4 * parseFloat(getComputedStyle(el).fontSize) && el.scrollHeight > 2 * parseFloat(getComputedStyle(el).lineHeight)).map((el) => el.textContent),
      under: document.querySelector("main").scrollHeight > document.querySelector("main").clientHeight + 1,
    };
  });
  assert.deepEqual(facts, { wide: [], small: [], squeezed: [], under: false }, name);
  const { violations } = await apart(page, () => new AxeBuilder({ page }).analyze());
  assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 160)]), [], name);
}

for (const [width, size] of [[320, 20], [320, 30], [390, 20], [390, 30]])
  test(`the shelf, a project and a file fit at ${width} wide, ${size} px`, async () => {
    const { page, card, fold, title, close } = await open({ width, size, height: 640, notes: { "pretend-kettle": [{ author: "Kit", at: 1, text: "See notes/lid.md\nand anunbrokenwordanunbrokenwordanunbrokenwordanunbrokenword" }] } });
    const shot = (name) => apart(page, () => page.screenshot({ path: `${shots}${name}-${width}-${size}.png` }));
    await fold("Around the house").tap();
    await card("The pretend kettle").waitFor();
    await scroller(page).evaluate((el) => (el.scrollTop = 0));
    await shot("shelf");
    await fits(page, "shelf");
    await card("The pretend kettle").tap();
    await title("The pretend kettle").waitFor();
    await shot("project");
    await page.getByRole("button", { name: "Read about the lid" }).tap();
    await fold("In the margin").tap();
    await page.getByText("anunbrokenword").waitFor();
    for (const name of ["See the start", "Loose thoughts", "Where this was written down"]) await fold(name).tap();
    await fits(page, "project");
    await fold("In the margin").scrollIntoViewIfNeeded();
    await shot("margin");
    await page.getByRole("heading", { name: "Talk about this" }).evaluate((el) => el.scrollIntoView());
    await shot("talk");
    await page.locator("#thought").scrollIntoViewIfNeeded();
    await shot("thought");
    await page.getByRole("button", { name: "Read the files" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Kettle notes" }).waitFor();
    // The sheet settles in.
    await page.waitForTimeout(400);
    await shot("files");
    await fits(page, "files");
    await page.getByRole("button", { name: "The lid" }).tap();
    await page.getByText("Nine across.").waitFor();
    await shot("file");
    await fits(page, "file");
    await close();
  });

test("Chorale's projects and the ones kept elsewhere are on one shelf, in their groups", async () => {
  const { page, card, fold, close } = await open();
  await fold("Around the house").waitFor();
  assert.deepEqual(await page.locator("summary").allInnerTexts(), ["Up next", "Chorale", "Around the house"]);
  assert.equal(await page.locator("[data-card]").count(), chorale.projects.length + 2);
  assert.equal(await card("The pretend kettle").isVisible(), false, "only Chorale's group is open to begin with");
  assert.equal(await card("The pretend quilt").isVisible(), true, "one without a group sits under its state");
  assert.deepEqual([...new Set(world.asked)].sort(), ["GET /api/projects", "GET /api/shelf"], "nothing else is asked for");
  await close();
});

for (const way of ["button", "browser"])
  test(`going back by ${way} returns to the same card and place, and forward to the place in a project`, async () => {
    const { page, card, fold, title, back, close } = await open();
    await fold("Around the house").tap();
    await card("The pretend kettle").scrollIntoViewIfNeeded();
    const was = await place(page);
    assert.ok(was > 0);
    await card("The pretend kettle").tap();
    await title("The pretend kettle").waitFor();
    assert.equal(await page.title(), "The pretend kettle · Chorale");
    await page.waitForFunction(() => document.activeElement.tagName === "H1");
    assert.equal(await place(page), 0);
    // Long enough for the scroll to be heard, as it is for a person.
    await scroller(page).evaluate((el) => new Promise((done) => ((el.scrollTop = 300), setTimeout(done, 100))));
    await (way === "button" ? back.tap() : page.goBack());
    await card("The pretend kettle").waitFor();
    assert.deepEqual([await place(page), await page.evaluate(() => document.activeElement.dataset.card), await page.title()], [was, "card pretend-kettle", "Projects · Chorale"]);
    await page.goForward();
    await title("The pretend kettle").waitFor();
    assert.equal(await place(page), 300);
    // By the bar it is a new visit, and the group stays as it was left.
    await page.getByRole("link", { name: "Singers" }).tap();
    await page.getByRole("link", { name: "Projects" }).tap();
    await card("The pretend kettle").waitFor();
    assert.equal(await page.title(), "Projects · Chorale");
    await close();
  });

test("something new is marked until the project is opened, never on a first visit, and private words are never stored", async () => {
  const { page, card, fold, title, back, close } = await open();
  await fold("Around the house").tap();
  await card("The pretend kettle").tap();
  await title("The pretend kettle").waitFor();
  await back.tap();
  await card("The pretend kettle").waitFor();
  assert.equal(await page.getByText("Something new").count(), 0);
  world.own = [kettle({ mark: "cccc", changed: "SECRET-CHANGED The right whistle came." }), quilt];
  await page.reload();
  await fold("Around the house · New").tap();
  await card("Something new here").tap();
  await title("The pretend kettle").waitFor();
  await back.tap();
  await card("The pretend kettle").waitFor();
  assert.equal(await page.getByText("Something new").count(), 0);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])), /SECRET/);
  await close();
});

test("a direct link waits for its project, and one that isn't there or a strange address opens the shelf", async () => {
  const slow = await open({ at: "?project=pretend-kettle", wait: { "/api/shelf": 700 } });
  await slow.page.getByText("Opening this one…").waitFor();
  await slow.title("The pretend kettle").waitFor();
  await slow.back.tap();
  await slow.fold("Around the house").waitFor();
  assert.equal(new URL(slow.page.url()).search, "");
  await slow.close();
  for (const at of ["?project=nobody-knows", "?project=..%2Fx", "?project=__proto__"]) {
    const { page, fold, title, close } = await open({ at });
    await title("Projects").waitFor();
    await fold("Around the house").waitFor();
    assert.equal(await page.locator("[data-card]").count(), chorale.projects.length + 2);
    await close();
  }
});

test("projects that arrive late move nothing that is being typed, read or tapped", async () => {
  const { page, fold, close } = await open({ wait: { "/api/shelf": 1500 } });
  const box = page.locator("#thought"), at = () => box.evaluate((el) => el.getBoundingClientRect().top);
  await fold("Chorale").waitFor();
  await box.click();
  await page.keyboard.type("Half a");
  const was = await at();
  await fold("Around the house").waitFor();
  assert.ok(Math.abs((await at()) - was) <= 1, `the box moved by ${(await at()) - was}`);
  await page.keyboard.type(" thought");
  assert.equal(await box.inputValue(), "Half a thought");
  await close();

  const held = await open({ wait: { "/api/shelf": 600 } });
  await held.fold("Chorale").waitFor();
  await held.page.mouse.move(100, 300);
  await held.page.mouse.down();
  await held.page.waitForTimeout(1200);
  assert.equal(await held.fold("Around the house").count(), 0, "not under a finger");
  await held.page.mouse.up();
  await held.fold("Around the house").waitFor();
  await held.close();
});

const look = (page) => page.evaluate(() => {
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
});
test("out of reach keeps what was read, and a refusal takes it away and is said", async () => {
  const { page, card, fold, title, close } = await open();
  await fold("Around the house").tap();
  world.fail = { "/api/shelf": 503 };
  await look(page);
  await page.getByText("Your other projects can’t be read right now. What’s here may be out of date.").waitFor();
  assert.equal(await card("The pretend kettle").count(), 1);
  world.fail = { "/api/shelf": 403 };
  await look(page);
  await page.getByText("Access to your other projects was refused (403).").waitFor();
  assert.equal(await page.getByText("pretend").count(), 0);
  assert.equal(await page.locator("[data-card]").count(), chorale.projects.length);
  // Dropped next, it doesn't bring them back.
  world.fail = { "/api/shelf": 0 };
  await look(page);
  await page.getByText("Your other projects can’t be read right now.", { exact: true }).waitFor();
  assert.equal(await page.getByText("pretend").count(), 0);
  world.fail = { "/api/shelf": 403, "/api/projects": 403 };
  await look(page);
  await page.getByText("This device isn’t allowed to read your projects.").waitFor();
  assert.equal(await page.locator("[data-card]").count(), 0);
  await title("Projects").waitFor();
  await close();

  // A project that is open goes too.
  const one = await open({ at: "?project=pretend-kettle" });
  await one.title("The pretend kettle").waitFor();
  world.fail = { "/api/shelf": 403 };
  await look(one.page);
  await one.page.getByText("Access to your other projects was refused (403).").waitFor();
  assert.equal(await one.page.getByText("SECRET").count(), 0);
  await one.close();
});

const everything = { "/api/projects": 403, "/api/shelf": 403, "/api/margins": 403, "/api/reader": 403, "/api/talk/agents": 403 };
const forgotten = async (page) => {
  await page.waitForFunction(() => !/SECRET|pretend|Mind the lid/.test(document.body.innerText));
  await page.getByText("This device isn’t allowed to read your projects.").waitFor();
};
test("Chorale's list refused takes the private projects too, even when their own shelf is only out of reach", async () => {
  for (const at of ["", "?project=pretend-kettle"]) {
    const { page, card, title, close } = await open({ at });
    await (at ? title("The pretend kettle") : card("The pretend quilt")).waitFor();
    world.fail = { "/api/projects": 403, "/api/shelf": 0 };
    await look(page);
    await forgotten(page);
    assert.equal(await page.locator("[data-card]").count(), 0);
    // Nor do they come back while Chorale's own stay refused.
    world.fail = { "/api/projects": 403 };
    await look(page);
    await page.waitForTimeout(500);
    await forgotten(page);
    await close();
  }
});

for (const [where, press] of Object.entries({
  "opening the margin": ({ fold }) => fold("In the margin").tap(),
  "reading the files": ({ page }) => page.getByRole("button", { name: "Read the files" }).tap(),
  "looking for a singer": ({ page }) => page.getByRole("button", { name: "Talk to Wren" }).tap(),
  "leaving a note": ({ page }) => page.getByRole("button", { name: "Leave a note", exact: true }).tap(),
}))
  for (const [how, shelves] of Object.entries({ refused: {}, "out of reach": { "/api/projects": 0, "/api/shelf": 0 } }))
    test(`a refusal met while ${where} takes the project away, with the shelves ${how}`, async () => {
      const stage = await open({ at: "?project=pretend-kettle", notes: { "pretend-kettle": [{ author: "Kit", at: 1, text: "Mind the lid." }] } });
      const { page, fold, title, close } = stage;
      await title("The pretend kettle").waitFor();
      if (where === "leaving a note") {
        await fold("In the margin").tap();
        await page.getByText("Mind the lid.").waitFor();
        await page.getByLabel("Leave a note for the next singer").fill("Kept words");
      }
      world.fail = { ...everything, ...shelves };
      await press(stage);
      await page.waitForFunction(() => !/SECRET|pretend|Mind the lid/i.test(document.body.innerText));
      await page.getByText(how === "refused" ? "This device isn’t allowed to read your projects." : "Chorale’s list of projects couldn’t be read.").waitFor();
      assert.equal(await page.evaluate(() => sessionStorage.getItem("chorale-margin-draft:pretend-kettle")), where === "leaving a note" ? "Kept words" : null);
      await close();
    });

for (const [how, slow] of [["already read", false], ["still being read", true]])
  test(`a refusal that passes gives back a margin ${how}`, async () => {
    const { page, fold, title, close } = await open({ at: "?project=pretend-kettle", notes: { "pretend-kettle": [{ author: "Kit", at: 1, text: "Mind the lid." }] } });
    await title("The pretend kettle").waitFor();
    if (slow) world.wait = { "/api/margins": 700 };
    await fold("In the margin").tap();
    await page.getByText(slow ? "Reading…" : "Mind the lid.").waitFor();
    await page.getByLabel("Leave a note for the next singer").fill("Kept words");
    // Only this one thing is refused, and the projects may still be read.
    world.fail = { "/api/reader": 403 };
    world.asked.length = 0;
    await page.getByRole("button", { name: "Read the files" }).tap();
    while (!world.asked.some((ask) => ask.startsWith("GET /api/reader"))) await page.waitForTimeout(20);
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Close" }).tap();
    await page.getByText("Mind the lid.").waitFor();
    assert.equal(await page.getByText("Reading…").count(), 0);
    assert.equal(await page.getByLabel("Leave a note for the next singer").inputValue(), "Kept words");
    assert.ok(world.asked.length <= 5, world.asked.join(", "));
    await close();
  });

test("a refusal is asked about once and not again and again", async () => {
  const { page, fold, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  world.asked.length = 0;
  world.fail = everything;
  await fold("In the margin").tap();
  await forgotten(page);
  await page.waitForTimeout(1000);
  assert.ok(world.asked.length <= 5, world.asked.join(", "));
  await close();
});

test("a shelf already on its way when access is refused doesn't bring the private words back", async () => {
  const { page, fold, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  world.wait = { "/api/shelf": 900, "/api/projects": 900 };
  world.asked.length = 0;
  // This look was allowed when it was asked for, so the server answers it with everything.
  world.late = true;
  await look(page);
  // Both have reached the server, not only left the page.
  while (!["GET /api/projects", "GET /api/shelf"].every((ask) => world.asked.includes(ask))) await page.waitForTimeout(20);
  world.wait = {};
  world.fail = everything;
  await fold("In the margin").tap();
  await forgotten(page);
  await page.waitForTimeout(1300);
  await forgotten(page);
  await close();
});

test("a note saved after she has gone leaves no old margin behind", async () => {
  const { page, fold, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  await fold("In the margin").tap();
  await page.getByText("No notes yet.").waitFor();
  let free;
  world.keep = new Promise((done) => (free = done));
  await page.getByLabel("Leave a note for the next singer").fill("From Cami");
  // Two presses at once are one note.
  await page.getByRole("button", { name: "Leave a note", exact: true }).evaluate((el) => (el.click(), el.click()));
  await page.getByText("Saving…").waitFor();
  await page.getByRole("link", { name: "Singers" }).tap();
  free();
  await page.waitForTimeout(300);
  world.notes["pretend-kettle"].push({ author: "Kit", at: 1, text: "And one from Kit" });
  await page.goBack();
  await fold("In the margin").tap();
  await page.getByText("And one from Kit").waitFor();
  assert.equal(world.asked.filter((ask) => ask === "POST /api/margins").length, 1);
  await close();
});

test("a slow answer about a singer never takes her away from what she has begun", async () => {
  const { page, title, close } = await open({ at: "?project=pretend-kettle", wait: { "/api/talk/agents": 600 } });
  await title("The pretend kettle").waitFor();
  const press = page.getByRole("button", { name: "Talk to Wren" });
  await press.tap();
  await page.locator("#thought").click();
  await page.keyboard.type("Half a");
  await notice(page, "Wren is here. Press “Talk to Wren” again when you’re ready.");
  await page.keyboard.type(" thought");
  assert.equal(await page.locator("#thought").inputValue(), "Half a thought");
  assert.match(page.url(), /project=pretend-kettle$/);
  // Some browsers leave focus in the box when a button is pressed.
  await page.locator("#thought").focus();
  await press.evaluate((el) => el.click());
  await page.getByRole("textbox", { name: "Message Wren" }).waitFor();
  await close();
});

test("when Chorale's list can't be read the others still show, a thought still works, and it can be tried again", async () => {
  const { page, fold, card, close } = await open({ fail: { "/api/projects": 503 }, unread: 1 });
  await page.getByText("Chorale’s list of projects couldn’t be read.").waitFor();
  await fold("Around the house").waitFor();
  await page.getByText("One project’s note couldn’t be read, so it isn’t shown.").waitFor();
  await page.locator("#thought").fill("Still here");
  await page.getByRole("button", { name: "Keep this thought" }).tap();
  await page.getByText("Kept in this browser. Nothing else happened.").waitFor();
  world.fail = {};
  await page.getByRole("button", { name: "Try again" }).tap();
  await card(chorale.projects.find(({ id }) => id === "phone-reader").title).waitFor();
  await close();
  const off = await open({ fail: { "/api/projects": 404, "/api/shelf": 404 } });
  await off.page.getByText("Projects are switched off here on the Mac. The phone page still has them.").waitFor();
  await off.close();
});

test("a thought stays with its project in this browser, and can be put back", async () => {
  const { page, card, fold, title, back, close } = await open();
  const box = page.locator("#thought"), kept = page.getByRole("list", { name: "Thoughts you kept" }).locator("p");
  await box.fill("For the shelf");
  await fold("Around the house").tap();
  await card("The pretend kettle").tap();
  await title("The pretend kettle").waitFor();
  assert.equal(await box.inputValue(), "");
  for (const one of ["First", "Second"]) {
    await box.fill(one);
    await box.press("Control+Enter");
  }
  assert.deepEqual(await kept.allInnerTexts(), ["Second", "First"]);
  await page.getByRole("button", { name: "Remove: First" }).tap();
  const undo = page.getByRole("button", { name: "Put it back" });
  await page.waitForFunction(() => document.activeElement.textContent === "Put it back");
  await undo.press("Enter");
  assert.deepEqual(await kept.allInnerTexts(), ["Second", "First"]);
  await box.fill("Half");
  await page.reload();
  await title("The pretend kettle").waitFor();
  assert.deepEqual([await box.inputValue(), await kept.allInnerTexts()], ["Half", ["Second", "First"]]);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("chorale-return-thoughts:pretend-kettle"))), { thoughts: ["Second", "First"], halves: ["Half"] }, "the phone page reads the same");
  await back.tap();
  await fold("Chorale").waitFor();
  assert.equal(await box.inputValue(), "For the shelf");
  assert.deepEqual(world.asked.filter((ask) => !/^GET \/api\/(projects|shelf)$/.test(ask)), []);
  await close();
});

test("a margin is read when it is opened, and a note is kept once, however she leaves", async () => {
  const { page, fold, title, close } = await open({ at: "?project=pretend-kettle", notes: { "pretend-kettle": [{ author: "Kit", at: 1, text: "Mind the lid." }] } });
  const margins = () => world.asked.filter((ask) => ask.includes("margins"));
  await title("The pretend kettle").waitFor();
  assert.deepEqual(margins(), []);
  await fold("In the margin").tap();
  await page.getByText("Mind the lid.").waitFor();
  const box = page.getByLabel("Leave a note for the next singer"), leave = page.getByRole("button", { name: "Leave a note", exact: true });
  await box.fill("The whistle is nine across.");
  world.fail = { "/api/margins": 503 };
  await leave.tap();
  await page.getByText("Couldn’t confirm. Read again before retrying.").waitFor();
  world.fail = { "/api/margins": 413 };
  await leave.tap();
  await page.getByText("That note is too long. Try a shorter one.").waitFor();
  world.fail = {};
  await page.reload();
  await fold("In the margin").tap();
  assert.equal(await box.inputValue(), "The whistle is nine across.", "the half-written note outlasts a reload");
  let free;
  world.keep = new Promise((done) => (free = done));
  world.asked.length = 0;
  await leave.tap();
  await page.getByText("Saving…").waitFor();
  // Away and back while it is on its way.
  await page.getByRole("link", { name: "Singers" }).tap();
  await page.goBack();
  await fold("In the margin").tap();
  await page.getByText("Saving…").waitFor();
  assert.equal(await leave.getAttribute("aria-disabled"), "true");
  free();
  await page.getByText("The whistle is nine across.").first().waitFor();
  await page.waitForFunction(() => !document.querySelector("details textarea").value);
  assert.equal(margins().filter((ask) => ask.startsWith("POST")).length, 1);
  assert.deepEqual(await page.getByRole("list", { name: "Notes in the margin" }).locator("strong").allInnerTexts(), ["Cami", "Kit"]);
  assert.deepEqual(world.sent, [], "nobody is called");
  await close();
});

test("files open from the list or from words, one leads to another, and Back returns to the same place", async () => {
  const { page, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  const sheet = page.getByRole("dialog"), inside = () => sheet.evaluate((el) => el.scrollTop);
  const files = page.getByRole("button", { name: "Read the files" });
  await files.press("Enter");
  await sheet.getByText("One file can’t be read here.").waitFor();
  assert.deepEqual(await sheet.locator("li button span:first-child").allInnerTexts(), documents.map(({ name }) => name));
  await sheet.getByRole("button", { name: "Kettle notes" }).tap();
  await sheet.getByRole("heading", { name: "Kettle notes" }).waitFor();
  assert.equal(await sheet.getByText("Kettle notes").count(), 1, "the first heading isn't said twice");
  assert.equal(await sheet.locator("img").count(), 0, "a file is only words");
  const link = sheet.locator(".open-file");
  await link.scrollIntoViewIfNeeded();
  const was = await inside();
  assert.ok(was > 100);
  await link.press("Enter");
  await sheet.getByText("Nine across.").waitFor();
  await page.waitForFunction(() => document.activeElement.textContent === "The size");
  assert.ok((await inside()) > 100, "the heading it named is in sight");
  await sheet.getByRole("button", { name: "Back" }).tap();
  await link.waitFor();
  assert.equal(await inside(), was);
  await sheet.getByRole("button", { name: "Back" }).tap();
  await sheet.getByRole("button", { name: "plain.txt" }).tap();
  await sheet.getByText("# not a heading\n  two spaces").waitFor();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Read the files");
  // From words, by the only file that can be meant.
  await page.locator("article .open-file").filter({ hasText: "home/notes/lid.md" }).first().tap();
  await sheet.getByRole("heading", { name: "The lid" }).waitFor();
  assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]).includes("Nine across")), false);
  await close();
});

test("a file that can't be read says why, and can be tried again only when that could help", async () => {
  const { page, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  const sheet = page.getByRole("dialog"), again = sheet.getByRole("button", { name: "Try again" });
  for (const [status, said, tries] of [[404, "This isn’t a file that can be opened here.", 0], [503, "This file can’t be read right now.", 1]]) {
    world.fail = { "/api/reader": status };
    await page.getByRole("button", { name: "Read the files" }).tap();
    await sheet.getByRole("alert").filter({ hasText: said }).waitFor();
    assert.equal(await again.count(), tries);
    if (!tries) await sheet.getByRole("button", { name: "Close" }).tap();
  }
  world.fail = {};
  await again.tap();
  await sheet.getByRole("button", { name: "The lid" }).waitFor();
  await close();
});

const notice = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
test("talking about a project opens its last singer with a start in the box, unsent, and Back returns to it", async () => {
  const { page, title, close } = await open({ at: "?project=pretend-kettle" });
  await title("The pretend kettle").waitFor();
  assert.equal(world.asked.some((ask) => ask.includes("talk")), false, "nobody is looked for until she asks");
  const button = page.getByRole("button", { name: "Talk to Wren" });
  await button.scrollIntoViewIfNeeded();
  const was = await place(page);
  await button.tap();
  const box = page.getByRole("textbox", { name: "Message Wren" });
  await notice(page, "The project is in the box. Change it as you like. Nothing goes until you send it.");
  assert.equal(await box.inputValue(), "I’d like to talk about “The pretend kettle”.\nThe project: ?view=projects&project=pretend-kettle\nNotes in its margins: chorale margins pretend-kettle\n\n");
  assert.deepEqual(world.sent, []);
  await page.getByRole("button", { name: "The project", exact: true }).tap();
  await title("The pretend kettle").waitFor();
  assert.equal(await place(page), was);
  // A start she then changed is hers.
  await box.waitFor({ state: "detached" });
  await page.goForward();
  await box.waitFor();
  await box.fill("My own words");
  await page.goBack();
  await button.tap();
  await notice(page, "You’d already started a message here, so it was left alone.");
  assert.deepEqual([await box.inputValue(), world.sent], ["My own words", []]);
  await close();
});

test("June is only the one the Mac says, and any doubt about a name opens nobody", async () => {
  const cases = [
    [[{ ...singers()[1], june: undefined }], "June", "June isn’t running, and the Mac can’t say right now how to bring them back."],
    [[singers()[0], { ...singers()[0], address: "t5" }], "Wren", "More than one singer is called Wren right now"],
    [[{ ...singers()[0], face: null }], "Wren", "A terminal is called Wren, but the Mac can’t say it’s the same singer."],
    [[{ ...singers()[0], remote: true }], "Wren", "Wren runs on another Mac"],
    [[], "Wren", "Wren isn’t running, and there’s no sure way back to that conversation here."],
  ];
  const { page, title, close } = await open({ at: "?project=pretend-kettle", away: { singers: [], june: null } });
  await title("The pretend kettle").waitFor();
  for (const [here, name, said] of cases) {
    world.singers = here;
    await page.getByRole("button", { name: "Talk to " + name }).tap();
    await notice(page, said);
    // The list here shows them all. Nothing on this page leads to the phone page's choir.
    assert.equal(await page.getByRole("link", { name: "See all singers" }).count(), /More than one|A terminal is/.test(said) ? 1 : 0, said);
    assert.equal(await page.locator('a[href*="view=agents"]').count(), 0);
  }
  world.singers = [singers()[0], { ...singers()[0], address: "t5" }];
  await page.getByRole("button", { name: "Talk to Wren" }).tap();
  await page.getByRole("link", { name: "See all singers" }).tap();
  await page.getByRole("link", { name: "Wren’s profile" }).first().waitFor();
  assert.equal(new URL(page.url()).search, "");
  await page.goBack();
  await title("The pretend kettle").waitFor();
  world.fail = { "/api/talk/agents": 0 };
  await page.getByRole("button", { name: "Talk to June" }).tap();
  await notice(page, "Can’t reach the Mac. Nobody was opened. You can try again.");
  world.fail = {};
  world.singers = [{ ...singers()[1], address: "t4", june: undefined }, singers()[1]];
  await page.getByRole("button", { name: "Talk to June" }).tap();
  await page.getByRole("textbox", { name: "Message June" }).waitFor();
  assert.match(page.url(), /agent=t2$/);
  await close();
});

const goneWren = (extra) => ({ id: "1893456000000-0123456789ab", name: "Wren", canCall: true, ...extra });
const talkTo = (page, name) => page.getByRole("button", { name: "Talk to " + name }).tap();
async function withNobody(more) {
  const stage = await open({ at: "?project=pretend-kettle", singers: [], ...more });
  await stage.title("The pretend kettle").waitFor();
  assert.equal(world.asked.some((ask) => ask.includes("away")), false, "nobody is looked for until she asks");
  return stage;
}

test("someone who has gone home is called back only by a press of its own, which opens, starts and sends nothing", async () => {
  const { page, close } = await withNobody({ away: { singers: [goneWren()], june: null } });
  await talkTo(page, "Wren");
  await notice(page, "Wren has gone home. Calling back opens their conversation again on the Mac.");
  assert.deepEqual(world.called, []);
  const call = page.getByRole("button", { name: "Call Wren back" });
  await call.evaluate((el) => (el.click(), el.click()));
  await notice(page, "Wren is on the way back. Press “Talk to Wren” in a moment.");
  assert.deepEqual(world.called, [{ id: goneWren().id, act: "call" }]);
  assert.equal(await call.count(), 0);
  assert.match(page.url(), /project=pretend-kettle$/);
  assert.deepEqual([world.sent, await page.evaluate(() => Object.keys(localStorage).filter((key) => /draft/i.test(key)))], [[], []]);
  world.singers = singers();
  await talkTo(page, "Wren");
  await page.getByRole("textbox", { name: "Message Wren" }).waitFor();
  assert.deepEqual(world.sent, []);
  await close();
});

test("a call the Mac turns down says why, and one whose answer is lost isn't pressed again by mistake", async () => {
  const { page, close } = await withNobody({ away: { singers: [goneWren()], june: null }, answer: () => "Their folder has gone." });
  const call = page.getByRole("button", { name: "Call Wren back" });
  // Counted as the page asks. Chromium repeats a request by itself when a connection drops, and the Mac takes an ID once.
  let asked = 0;
  page.on("request", (one) => void (one.method() === "POST" && asked++));
  await talkTo(page, "Wren");
  await call.tap();
  await notice(page, "Wren: Their folder has gone. Press “Talk to Wren” to look again.");
  assert.equal(await call.count(), 0);
  world.answer = () => 0;
  await talkTo(page, "Wren");
  await call.tap();
  await notice(page, "Not confirmed. Press “Talk to Wren” to look again before calling.");
  assert.equal(await call.count(), 0);
  assert.equal(asked, 2);
  assert.ok(world.called.every(({ id, act }) => id === goneWren().id && act === "call"));
  await close();
});

test("a call refused while the projects may still be read says so", async () => {
  const { page, close } = await withNobody({ away: { singers: [goneWren()], june: null }, answer: () => 403 });
  await talkTo(page, "Wren");
  await page.getByRole("button", { name: "Call Wren back" }).tap();
  await notice(page, "The Mac refused that call. Press “Talk to Wren” to look again.");
  await close();
});

test("where calling back is off, and for June, the command for the Mac is shown to copy", async () => {
  const command = "cd '/pretend/" + "long-folder/".repeat(12) + "' && claude --resume 00000000-0000-4000-8000-000000000002";
  for (const [width, size] of [[390, 20], [320, 30]]) {
    const { page, close } = await withNobody({ width, size, away: { singers: [goneWren({ canCall: false, command })], june: { running: false, command: "codex resume made-up" } } });
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => void (window.copied = words) } }));
    await talkTo(page, "Wren");
    await notice(page, "Wren has gone home. This command resumes them on the Mac.");
    assert.equal(await page.getByRole("button", { name: /Call/ }).count(), 0);
    await page.getByRole("button", { name: "Copy the command" }).tap();
    await page.waitForFunction((words) => window.copied === words, command);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByText(command).scrollIntoViewIfNeeded();
    await apart(page, () => page.screenshot({ path: join(shots, `gone-${width}-${size}.png`) }));
    assert.deepEqual((await apart(page, () => new AxeBuilder({ page }).analyze())).violations, []);
    await talkTo(page, "June");
    await notice(page, "June isn’t running right now. This command resumes June on the Mac.");
    await page.getByText("codex resume made-up").waitFor();
    assert.equal(await page.getByText(command).count(), 0);
    assert.equal(await page.evaluate((words) => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes(words), "resume"), false);
    await close();
  }
});

test("any doubt about who has gone offers no way back", async () => {
  const { page, close } = await withNobody();
  const wren = "Wren isn’t running, and ", june = "June isn’t running, and ";
  for (const [away, name, said] of [
    [{ singers: [goneWren(), goneWren({ id: "1893456000000-ba9876543210" })], june: null }, "Wren", wren + "there’s no sure way back"],
    [{ singers: [goneWren({ name: "Rowan" })], june: null }, "Wren", wren + "there’s no sure way back"],
    [{ singers: [goneWren({ canCall: false })], june: null }, "Wren", "Wren has gone home, and no way back was written down."],
    [{ singers: [goneWren({ canCall: false, unsure: true })], june: null }, "Wren", "Wren went home, but the Mac can’t say whether their conversation is still open there."],
    [{ singers: [goneWren({ name: "June" })], june: null }, "June", june + "the Mac can’t say right now"],
    [{ singers: [], june: { running: false } }, "June", june + "no way back was written down."],
    [{ singers: [], june: { running: true } }, "June", "The Mac can’t agree on whether June is running"],
    [{ singers: "nonsense" }, "Wren", wren + "the Mac can’t say right now"],
  ]) {
    world.away = away;
    await talkTo(page, name);
    await notice(page, said);
    assert.equal(await page.getByRole("button", { name: /^(Call|Copy the)/ }).count(), 0, said);
  }
  for (const status of [0, 503, 404]) {
    world.fail = { "/api/away": status };
    await talkTo(page, "Wren");
    await notice(page, wren + "the Mac can’t say right now");
  }
  await close();
});

for (const when of ["looking", "calling"])
  test(`access refused while ${when} for someone who has gone takes the project away`, async () => {
    const { page, close } = await withNobody({ away: { singers: [goneWren()], june: null } });
    if (when === "calling") {
      await talkTo(page, "Wren");
      await page.getByRole("button", { name: "Call Wren back" }).waitFor();
      world.answer = () => 403;
    }
    world.fail = { "/api/projects": 403, "/api/shelf": 403, ...(when === "looking" && { "/api/away": 403 }) };
    await (when === "calling" ? page.getByRole("button", { name: "Call Wren back" }).tap() : talkTo(page, "Wren"));
    await forgotten(page);
    await close();
  });

test("a singer found after she has gone elsewhere opens nothing", async () => {
  const { page, title, close } = await open({ at: "?project=pretend-kettle", wait: { "/api/talk/agents": 800 } });
  await title("The pretend kettle").waitFor();
  await page.getByRole("button", { name: "Talk to Wren" }).tap();
  await page.getByRole("link", { name: "Green Room" }).tap();
  await page.waitForTimeout(1300);
  assert.match(page.url(), /\/room$/);
  await close();
});

test("with the keyboard up, the header and bar make way for a thought", async () => {
  const { page, close } = await open({ width: 320, size: 30, before: () => {
    const view = window.visualViewport, real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height").get;
    Object.defineProperty(view, "height", { get: () => real.call(view) - (window.keyboard ?? 0) });
  } });
  const box = page.locator("#thought");
  await box.click();
  await page.evaluate(() => ((window.keyboard = 300), visualViewport.dispatchEvent(new Event("resize"))));
  await page.locator("header").waitFor({ state: "hidden" });
  assert.equal(await page.locator("nav").count(), 0);
  await page.evaluate(() => ((window.keyboard = 0), visualViewport.dispatchEvent(new Event("resize"))));
  await page.locator("nav").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "thought");
  await close();
});
