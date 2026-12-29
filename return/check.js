import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { buildPage } from "./build.js";
import { buildIndex } from "./index/index.js";
import { dayOf, readShelf } from "./page/shelf.js";

const near = (name) => new URL(name, import.meta.url);
const shots = near("../artifacts/return-shots/");
await Promise.all([buildPage(), mkdir(shots, { recursive: true })]);
const html = await readFile(near("../artifacts/return/index.html"), "utf8");
// The real shelf, and a made-up one for what the real one happens not to show.
const real = buildIndex(fileURLToPath(near("selection.json")));
const fixture = await readFile(near("fixtures/projects.json"), "utf8");
const made = JSON.parse(fixture);
const project = (more) => ({ id: "a", title: "A", stopped: "", changed: "", returnLabel: "", source: "", ideas: [], updated: "", passages: [], ...more });

test("The page reads everything the index writes, and the made-up shelf too", () => {
  for (const shelf of [real, made]) {
    const { projects, unread } = readShelf(shelf);
    assert.equal(unread, 0);
    assert.deepEqual(projects, shelf.projects);
    for (const p of projects) assert.ok(dayOf(p.updated) || p.updated === "", p.id);
  }
});
test("Only the readable parts of a note are kept", () => {
  const one = { note: "N", heading: 3, path: "n.md", blocks: [{ text: "Words" }, { items: ["a", 1] }, null, { text: " " }] };
  const { projects } = readShelf({ version: 1, projects: [project({ passages: [one, { ...one, path: "" }, { ...one, blocks: [] }, null] }), project({ id: "b", passages: "x" })] });
  assert.deepEqual(projects.map((p) => p.passages), [[{ note: "N", heading: "", path: "n.md", blocks: [{ text: "Words" }, { items: ["a"] }] }], []]);
});
test("Entries that can't be read are left out and counted", () => {
  const { projects, unread } = readShelf({ version: 1, projects: [
    project({ ideas: ["one", 2, " "] }), project({ title: "Same id" }), project({ id: "b", stopped: null }), null, project({ id: "c", ideas: "x" }),
  ] });
  assert.deepEqual(projects, [project({ ideas: ["one"] })]);
  assert.equal(unread, 4);
  for (const wrong of [null, [], { version: 2, projects: [] }, { version: 1 }]) assert.throws(() => readShelf(wrong));
});
test("A day is said plainly, and a wrong one isn't guessed", () => {
  const now = new Date(2026, 11, 26);
  assert.equal(dayOf("2026-12-05", now), "Saturday, December 5");
  assert.equal(dayOf("2025-12-05", now), "Friday, December 5, 2025");
  assert.equal(dayOf("2026-12-05T17:00:00Z", now), "Saturday, December 5");
  for (const wrong of ["", "2026-02-31", "soon", "2026-13-01"]) assert.equal(dayOf(wrong, now), "", wrong);
});

const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());

async function open(t, { width = 320, height = 693, shelf = fixture, status = 200, hash = "", root = 100, before } = {}) {
  const answers = { shelf, status };
  const server = createServer((request, response) => {
    const list = request.url === "/projects.json";
    response.writeHead(list ? answers.status : 200, { "content-type": list ? "application/json" : "text/html" });
    response.end(list ? answers.shelf : html);
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const home = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: "Pacific/Auckland" });
  t.after(async () => {
    await context.close();
    server.close();
    server.closeAllConnections();
  });
  const page = await context.newPage(), errors = [], asked = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => /Content Security|Refused/.test(m.text()) && errors.push(m.text()));
  page.on("request", (r) => asked.push(r.method() + " " + r.url().split("#")[0]));
  await page.clock.setFixedTime(new Date("2026-12-26T12:00:00Z"));
  await page.addInitScript((root) => addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = root + "%")), root);
  if (before) await page.addInitScript(before);
  await page.goto(home + hash);
  await page.locator("h1").waitFor();
  return {
    page, answers,
    press: (name) => page.getByRole("button", { name, exact: true }).click(),
    card: (name) => page.getByRole("link", { name }),
    h1: () => page.locator("h1").innerText(),
    focused: () => page.evaluate(() => document.activeElement.innerText || document.activeElement.id),
    close() {
      assert.deepEqual(errors, []);
      for (const one of asked) assert.ok([`GET ${home}`, `GET ${home}projects.json`, "GET data:,"].includes(one), one);
    },
  };
}
/** Opens the folded groups, so that every card can be reached. */
async function unfold(page) {
  await page.locator("#shelf").waitFor();
  await page.evaluate(() => document.querySelectorAll("#shelf details").forEach((one) => (one.open = true)));
}
const troubles = (page) => page.evaluate(() => {
  const found = document.documentElement.scrollWidth > innerWidth ? ["the page scrolls sideways"] : [];
  for (const el of document.querySelectorAll("main *")) {
    const box = el.getBoundingClientRect(), name = el.tagName + " " + el.textContent.slice(0, 30);
    if (!box.width) continue;
    if (box.right > innerWidth + 0.5 || box.left < 0) found.push("off the page: " + name);
    if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) found.push("cut: " + name);
    if (el.matches("button, a, summary, textarea") && box.height < 44) found.push("small: " + name);
    if (parseFloat(getComputedStyle(el).fontSize) < 20) found.push("small text: " + name);
  }
  return found;
});

