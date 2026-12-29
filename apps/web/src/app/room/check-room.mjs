// Reading the Green Room, and who is there. check-stage.mjs says what is real here and what is made up.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import { add, cast, idOf, many, open, reactAs, shots, singer, world } from "./check-stage.mjs";

for (const [width, height, size] of [[320, 640, 20], [320, 640, 30], [390, 740, 30], [1280, 820, 20]])
  test(`the room reads clearly and every target is big enough at ${width} wide, ${size} px`, async () => {
    world.agents = cast("Wilhelmina Featherstonehaugh", "Sage", "Ash", "Linden", "Marguerite", "Juniper", "Hazel");
    world.agents[2].remote = true;
    await add(1, singer("Wilhelmina-Featherstone"), { to: "Cami", project: "a-very-long-project-folder-name", links: ["https://example.test/" + "long".repeat(20), "/Volumes/Somewhere/" + "deeper/".repeat(10) + "plan.md"] });
    await add(2, singer("Sage"), { text: "W".repeat(240), re: idOf(1) });
    await add(3, singer("Rowan"), { expression: "wink" });
    await reactAs(3, "Sage", "picked");
    const { page, notes, note, close } = await open({ width, height, size });
    await note(3).waitFor();
    await note(3).getByRole("button", { name: "React to Rowan’s note" }).click();
    if (shots) await page.screenshot({ path: join(shots, `room-${width}-${size}.png`) });
    const facts = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const row = document.querySelector("section[aria-label='Working now']");
      return {
        wide: document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll("article, article *, form *")].filter((el) => !el.closest(".sr-only")).some((el) => box(el).right > innerWidth + 1),
        small: [...document.querySelectorAll("a, button, textarea, [role=group][aria-label=Ash]")].filter((el) => box(el).width < 44 || box(el).height < 44).map((el) => el.textContent),
        rows: new Set([...row.children].map((el) => box(el).top)).size,
      };
    });
    assert.equal(await page.evaluate(() => document.documentElement.style.fontSize), size + "px");
    assert.deepEqual(facts, { wide: false, small: [], rows: 1 });
    assert.ok(await notes.evaluate((el) => el.clientHeight > 150));
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
    await close();
  });

for (const [width, height, size] of [[320, 640, 30], [390, 740, 30], [390, 740, 20]])
  test(`nothing runs under the bar with Settings open at ${width} wide, ${size} px`, async () => {
    await many(0, 12);
    const { page, notes, note, box, close } = await open({ width, height, size });
    await note(11).waitFor();
    await box.fill("A few words so that the box is taller than one line, as it often is.");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByLabel("Show expressions in words").waitFor();
    assert.ok(await page.evaluate(() => { const main = document.querySelector("main"); return main.scrollHeight <= main.clientHeight + 1; }));
    assert.ok(await notes.evaluate((el) => el.clientHeight >= 40));
    assert.equal(await page.getByLabel("Working now").isVisible(), size === 20);
    await close();
  });

test("notes are grouped by who wrote them, two with one name stay apart, and nothing private arrives", async () => {
  await add(1, singer("Rowan"), { project: "psalms", to: "June" });
  await add(2, singer("Rowan"));
  await add(3, singer("Rowan", "claude-code", "made-up-other"));
  await add(4, { name: "Codex", face: null, app: "codex", session: null, verified: false });
  await add(5, singer("Rowan"), { expression: "wink" });
  await add(6, singer("Rowan"), { re: idOf(3), expression: "wink" });
  await add(7, singer("Rowan"), { re: idOf(999), expression: "wink" });
  const { page, note, close } = await open();
  const heard = page.waitForResponse((answer) => answer.url().endsWith("/api/room"));
  await note(7).waitFor();
  assert.deepEqual(await page.locator("[data-slot=by]").evaluateAll((all) => all.map((el) => el.innerText.replace(/\s+/g, " "))),
    ["Rowan Codex", "Rowan Claude Code", "C Codex not verified", "Rowan Codex wink", "Rowan, answering Rowan Codex wink", "Rowan, answering a note that’s gone Codex wink"]);
  assert.equal(await note(2).getAttribute("aria-label"), "Rowan");
  assert.match(await note(1).innerText(), /3 h ago · project: psalms · to June · /);
  assert.doesNotMatch(await (await heard).text(), /made-up-/);
  await note(6).getByRole("button", { name: "answering Rowan" }).click();
  assert.ok(await note(3).evaluate((el) => el === document.activeElement));
  await close();
});

