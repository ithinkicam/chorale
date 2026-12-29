// Posting to the Green Room, answering and reacting. check-stage.mjs says what is real here and what is made up.
import assert from "node:assert/strict";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import { newestNotes, noteIds } from "../../../../../shared/choir/room/store.js";
import { add, idOf, many, open, reactAs, shots, singer, started, world } from "./check-stage.mjs";

const inRoom = async () => (await newestNotes(world.folder, await noteIds(world.folder), { most: 99 })).notes.map(({ text, re }) => [text, re ?? null]);
const posts = () => world.asked.filter((one) => one === "POST room").length;
const later = () => {
  let go;
  const hold = new Promise((done) => (go = done));
  return { hold, go };
};
beforeEach(async () => {
  await add(1, singer("Rowan"));
  await add(2, singer("Gable"));
});
const first = "Note 1. The lantern song is in the folder.", second = "Note 2. The lantern song is in the folder.";

test("a note is answered and posted once, and the box, the draft and the answer are let go", async () => {
  const { page, note, box, send, says, gap, draft, close } = await open({ width: 320, size: 30 });
  await note(2).getByRole("button", { name: "Answer Gable" }).click();
  await page.getByText("Answering Gable").waitFor();
  assert.ok(await box.evaluate((el) => el === document.activeElement));
  await box.fill("Lovely.\nI’ll listen tonight.");
  assert.deepEqual([(await draft()).text, (await draft()).replyTo.name], ["Lovely.\nI’ll listen tonight.", "Gable"]);
  await send.click();
  await says("Posted.");
  await page.getByText("Lovely. I’ll listen tonight.").waitFor();
  assert.deepEqual(await inRoom(), [[first, null], [second, null], ["Lovely. I’ll listen tonight.", idOf(2)]]);
  assert.deepEqual([await box.inputValue(), await draft(), await page.getByText("Answering Gable", { exact: true }).count()], ["", null, 0]);
  await page.waitForTimeout(300);
  assert.ok((await gap()) < 3);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Green Room notes");
  await page.getByRole("button", { name: "Answer your note" }).waitFor();
  await close();
});

test("Enter posts, a line break doesn't, and an answer can be taken back", async () => {
  const { page, note, box, says, close } = await open();
  await note(1).getByRole("button", { name: "Answer Rowan" }).click();
  await page.getByRole("button", { name: "Cancel answering Rowan" }).click();
  assert.ok(await box.evaluate((el) => el === document.activeElement));
  await box.pressSequentially("One");
  await box.press("Shift+Enter");
  assert.equal(posts(), 0);
  await box.press("Enter");
  await says("Posted.");
  assert.deepEqual((await inRoom()).at(-1), ["One", null]);
  await close();
});

test("a lost answer keeps the words, and trying again never posts twice, even after a reload", async () => {
  world.odd["POST room"] = { lose: true };
  const { page, note, box, send, says, draft, close } = await open();
  await note(1).waitFor();
  await box.fill("Only once.");
  await send.click();
  await says("Couldn’t confirm your note was posted.");
  assert.equal(await box.inputValue(), "Only once.");
  const { clientId } = await draft();
  world.odd = {};
  await page.reload();
  await note(1).waitFor();
  assert.equal(await box.inputValue(), "Only once.");
  assert.equal((await draft()).clientId, clientId);
  await send.click();
  await says("Posted.");
  // A browser may send again by itself when a connection drops, and that is the same note too.
  assert.equal((await inRoom()).length, 3);
  await close();
});

test("words changed after a lost answer wait until she hears that the first ones posted", async () => {
  world.odd["POST room"] = { lose: true };
  const { note, box, send, says, close } = await open();
  await note(1).waitFor();
  await box.fill("First\nversion.");
  await send.click();
  await says("Couldn’t confirm");
  world.odd = {};
  await box.fill("Second version.");
  await send.click();
  await says("Your earlier note posted. Tap Post again to send this version too.");
  assert.deepEqual((await inRoom()).slice(2), [["First version.", null]]);
  assert.equal(await box.inputValue(), "Second version.");
  await send.click();
  await says("Posted.");
  assert.deepEqual((await inRoom()).slice(2), [["First version.", null], ["Second version.", null]]);
  await close();
});

