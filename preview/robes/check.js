import "./build.js";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

const out = (name) => new URL("../../artifacts/" + name, import.meta.url);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1152, height: 900 } });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(2026, 11, 25, 9));
  await page.goto(new URL("robes.html", out("")).href);
  const pixels = (id) => page.locator("#" + id).evaluate((c) => c.toDataURL());
  const press = (name) => page.getByRole("button", { name, exact: true }).click();
  const chosen = () => page.locator("#looks").inputValue();
  const said = () => page.locator("[role=status]").innerText();
  assert.equal(await chosen(), "Christmas", "opens on today's clothes");
  assert.equal(await said(), "", "nothing is announced on opening");

  const everyday = await pixels("live"), small = new Set(), large = new Set();
  const looks = await page.locator("#looks option").allInnerTexts();
  assert.equal(looks.length, 14);
  for (const look of looks) {
    await page.getByLabel("Time of year").selectOption(look);
    assert.ok((await said()).startsWith(look + ". "), look);
    small.add(await pixels("small"));
    large.add(await pixels("actor"));
    assert.equal(await pixels("live"), everyday, "the everyday portrait changed for " + look);
  }
  assert.equal(small.size, 14);
  assert.equal(large.size, 14);
  await press("Later");
  assert.equal(await chosen(), looks[0], "the year goes round");
  await press("Earlier");
  assert.equal(await chosen(), looks.at(-1));
  await press("Today");
  assert.equal(await chosen(), "Christmas");

  const doing = page.getByLabel("What they are doing");
  const does = (name) => doing.selectOption({ label: name });
  assert.equal(await doing.locator("option:checked").innerText(), "Resting", "opens at rest");
  assert.deepEqual(await doing.locator("option").allInnerTexts(), ["Resting", "Working", "Waiting", "Done"]);
  const actor = () => page.locator("#actor").getAttribute("aria-label");
  const opened = await Promise.all(["live", "small", "actor"].map(pixels));
  assert.equal(await actor(), "June resting, dressed for Christmas");
  const seen = { live: new Set(), small: new Set(), actor: new Set(), tile: new Set() };
  for (const name of ["Working", "Waiting", "Done", "Resting"]) {
    await does(name);
    const spoken = await said();
    assert.ok(spoken.startsWith(name + ". "), spoken);
    assert.equal(await page.innerText("#doing-note"), spoken.slice(name.length + 2), "what is spoken is also written");
    assert.equal(await actor(), `June ${name.toLowerCase()}, dressed for Christmas`);
    for (const id of ["live", "small", "actor"]) seen[id].add(await pixels(id));
    seen.tile.add(await page.locator("#choir canvas").last().evaluate((c) => c.toDataURL()));
  }
  for (const [id, all] of Object.entries(seen)) assert.equal(all.size, 4, id + " changes with what they are doing");
  assert.deepEqual(await Promise.all(["live", "small", "actor"].map(pixels)), opened);
  await does("Done");
  await page.getByLabel("Time of year").selectOption("Good Friday");
  assert.equal(await doing.inputValue(), "done", "a change of clothes doesn't change what they are doing");
  assert.match(await page.innerText("#doing-note"), /harder to tell/);
  assert.match(await said(), /harder to tell/);
  await press("Kit");
  assert.ok((await said()).startsWith("Kit, done, dressed for Good Friday. "), await said());
  await does("Resting");
  await press("June");
  await press("Today");

  for (const name of await page.locator("#choir button").allInnerTexts()) {
    await press(name);
    assert.equal(await page.innerText("#name"), name);
    assert.ok((await page.innerText("#detail")).length > 10, name);
    assert.ok((await said()).startsWith(name + ", dressed for Christmas. "), await said());
  }
  const groups = await page.locator("#choir section").evaluateAll((all) =>
    all.map((group) => [document.getElementById(group.getAttribute("aria-labelledby")).textContent, [...group.querySelectorAll("button")].map((b) => b.textContent)]));
  assert.deepEqual(groups, [
    ["Who sings here", ["Agnes", "June", "Kit", "Timber", "Gable", "Fagan", "Heather"]],
    ["Invented singers", ["Pip", "Sol", "Theo", "Iris", "Nell", "Mina", "Bea", "Leon", "Max"]],
  ]);
  await page.keyboard.press("Tab");
  await page.locator("#choir button").first().focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.innerText("#name"), "Agnes");

  await page.click("#next");
  assert.equal(await page.innerText("#name"), "June");
  await page.setViewportSize({ width: 390, height: 844 });
  await press("Max");
  await page.waitForFunction(() => {
    const box = document.querySelector(".stage").getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  });
  await press("Agnes");
  await page.evaluate(() => scrollTo(0, 0));

  // Whole pixels everywhere, so nothing in the art goes soft.
  for (const [width, height] of [[1152, 900], [820, 900], [390, 844], [320, 700]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
    assert.ok(await page.evaluate(() => document.querySelector(".bench").getBoundingClientRect().right
      <= document.querySelector(".stage").getBoundingClientRect().right), "the ledge leaves its card at " + width);
    const scales = await page.locator("canvas").evaluateAll((all) =>
      all.map((c) => [c.getBoundingClientRect().width / c.width, c.getBoundingClientRect().height / c.height]));
    for (const [x, y] of scales) assert.ok(x === y && Number.isInteger(x), width + " scale " + x + " by " + y);
    assert.ok(await page.locator("button, select").evaluateAll((all) =>
      all.every((b) => b.getBoundingClientRect().height >= 44)), "small button at " + width);
    const rows = await page.locator(".year button").evaluateAll((all) => new Set(all.map((b) => b.getBoundingClientRect().top)).size);
    assert.equal(rows, 1, "the season buttons share a row at " + width);
    await page.screenshot({ path: out(`robes-${width}.png`).pathname, fullPage: true });
  }

  await page.evaluate(() => (document.body.style.fontSize = "32px"));
  for (const [width, name, pose, look] of [[390, "Heather", "Working", "Christmas"], [320, "Heather", "Waiting", "Candlemas"], [320, "Fagan", "Done", "Good Friday"]]) {
    await page.setViewportSize({ width, height: 700 });
    await does(pose);
    await page.getByLabel("Time of year").selectOption(look);
    await press(name);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "large text overflows");
    const cut = await page.locator("button, h1, h2, h3, p, label, figcaption").evaluateAll((all) =>
      all.filter((el) => el.id !== "said" && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth)).map((el) => el.textContent));
    assert.deepEqual(cut, [], "large text is cut off");
  }
  await page.screenshot({ path: out("robes-320-large.png").pathname, fullPage: true });
  await page.evaluate(() => (document.body.style.fontSize = ""));
  await does("Working");
  await press("Today");
  await press("June");
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: out("robes-320-working.png").pathname });
  await does("Resting");
  await press("Agnes");

  assert.equal(await page.innerText("#swing"), "Swing feet");
  const rest = await pixels("actor");
  await page.waitForTimeout(500);
  assert.equal(await pixels("actor"), rest, "reduced motion should start still");
  await page.click("#swing");
  await page.waitForFunction((was) => document.querySelector("#actor").toDataURL() !== was, rest);
  await page.click("#swing");
  assert.equal(await pixels("actor"), rest, "holding still puts the feet down");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#swing").textContent === "Hold still");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => document.querySelector("#swing").textContent === "Swing feet");

  const sheet = await page.evaluate(() => {
    const z = 3, o = document.createElement("canvas"), g = o.getContext("2d");
    o.width = singers.length * 48 * z;
    o.height = names.length * 60 * z;
    g.imageSmoothingEnabled = false;
    g.fillStyle = "#1c1936";
    g.fillRect(0, 0, o.width, o.height);
    names.forEach((name, y) => singers.forEach((person, x) => {
      const c = document.createElement("canvas");
      c.width = 48;
      c.height = 58;
      paint(c, dressed(person, name));
      g.drawImage(c, x * 48 * z, y * 60 * z, 48 * z, 58 * z);
    }));
    return o.toDataURL();
  });
  await writeFile(out("robes-sheet.png"), Buffer.from(sheet.split(",")[1], "base64"));
  assert.deepEqual(errors, []);
  console.log("Passed clothes, singers, sizes, motion and layout checks.");
} finally {
  await browser.close();
}