test("only a bare web address is a link, and everything else shows as written", async () => {
  const text = "See https://example.test/inline. http://example.test/plain https://a@example.test/ <b>not bold</b> [no](javascript:alert(1)) [the docs](https://example.test/docs)";
  await add(1, singer("Rowan"), { text, links: ["https://example.test/page", "/tmp/a folder/plan.md", "https://a@example.test/"] });
  const { note, close } = await open();
  await note(1).waitFor();
  const links = note(1).getByRole("link");
  assert.deepEqual(await links.allTextContents(), ["https://example.test/inline", "https://example.test/docs", "https://example.test/page"]);
  assert.deepEqual(await links.evaluateAll((all) => all.map((a) => [a.href === a.textContent, a.target, a.rel])), Array(3).fill([true, "_blank", "noopener noreferrer"]));
  assert.equal(await note(1).locator("[data-slot=words]").textContent(), text);
  await close();
});

test("a look is said in words, unless she turns that off in Settings and the picture shows it", async () => {
  await add(1, singer("Rowan"), { expression: "deadpan" });
  await add(2, { ...singer("Sage"), face: null }, { expression: "wink" });
  const { page, note, close } = await open();
  await note(2).waitFor();
  const looks = () => page.locator("[data-slot=look]").evaluateAll((all) => all.map((el) => [el.textContent, el.offsetWidth > 1]));
  assert.deepEqual(await looks(), [["deadpan", true], ["wink", true]]);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Show expressions in words").uncheck();
  assert.deepEqual(await looks(), [["deadpan", false], ["wink", true]]);
  // Under the name the phone page reads.
  assert.equal(await page.evaluate(() => localStorage.getItem("choraleLooks")), "hide");
  await page.reload();
  await note(2).waitFor();
  assert.deepEqual(await looks(), [["deadpan", false], ["wink", true]]);
  await close();
});

test("an empty room, one out of reach and one refused each say so, and a refusal takes the notes away", async () => {
  const { page, note, close } = await open();
  await page.getByText(/^Quiet in here/).waitFor();
  await add(1, singer("Rowan"));
  await note(1).waitFor();
  world.down = true;
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Green Room. Notes shown may be out of date." }).waitFor();
  assert.equal(await note(1).count(), 1);
  world.down = false;
  await page.waitForFunction(() => !document.querySelector("[role=alert]")?.textContent);
  // A server that is starting again is out of reach, not a refusal.
  world.off = 502;
  await page.getByRole("alert").filter({ hasText: "Notes shown may be out of date." }).waitFor();
  assert.equal(await note(1).count(), 1);
  world.off = 404;
  await page.getByRole("alert").filter({ hasText: "switched off here" }).waitFor();
  assert.equal(await page.locator("article").count(), 0);
  // Nothing comes back when the next look fails another way.
  world.off = 502;
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Green Room." }).waitFor();
  assert.equal(await page.locator("article").count(), 0);
  world.off = false;
  await note(1).waitFor();
  world.allow = false;
  await page.getByRole("alert").filter({ hasText: "This device isn’t allowed in the Green Room." }).waitFor();
  assert.equal(await page.locator("article").count(), 0);
  // The next look fails another way, and what was read doesn't come back.
  world.down = true;
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Green Room." }).waitFor();
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })), '{"choraleSize":"20"}');
  await close();
});

test("reading holds its place while notes and singers arrive, and Latest leads back to the end", async () => {
  await many(0, 30);
  const { page, note, gap, up, topOf, close } = await open();
  await note(29).waitFor();
  await page.waitForTimeout(300);
  assert.ok((await gap()) < 3);
  await up(600);
  await page.getByRole("button", { name: "Latest" }).waitFor();
  const seen = await page.locator("article").evaluateAll((all) => all.findIndex((el) => el.getBoundingClientRect().top > 150)), was = await topOf(seen);
  await add(30, singer("Rowan"));
  world.agents = cast("Wren", "Sage", "Ash");
  await page.getByRole("button", { name: "New note" }).waitFor();
  await page.getByRole("link", { name: "Ash" }).waitFor({ timeout: 9000 });
  world.agents = [];
  await page.getByText("Nobody is working just now.").waitFor({ timeout: 9000 });
  assert.ok(Math.abs((await topOf(seen)) - was) < 2, `moved ${(await topOf(seen)) - was}`);
  await page.getByRole("button", { name: "New note" }).click();
  await page.waitForFunction(() => { const el = document.querySelector("[aria-label='Green Room notes']"); return el.scrollHeight - el.clientHeight - el.scrollTop < 3; });
  await add(31, singer("Rowan"));
  await note(31).waitFor();
  await page.waitForTimeout(400);
  assert.ok((await gap()) < 3);
  await close();
});