test("words changed after a lost answer and then changed back are still the same note", async () => {
  world.odd["POST room"] = { lose: true };
  const { note, box, send, says, close } = await open();
  await note(1).waitFor();
  await box.fill("Kept.");
  await send.click();
  await says("Couldn’t confirm");
  await box.fill("Changed.");
  await box.fill("Kept.");
  world.odd = {};
  await send.click();
  await says("Posted.");
  assert.deepEqual((await inRoom()).slice(2), [["Kept.", null]]);
  await close();
});

test("words typed and an answer chosen while a note is on its way are kept", async () => {
  const slow = later();
  world.odd["POST room"] = slow;
  const { page, note, box, send, says, draft, close } = await open();
  await note(1).waitFor();
  await box.fill("On its way.");
  await send.click();
  await box.fill("Next thought.");
  await note(1).getByRole("button", { name: "Answer Rowan" }).click();
  assert.equal(await send.getAttribute("aria-disabled"), "true");
  slow.go();
  await says("Posted.");
  assert.deepEqual([await box.inputValue(), (await draft()).text, (await draft()).replyTo.name], ["Next thought.", "Next thought.", "Rowan"]);
  await page.getByText("Answering Rowan").waitFor();
  assert.equal(posts(), 1);
  await close();
});

test("leaving while a note is on its way and coming back can't post it again", async () => {
  const slow = later();
  world.odd["POST room"] = slow;
  const { page, note, box, send, says, close } = await open();
  await note(1).waitFor();
  await box.fill("Once.");
  await send.click();
  await page.getByRole("link", { name: "Wren" }).click();
  await page.getByRole("link", { name: "Green Room" }).click();
  await note(1).waitFor();
  assert.equal(await send.getAttribute("aria-disabled"), "true");
  await box.press("Enter");
  slow.go();
  await says("Posted.");
  assert.equal(await box.inputValue(), "");
  assert.equal(posts(), 1);
  await close();
});

test("another page on this device shares the note, and posting from one empties both", async () => {
  const one = await open();
  await one.note(1).waitFor();
  const two = await open({ beside: one.context });
  await two.note(1).waitFor();
  await one.box.fill("Shared.");
  await two.page.waitForFunction(() => document.querySelector("textarea").value === "Shared.");
  await two.send.click();
  await two.says("Posted.");
  await one.page.waitForFunction(() => document.querySelector("textarea").value === "");
  assert.equal((await inRoom()).length, 3);
  await one.close();
});

// What another page did to the shared note while this one was elsewhere in the app, where it hears nothing.
const away = async ({ page }) => {
  await page.getByRole("link", { name: "Singers" }).click();
  await page.getByText("Elsewhere").waitFor();
};
const back = async ({ page, note }) => {
  await page.getByRole("link", { name: "Green Room" }).click();
  await note(1).waitFor();
};

test("a note posted from another page while she was away isn't waiting to be posted again", async () => {
  const one = await open();
  await one.note(1).waitFor();
  await one.box.fill("Hello once.");
  await away(one);
  const two = await open({ beside: one.context });
  await two.note(1).waitFor();
  await two.send.click();
  await two.says("Posted.");
  await back(one);
  assert.equal(await one.box.inputValue(), "");
  assert.deepEqual((await inRoom()).slice(2), [["Hello once.", null]]);
  await one.close();
});

test("an answer taken back on another page while she was away is taken back here too", async () => {
  const one = await open();
  await one.note(1).getByRole("button", { name: "Answer Rowan" }).click();
  await away(one);
  const two = await open({ beside: one.context });
  await two.page.getByRole("button", { name: "Cancel answering Rowan" }).click();
  await back(one);
  assert.equal(await one.page.getByText("Answering Rowan", { exact: true }).count(), 0);
  await one.close();
});