describe("The shelf in a browser", { concurrency: 3, timeout: 60000 }, () => {
  for (const [name, size] of Object.entries({
    "320 pixels": { width: 320 },
    "320 pixels with text at twice the size": { width: 320, root: 200 },
    "desktop": { width: 1280, height: 820 },
    "desktop with text at twice the size": { width: 1280, height: 820, root: 200 },
  }))
    test(`Everything fits at ${name}`, async (t) => {
      const { page, card, close } = await open(t, { ...size, shelf: JSON.stringify(real) });
      const file = (what) => fileURLToPath(new URL(`${what}-${size.width}${size.root ? "-large" : ""}.png`, shots));
      await page.locator("#thought").fill("w".repeat(90));
      await page.locator("#keep").click();
      assert.deepEqual(await troubles(page), []);
      await page.locator("#clear").click();
      await page.screenshot({ path: file("shelf"), fullPage: true });
      for (const { id, title } of real.projects) {
        await unfold(page);
        await card(title).click();
        await page.locator("article").waitFor();
        assert.equal(await page.locator("article canvas").count(), 1, title + " has a drawing");
        await page.screenshot({ path: file(id), fullPage: true });
        for (const more of await page.locator("summary").all()) await more.click();
        await page.locator("article .main").click();
        assert.deepEqual(await troubles(page), [], title);
        await page.screenshot({ path: file(id + "-open"), fullPage: true });
        await page.getByRole("link", { name: "Back to the shelf" }).click();
      }
      close();
    });

  test("A project says where it stopped, what changed and the way back, in that order", async (t) => {
    const { page, card, press, close } = await open(t);
    assert.equal(await page.locator("#shelf a").count(), 4);
    assert.deepEqual(await page.locator("#shelf .letter").allInnerTexts(), ["A", "R", "H", "S"], "no drawing is made up for a project without one");
    await card("A scarf for the choir").click();
    const p = made.projects[0], text = await page.locator("article").innerText().then((all) => all.replaceAll("\u00a0", " "));
    let from = -1;
    for (const words of [p.title, "Saturday, December 5", p.stopped, p.changed, p.returnLabel, "Loose thoughts", "Where this was written down"]) {
      const at = text.indexOf(words, from + 1);
      assert.ok(at > from, `"${words}" is missing or out of order in:\n${text}`);
      from = at;
    }
    assert.equal(await page.getByText(p.ideas[0]).isVisible(), false, "loose thoughts wait to be opened");
    assert.equal(await page.getByText(p.source).isVisible(), false, "so does where it came from");
    await close();
  });

  test("The way back opens the project's real notes on the page, and closes them again", async (t) => {
    const { page, card, press, focused, close } = await open(t, { shelf: JSON.stringify(real) });
    for (const p of real.projects) {
      await unfold(page);
      await card(p.title).click();
      await page.locator("article h1", { hasText: p.title }).waitFor();
      assert.equal(await page.locator(".passage").first().isVisible(), false);
      await press(p.returnLabel);
      const [first] = p.passages, words = await page.locator("#way").innerText();
      assert.equal(await focused(), first.heading || first.note);
      for (const { path, blocks } of p.passages) {
        assert.ok(words.includes(path));
        for (const { text, items = [text] } of blocks) for (const one of items) assert.ok(words.includes(one), one);
      }
      await press("Close the note");
      assert.equal(await page.locator("#way").isVisible(), false);
      assert.equal(await focused(), p.returnLabel);
      await page.getByRole("link", { name: "Back to the shelf" }).click();
      await page.locator("#shelf").waitFor();
    }
    await close();
  });

  test("Thoughts and half-written ones stay with their own project", async (t) => {
    const { page, card, press, close } = await open(t);
    const thought = page.locator("#thought"), kept = () => page.locator("#thoughts p").allInnerTexts();
    const go = async (title) => {
      await page.getByRole("link", { name: "Back to the shelf" }).click();
      await page.locator("#shelf").waitFor();
      if (title) await card(title).click();
      if (title) await page.locator("article h1", { hasText: title }).waitFor();
    };
    await thought.fill("half, on the shelf");
    await card("Slow bread").click();
    await page.locator("article").waitFor();
    assert.equal(await thought.inputValue(), "");
    await thought.fill("rye");
    await press("Keep this thought");
    await thought.fill("half, on bread");
    await press("Remove: rye");
    await go("Herbs for the windowsill");
    assert.deepEqual([await thought.inputValue(), await kept()], ["", []]);
    assert.equal(await page.locator("#undo").isVisible(), false, "one project's undo is never offered in another");
    await thought.fill("chives");
    await press("Keep this thought");
    await page.reload();
    await page.locator("article").waitFor();
    assert.deepEqual([await thought.inputValue(), await kept()], ["", ["chives"]]);
    await press("Clear every thought");
    await go("Slow bread");
    assert.deepEqual([await thought.inputValue(), await kept()], ["half, on bread", []]);
    await go();
    assert.deepEqual([await thought.inputValue(), await kept()], ["half, on the shelf", []]);
    await close();
  });

  test("The keyboard reaches everything, and going back returns to the same card", async (t) => {
    const { page, h1, focused, close } = await open(t);
    const tab = async () => (await page.keyboard.press("Tab"), focused());
    assert.equal(await tab(), "Catch a thought");
    for (const { title } of made.projects) assert.ok((await tab()).includes(title), title);
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), "solid");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement.tagName === "H1");
    assert.equal(await h1(), "Herbs for the windowsill");
    assert.equal(await page.evaluate(() => scrollY), 0);
    assert.match(await page.title(), /^Herbs/);
    await page.goBack();
    await page.waitForFunction(() => document.activeElement.matches("#shelf a"));
    assert.match(await focused(), /Herbs for the windowsill/);
    assert.equal(await page.title(), "Your shelf");
    await page.goForward();
    await page.locator("article").waitFor();
    assert.equal(await tab(), "Go back to the windowsill plan", "the way back is the first stop after the title");
    await page.locator("h1").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focused(), "Back to the shelf");
    close();
  });

  test("A passing thought is kept, survives a reload, and can be cleared and put back", async (t) => {
    const { page, card, press, focused, close } = await open(t);
    const thoughts = () => page.locator("#thoughts p").allInnerTexts();
    const said = () => page.locator("#pocket-said").innerText();
    await press("Keep this thought");
    assert.deepEqual(await thoughts(), [], "an empty thought isn't kept");
    await press("Catch a thought");
    assert.equal(await focused(), "thought");
    await page.keyboard.type("A hat for");
    await page.keyboard.press("Enter");
    await page.keyboard.type("the <b>kettle</b>");
    await page.reload();
    assert.equal(await page.locator("#thought").inputValue(), "A hat for\nthe <b>kettle</b>", "half a thought is safe too");
    await page.locator("#thought").press("Meta+Enter");
    assert.deepEqual(await thoughts(), ["A hat for\nthe <b>kettle</b>"]);
    assert.equal(await said(), "Kept in this browser. Nothing else happened.");
    await page.locator("#thought").fill("Second");
    await press("Keep this thought");
    await page.reload();
    assert.deepEqual(await thoughts(), ["Second", "A hat for\nthe <b>kettle</b>"]);
    await press("Remove: Second");
    assert.equal((await thoughts()).length, 1);
    assert.equal(await focused(), "Put it back");
    await press("Put it back");
    assert.equal((await thoughts())[0], "Second");
    await press("Clear every thought");
    assert.deepEqual(await thoughts(), []);
    await press("Put them back");
    assert.equal((await thoughts()).length, 2);
    await press("Clear every thought");
    await page.reload();
    assert.deepEqual(await thoughts(), []);
    assert.equal(await page.locator("#clear").isVisible(), false);
    assert.equal(await page.locator("#undo").isVisible(), false);
    close();
  });

  test("Putting a thought back leaves alone what another tab has kept or cleared", async (t) => {
    const { page, press, close } = await open(t);
    const other = await page.context().newPage();
    await other.goto(page.url());
    const keep = async (tab, thought) => {
      await tab.locator("#thought").fill(thought);
      await tab.locator("#keep").click();
    };
    const saved = async () => {
      await other.reload();
      await other.locator("#shelf").waitFor();
      return other.locator("#thoughts p").allInnerTexts();
    };
    await keep(page, "first");
    await keep(page, "second");
    await press("Remove: first");
    await keep(other, "from the other tab");
    await press("Put it back");
    assert.deepEqual((await saved()).sort(), ["first", "from the other tab", "second"]);
    await press("Remove: first");
    await saved();
    await other.locator("#clear").click();
    await press("Put it back");
    assert.deepEqual(await saved(), ["first"], "only what this tab removed comes back");
    await keep(other, "unseen here");
    await press("Clear every thought");
    assert.deepEqual(await saved(), []);
    await press("Put them back");
    assert.deepEqual(await saved(), ["unseen here", "first"], "clearing can be undone whole, in its order");
    await close();
  });

  test("Half-written thoughts in two tabs never replace each other", async (t) => {
    const { page, close } = await open(t);
    const half = (tab) => tab.locator("#thought").inputValue();
    const another = async () => {
      const tab = await page.context().newPage();
      await tab.goto(page.url());
      await tab.locator("#shelf").waitFor();
      return tab;
    };
    const again = async (tab) => (await tab.reload(), await tab.locator("#shelf").waitFor(), half(tab));
    const other = await another();
    await page.locator("#thought").fill("half here");
    await other.locator("#thought").fill("half there");
    await page.locator("#thought").fill("half here, and more");
    assert.deepEqual([await again(page), await again(other)], ["half here, and more", "half there"]);
    await other.locator("#keep").click();
    assert.equal(await again(page), "half here, and more", "keeping one leaves the other");
    await close();
  });

  test("Half-written thoughts from tabs that closed are each waiting", async (t) => {
    const { page, close } = await open(t);
    const tabs = [];
    const fresh = async () => {
      const tab = await page.context().newPage();
      await tab.goto(page.url());
      await tab.locator("#shelf").waitFor();
      return tab;
    };
    for (const text of ["one half", "other half"]) tabs.push([await fresh(), text]);
    for (const [tab, text] of tabs) await tab.locator("#thought").fill(text);
    for (const [tab] of tabs) await tab.close();
    const next = await fresh(), found = [];
    for (let i = 0; i < 2; i++) {
      found.push(await next.locator("#thought").inputValue());
      await next.locator("#keep").click();
      await next.reload();
      await next.locator("#shelf").waitFor();
    }
    assert.deepEqual(found.sort(), ["one half", "other half"]);
    assert.equal(await next.locator("#thought").inputValue(), "");
    await close();
  });

  test("A browser that won't save says so and still holds the thought", async (t) => {
    const { page, press, close } = await open(t, { before: () => Object.defineProperty(window, "localStorage", { get() { throw new DOMException("No", "SecurityError"); } }) });
    const said = () => page.locator("#pocket-said").innerText();
    assert.equal(await said(), "");
    await page.locator("#thought").pressSequentially("Br");
    assert.match(await said(), /won’t save.* reload or close/, "said while typing, before anything is lost");
    await page.evaluate(() => {
      window.changes = 0;
      new MutationObserver(() => window.changes++).observe(document.getElementById("pocket-said"), { childList: true, characterData: true, subtree: true });
    });
    await page.locator("#thought").pressSequentially("iefly");
    assert.equal(await page.evaluate(() => window.changes), 0, "said once, not at every letter");
    await press("Keep this thought");
    assert.match(await said(), /^Kept for now.* reload or close/);
    assert.deepEqual(await page.locator("#thoughts p").allInnerTexts(), ["Briefly"]);
    close();
  });

  test("Projects sit under the state the singers gave them, and the finished ones are folded", async (t) => {
    const states = ["let go", "done", "resting", undefined, "under way", "waiting", "resting"];
    const shelf = JSON.stringify({ version: 1, projects: states.map((state, i) => project({ id: "p" + i, title: "Project " + i, changed: "One", ...(state ? { state } : {}) })) });
    const { page, card, focused, close } = await open(t, { shelf });
    const told = await page.locator("#shelf").evaluate((el) => [...el.querySelectorAll("h2, summary, strong")].map((one) => one.textContent));
    assert.deepEqual(told, ["Project 3", "Under way", "Project 4", "Waiting", "Project 5", "Resting", "Project 2", "Project 6", "Done", "Project 1", "Let go", "Project 0"]);
    assert.equal(await card("Project 1").count(), 0, "done waits folded");
    assert.equal(await card("Project 0").count(), 0, "so does let go");
    await page.locator("summary", { hasText: "Let go" }).click();
    await card("Project 0").click();
    await page.locator("article").waitFor();
    await page.goBack();
    await page.waitForFunction(() => document.activeElement.matches("#shelf a"));
    assert.match(await focused(), /Project 0/, "the fold opens again around the card she came from");
    close();
  });

  test("Something new is marked in words until the project is opened, and never on a first visit", async (t) => {
    const told = (changed) => JSON.stringify({ version: 1, projects: ["a", "b"].map((id) => project({ id, title: "Project " + id, changed })) });
    const { page, answers, card, close } = await open(t, { shelf: told("One") });
    const marks = () => page.locator("#shelf a", { hasText: "Something new here" }).allInnerTexts();
    const shelf = async () => { await page.getByRole("link", { name: "Back to the shelf" }).click(); await page.locator("#shelf").waitFor(); };
    assert.deepEqual(await marks(), []);
    await card("Project a").click();
    await shelf();
    answers.shelf = told("Two");
    await page.reload();
    await page.locator("#shelf").waitFor();
    assert.equal((await marks()).length, 1, "only the one opened before can have something new");
    assert.match((await marks())[0], /Project a/);
    await card("Project a").click();
    await shelf();
    assert.deepEqual(await marks(), []);
    await page.reload();
    await page.locator("#shelf").waitFor();
    assert.deepEqual(await marks(), []);
    close();
  });

  test("A folded group says in words when something inside is new, and stops once it is opened", async (t) => {
    const told = (changed) => JSON.stringify({ version: 1, projects: ["done", "let go"].map((state) => project({ id: state.slice(0, 3), title: "Project " + state, changed, state })) });
    const { page, answers, card, close } = await open(t, { shelf: told("One") });
    const folds = () => page.locator("#shelf summary").allInnerTexts();
    assert.deepEqual(await folds(), ["Done", "Let go"]);
    await page.locator("summary", { hasText: "Done" }).click();
    await card("Project done").click();
    await page.locator("article").waitFor();
    answers.shelf = told("Two");
    await page.reload();
    await page.locator("article").waitFor();
    await page.evaluate(() => localStorage.setItem("chorale-return-told:don", "One"));
    await page.getByRole("link", { name: "Back to the shelf" }).click();
    await page.locator("#shelf").waitFor();
    assert.deepEqual(await folds(), ["Done, with something new", "Let go"]);
    await card("Project done").click();
    await page.getByRole("link", { name: "Back to the shelf" }).click();
    await page.locator("#shelf").waitFor();
    assert.deepEqual(await folds(), ["Done", "Let go"]);
    close();
  });

  test("Words from the file stay words, and blanks are said to be blank", async (t) => {
    const id = "50% <i>&/#", bad = "<img src=x onerror=alert(1)>";
    const { page, card, h1, close } = await open(t, { shelf: JSON.stringify({ version: 1, projects: [project({ id, title: bad, stopped: bad, ideas: [bad] }), null] }) });
    assert.match(await page.locator("#view").innerText(), /One project’s note couldn’t be read/);
    await card(bad).click();
    await page.locator("article").waitFor();
    assert.equal(await h1(), bad);
    assert.equal(await page.locator("img").count(), 0);
    for (const words of ["No date was written down", "Nobody wrote down any changes.", "No way back was written down.", "Nobody wrote down where this came from."])
      assert.equal(await page.getByText(words).count(), 1, words);
    close();
  });

  test("A shelf that won't open says so, and opens on a second try", async (t) => {
    const { page, answers, press, h1, close } = await open(t, { shelf: "{", status: 200, hash: "#project=scarf" });
    assert.equal(await h1(), "The shelf didn’t open");
    answers.status = 404;
    await press("Try again");
    assert.equal(await h1(), "The shelf didn’t open");
    Object.assign(answers, { status: 200, shelf: fixture });
    await press("Try again");
    await page.locator("article").waitFor();
    assert.equal(await h1(), "A scarf for the choir");
    close();
  });

  test("An empty shelf or a project that has gone is a calm page", async (t) => {
    const empty = await open(t, { shelf: '{"version":1,"projects":[]}' });
    assert.match(await empty.page.locator("#view").innerText(), /Nothing is on the shelf yet/);
    empty.close();
    const gone = await open(t, { hash: "#project=%E0%A4%A" });
    assert.equal(await gone.h1(), "Your shelf");
    gone.close();
  });
});