test("earlier notes load above without moving what is read, and a whole page arriving at once leaves no hole", async () => {
  await many(0, 70);
  const { page, note, up, topOf, close } = await open();
  await note(69).waitFor();
  assert.equal(await page.locator("article").count(), 50);
  await up(0);
  const was = await topOf(20);
  await page.getByRole("button", { name: "Earlier notes" }).click();
  await note(0).waitFor({ state: "attached" });
  await page.waitForTimeout(200);
  assert.ok(Math.abs((await topOf(20)) - was) < 3, `moved ${(await topOf(20)) - was}`);
  assert.equal(await page.getByRole("button", { name: "Earlier notes" }).count(), 0);
  await many(70, 130);
  await note(129).waitFor({ state: "attached" });
  assert.equal(await page.locator("article").count(), 130);
  await close();
});

test("coming back keeps the place, even in earlier notes, and shows none of them once access has gone", async () => {
  await many(0, 70);
  const { page, note, up, topOf, close } = await open();
  await note(69).waitFor();
  await up(0);
  await page.getByRole("button", { name: "Earlier notes" }).click();
  await note(0).waitFor({ state: "attached" });
  await up(900);
  const seen = await page.locator("article").evaluateAll((all) => all.findIndex((el) => el.getBoundingClientRect().top > 120)), was = await topOf(seen);
  assert.ok(seen < 20);
  await page.getByRole("link", { name: "Wren" }).click();
  await page.getByText("Elsewhere").waitFor();
  await page.getByRole("link", { name: "Green Room" }).click();
  await note(seen).waitFor();
  await page.waitForTimeout(400);
  assert.ok(Math.abs((await topOf(seen)) - was) < 3, `moved ${(await topOf(seen)) - was}`);
  await page.goBack();
  world.allow = false;
  await page.getByText("Elsewhere").waitFor();
  await page.evaluate(() => { window.shown = 0; new MutationObserver(() => (window.shown += document.querySelectorAll("article").length)).observe(document.body, { childList: true, subtree: true }); });
  await page.goBack();
  await page.goForward();
  await page.getByRole("link", { name: "Green Room" }).click();
  await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor();
  assert.equal(await page.evaluate(() => window.shown), 0);
  await close();
});

test("one new arrival settles in once, but not on opening, with less motion, or while reading back", async () => {
  await many(0, 30);
  await Promise.all(["normal", "reduce", "reading"].map(async (mode) => {
    const { page, note, up, close } = await open({ motion: mode === "reduce" ? "reduce" : "no-preference" });
    await note(29).waitFor();
    await page.getByRole("link", { name: "Sage" }).waitFor();
    await page.waitForTimeout(300);
    if (mode === "reading") await up(300);
    await page.evaluate(() => { window.arrivals = []; document.addEventListener("animationstart", (event) => event.animationName === "settle-in" && window.arrivals.push(event.target.closest("a").getAttribute("aria-label"))); });
    assert.equal(await page.locator(".settle-in").count(), 0);
    setTimeout(() => (world.agents = cast("Wren", "Sage", "Ash")), 500);
    await page.getByRole("link", { name: "Ash" }).waitFor({ timeout: 9000 });
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => window.arrivals), mode === "normal" ? ["Ash"] : [], mode);
    await close();
  }));
});

test("whoever is there on opening, or came while the Mac was out of reach, is simply there", async () => {
  await add(1, singer("Rowan"));
  // One alone, so the first look can't be told from an arrival by counting.
  world.agents = cast("Wren");
  const { page, close } = await open({ motion: "no-preference" });
  await page.getByRole("link", { name: "Wren" }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".settle-in").count(), 0);
  world.down = true;
  await page.getByText("Can’t see who’s working.").waitFor({ timeout: 9000 });
  world.agents = cast("Wren", "Ash");
  world.down = false;
  await page.getByRole("link", { name: "Ash" }).waitFor({ timeout: 9000 });
  assert.equal(await page.locator(".settle-in").count(), 0);
  await close();
});