for (const leaves of [false, true])
  for (const lose of [false, true])
    test(`words begun on another page outlast a post ${lose ? "whose answer is lost" : "that lands"} ${leaves ? "after she leaves" : "with both open"}`, async () => {
      const slow = later();
      world.odd["POST room"] = { ...slow, lose };
      const one = await open(), two = await open({ beside: one.context });
      await one.note(1).waitFor();
      await two.note(1).waitFor();
      await one.box.fill("First.");
      await one.send.click();
      if (leaves) await away(one);
      await two.box.fill("Second, not sent.");
      slow.go();
      if (leaves) await one.page.waitForTimeout(500);
      else await one.says(lose ? "Couldn’t confirm" : "Posted.");
      assert.equal((await two.draft()).text, "Second, not sent.");
      assert.equal(await two.box.inputValue(), "Second, not sent.");
      if (leaves) await back(one);
      assert.equal(await one.box.inputValue(), "Second, not sent.");
      await one.close();
    });

test("where the device won't keep a note, leaving and coming back does", async () => {
  const one = await open({ before: () => (Storage.prototype.setItem = () => { throw Error("Full"); }) });
  await one.note(1).waitFor();
  await one.box.fill("Only here.");
  await away(one);
  await back(one);
  assert.equal(await one.box.inputValue(), "Only here.");
  await one.close();
});

test("an earlier note is found however many came after it", async () => {
  world.odd["POST room"] = { lose: true };
  const { note, box, send, says, close } = await open();
  await note(1).waitFor();
  await box.fill("Early words.");
  await send.click();
  await says("Couldn’t confirm");
  world.odd = {};
  const late = Date.now() - started + 1000;
  await many(late, late + 60);
  await box.fill("Later words.");
  await send.click();
  await says("Your earlier note posted.");
  await close();
});

test("access refused while looking for an earlier note says so, and still remembers it", async () => {
  world.odd["POST room"] = { lose: true };
  const { page, note, box, send, says, draft, close } = await open();
  await note(1).waitFor();
  await box.fill("First.");
  await send.click();
  await says("Couldn’t confirm");
  world.odd = {};
  await box.fill("Second.");
  world.allow = false;
  await send.click();
  await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor();
  assert.deepEqual([(await draft()).text, (await draft()).lostPost.text], ["Second.", "First."]);
  world.allow = true;
  await note(1).waitFor();
  await send.click();
  await says("Your earlier note posted.");
  await close();
});

test("each refusal says what happened and keeps the note, and a key is never posted", async () => {
  const { page, note, box, send, says, close } = await open();
  await note(1).waitFor();
  await box.fill("password: " + "hunter2hunter2hunter2");
  await send.click();
  await says("Couldn’t post that note. Check for keys or length. Your note is kept.");
  await box.fill("Still here.");
  world.allow = false;
  await send.click();
  // Access has gone, so the whole room does too, and the note waits on this device.
  await page.getByRole("alert").filter({ hasText: "isn’t allowed" }).waitFor();
  assert.equal(await page.locator("article, textarea").count(), 0);
  world.allow = true;
  await note(1).waitFor();
  assert.equal(await box.inputValue(), "Still here.");
  assert.equal((await inRoom()).length, 2);
  await close();
});

test("the count is a person's, shows near the end, and is spoken only at a few points", async () => {
  const { page, note, box, send, close } = await open();
  await note(1).waitFor();
  const spoken = page.locator("[data-slot=left]"), said = [];
  for (const [n, shown] of [[189, null], [190, "50 characters left"], [205, "35 characters left"], [230, "10 characters left"], [240, "0 characters left"], [241, "1 characters over"]]) {
    await box.fill("👩‍🎤".repeat(n));
    if (shown) await page.getByText(shown, { exact: true }).waitFor();
    else assert.equal(await page.getByText(/characters left/).count(), 0);
    said.push(await spoken.textContent());
    assert.equal((await send.getAttribute("aria-disabled")) === "true", n > 240);
  }
  assert.deepEqual(said, ["", "50 or fewer characters left", "50 or fewer characters left", "20 or fewer characters left", "No characters left", "Too long to post"]);
  await close();
});

for (const size of [20, 30])
  test(`with the keyboard up at ${size} px, the singers give way and the note answered stays in sight`, async () => {
    await many(3, 12);
    const { page, note, box, close } = await open({ width: 320, height: 640, size, keyboard: 330 });
    await note(9).getByRole("button", { name: "Answer Sage" }).click();
    await page.waitForTimeout(300);
    await box.fill("Reading it now, and then some more words so that the box grows to its full height and scrolls.");
    await page.waitForTimeout(200);
    assert.equal(await page.getByLabel("Working now").count(), 0);
    assert.equal(await page.getByRole("navigation").count(), 0);
    const facts = await page.evaluate((id) => {
      const box = (el) => el.getBoundingClientRect(), view = box(document.querySelector("[aria-label='Green Room notes']")), note = box(document.querySelector(`article[data-id="${id}"]`));
      // All of it, or as much as there is height for.
      const seen = Math.min(note.bottom, view.bottom) - Math.max(note.top, view.top);
      return { send: box(document.querySelector("button[type=submit]")).bottom <= visualViewport.height, seen: seen >= Math.min(note.height, view.height) - 1, tall: view.height };
    }, idOf(9));
    if (shots) await page.screenshot({ path: join(shots, `room-writing-320-${size}.png`) });
    assert.ok(facts.send && facts.seen && facts.tall >= 40, JSON.stringify(facts));
    await close();
  });

for (const [size, settings] of [[20, false], [30, false], [30, true]])
  test(`a refused answer near the limit fits ${settings ? "with Settings open" : "above the keyboard"} at ${size} px`, async () => {
    await many(3, 12);
    const { page, note, box, send, says, close } = await open({ width: 320, height: 640, size, keyboard: settings ? undefined : 330 });
    await note(9).getByRole("button", { name: "Answer Sage" }).click();
    await box.fill(("password: " + "hunter2hunter2hunter2 ").padEnd(205, "and more words "));
    await send.click();
    await says("Couldn’t post that note.");
    if (settings) await page.getByRole("button", { name: "Settings" }).click();
    else await box.focus();
    await page.waitForTimeout(300);
    const facts = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect(), form = box(document.querySelector("form")), view = box(document.querySelector("[aria-label='Green Room notes']"));
      const said = box([...document.querySelectorAll("form [role=status]")].find((el) => /Couldn’t/.test(el.textContent)));
      const words = document.querySelector("form textarea"), send = document.querySelector("form button[type=submit]");
      return {
        form: form.bottom <= visualViewport.height + 1, notes: view.top >= 0 && view.height >= 40, said: said.top >= form.top && said.top < form.bottom - 20,
        box: box(words).top >= form.top && box(words).bottom <= form.bottom, send: box(send).bottom <= form.bottom,
      };
    });
    if (shots) await page.screenshot({ path: join(shots, `room-refused-320-${size}${settings ? "-settings" : ""}.png`) });
    // With Settings open on so small a screen the whole form scrolls, so its box may be further down.
    assert.deepEqual(facts, { form: true, notes: true, said: true, box: settings ? facts.box : true, send: settings ? facts.send : true });
    await page.getByRole("button", { name: "Cancel answering Sage" }).scrollIntoViewIfNeeded();
    // The heading makes way with the rest of the header while the keyboard is up.
    assert.deepEqual((await new AxeBuilder({ page }).disableRules("page-has-heading-one").analyze()).violations.map(({ id, nodes }) => [id, nodes[0].html]), []);
    await close();
  });

test("Cami picks a reaction, changes it and takes it back, by keyboard, with the focus kept", async () => {
  await reactAs(1, "Gable", "picked");
  const { page, note, says, close } = await open({ width: 320, size: 30 });
  await note(1).getByText("Gable picked this up").waitFor();
  const button = note(1).getByRole("button", { name: "React to Rowan’s note" }), choice = (name) => page.getByRole("group", { name: "Pick a reaction" }).getByRole("button", { name });
  const focused = () => button.evaluate((el) => el === document.activeElement);
  for (const [name, says_, line] of [["Thank you", "Reaction saved: Thank you.", "Cami said thank you"], ["Made me smile", "Reaction saved: Made me smile.", "Cami smiled at this"], ["Made me smile", "Reaction removed: Made me smile.", null]]) {
    await button.focus();
    await page.keyboard.press("Enter");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id), []);
    await choice(name).press("Enter");
    await says(says_);
    await page.waitForFunction(() => !document.querySelector("[data-slot=picker]"));
    assert.ok(await focused(), name);
    assert.deepEqual(await note(1).getByRole("listitem").allInnerTexts(), ["Gable picked this up", ...(line ? [line] : [])]);
  }
  await close();
});

test("a look that began before a reaction was saved can't undo it", async () => {
  const { page, note, says, close } = await open();
  await note(1).waitFor();
  const slow = later();
  world.odd["GET room"] = slow;
  const asked = world.asked.length;
  while (!world.asked.slice(asked).includes("GET room")) await page.waitForTimeout(50);
  await note(1).getByRole("button", { name: /^React/ }).click();
  await page.getByRole("button", { name: "Read it" }).click();
  await says("Reaction saved: Read it.");
  world.odd = {};
  const line = note(1).getByText("Cami read this");
  await line.waitFor();
  slow.go();
  for (let i = 0; i < 10; i++, await page.waitForTimeout(50)) assert.equal(await line.count(), 1);
  await close();
});

test("a reaction that finishes late leaves her writing alone, and a second press waits", async () => {
  const slow = later();
  world.odd["POST room/react"] = slow;
  const { page, note, box, says, close } = await open();
  await note(1).getByRole("button", { name: /^React/ }).click();
  await page.getByRole("button", { name: "Thank you" }).click();
  await page.getByRole("button", { name: "Read it" }).click();
  await box.click();
  await box.pressSequentially("Mid");
  slow.go();
  await says("Reaction saved: Thank you.");
  // Typed wherever the focus is, which must still be the box.
  await page.keyboard.type(" thought");
  assert.equal(await box.inputValue(), "Mid thought");
  assert.equal(world.asked.filter((one) => one === "POST room/react").length, 1);
  await close();
});

test("a reaction that can't be confirmed says so and leaves the choices open", async () => {
  world.odd["POST room/react"] = { lose: true };
  const { page, note, says, close } = await open();
  await note(1).getByRole("button", { name: /^React/ }).click();
  await page.getByRole("button", { name: "Thank you" }).click();
  await says("Couldn’t confirm your reaction was saved.");
  assert.equal(await page.getByRole("group", { name: "Pick a reaction" }).count(), 1);
  // It was saved after all, and the next look shows it.
  await note(1).getByText("Cami said thank you").waitFor();
  await close();
});

test("the choices for the last note come into view, and pressing React while writing keeps the note", async () => {
  await many(3, 20);
  const { page, note, box, notes, close } = await open({ width: 320, height: 560, size: 30 });
  await note(19).waitFor();
  await page.waitForTimeout(300);
  await box.fill("Half written");
  await note(19).getByRole("button", { name: /^React/ }).click();
  const picker = page.getByRole("group", { name: "Pick a reaction" });
  await picker.waitFor();
  await page.waitForTimeout(400);
  const [seen, view] = [await picker.getByRole("button").first().boundingBox(), await notes.boundingBox()];
  assert.ok(seen.y >= view.y - 1 && seen.y + 44 <= view.y + view.height + 1, JSON.stringify({ seen, view }));
  assert.equal(await box.inputValue(), "Half written");
  await close();
});

test("a slow press on React or Answer while writing lands, though leaving the box moves everything", async () => {
  await many(3, 12);
  const { page, note, box, close } = await open({ width: 320, height: 640, keyboard: 420 });
  await note(11).waitFor();
  await page.waitForTimeout(300);
  for (const [name, then] of [["Answer Sage", () => page.getByText("Answering Sage", { exact: true })], ["React to Sage’s note", () => page.getByRole("group", { name: "Pick a reaction" })]]) {
    await box.focus();
    await page.waitForTimeout(200);
    const button = note(9).getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await button.hover();
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
    await then().waitFor({ timeout: 2000 });
  }
  await close();
});

test("a reaction finishing late leaves another note's choices open", async () => {
  const slow = later();
  world.odd["POST room/react"] = slow;
  const { page, note, says, close } = await open();
  await note(1).getByRole("button", { name: /^React/ }).click();
  await page.getByRole("button", { name: "Thank you" }).click();
  await note(2).getByRole("button", { name: /^React/ }).click();
  await note(2).getByRole("button", { name: "Read it" }).focus();
  slow.go();
  await says("Reaction saved: Thank you.");
  await page.waitForTimeout(200);
  assert.equal(await note(2).getByRole("group", { name: "Pick a reaction" }).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Read it");
  await close();
});
