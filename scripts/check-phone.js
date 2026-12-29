import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";
import { faceSvg } from "../shared/choir/faces.js";
import { draw } from "../native/diagram/draw.js";

const browser = await chromium.launch({ channel: "chrome" });
await mkdir("artifacts", { recursive: true });
const base = process.env.PHONE_URL || "https://chorale.test/chorale/";
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#8deacb"/></svg>';

const mine = (text) => ({ by: "Cami", text });
const theirs = (by, text) => ({ by, text });
const thread = (name) =>
  Array.from({ length: 24 }, (_, i) =>
    i % 6 < 2
      ? mine("Question " + i + " about the supper plan")
      : theirs(name, "Reply " + i + ". " + "A sentence long enough to wrap. "),
  );

const hex = (i) => i.toString(16).padStart(12, "0");
const jot = (i, author = "rowan", extra = {}) => ({
  id: String(Date.UTC(2030, 0, 1) + i) + "-" + hex(i),
  at: Date.now() - (200 - i) * 60000,
  text: "Note " + i + ". The kettle is on and the altos want biscuits.",
  to: null,
  project: null,
  links: [],
  author: {
    rowan: { name: "Rowan", app: "Codex", verified: true, face: "api/faces/rowan.svg", key: "a" },
    sage: { name: "Sage", app: "Claude Code", verified: true, face: "api/faces/sage.svg", key: "b" },
    other: { name: "Rowan", app: "Claude Code", verified: true, face: "api/faces/rowan.svg", key: "c" },
    stranger: { name: "Codex", app: "Codex", verified: false, face: null, key: "d" },
  }[author],
  ...extra,
});
const jots = (from, to) =>
  Array.from({ length: to - from }, (_, i) => jot(from + i, i % 4 < 2 ? "rowan" : "sage"));

function herd() {
  const agents = [
    { address: "t1", name: "June", face: "api/faces/june.svg", status: "idle", where: "~ / 1", pinned: true },
    { address: "t2", name: "Wilhelmina Featherstonehaugh", face: null, status: "working", where: "~/Dev/a-very-long-project-folder-name / 2" },
    { address: "t3", name: "Rowan", face: "api/faces/rowan.svg", status: "blocked", where: "~ / 3" },
    { address: "t4", name: "Sage", face: "https://elsewhere.test/x.svg", status: "done", where: "~ / 4" },
    { address: "mini/t5", name: "Ash", face: "api/faces/broken.svg", status: "blocked", where: "", remote: true },
  ];
  return {
    agents,
    turns: Object.fromEntries(agents.map((a) => [a.address, thread(a.name)])),
    down: false,
    sent: [],
    notes: jots(100, 124),
    asked: [],
    drawn: [],
  };
}

async function open(query = "", { world = herd(), width = 390, height = 700 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (!process.env.PHONE_URL)
    await page.route("https://chorale.test/**", async (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: await readFile("artifacts/phone/index.html"),
      }),
    );
  await page.route("**/api/faces/**", (route) =>
    route.request().url().endsWith("broken.svg")
      ? route.fulfill({ status: 404 })
      : route.fulfill({ contentType: "image/svg+xml", body: svg }),
  );
  await page.route("**/version.txt", (route) =>
    route.fulfill({ contentType: "text/plain", body: world.version ?? "" }),
  );
  await page.route("**/api/diagram?**", (route) => {
    const source = new URL(route.request().url()).searchParams.get("source");
    world.drawn.push(source);
    try {
      return route.fulfill({ contentType: "image/svg+xml", body: draw(source).svg });
    } catch {
      return route.fulfill({ status: 422 });
    }
  });
  const answer = (route, agent) => {
    if (world.down) return route.fulfill({ status: 503 });
    if (!agent) return route.fulfill({ status: 404 });
    if (route.request().method() === "POST") {
      world.sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    const { name, face, status, address, remote, stop, canSend, canSendAnyway, app, profile, request, queue, canQueue } = agent;
    return route.fulfill({
      json: {
        ...(stop ? { stop } : {}),
        ...(app ? { app } : {}),
        ...(profile ? { profile } : {}),
        ...(agent.running === undefined ? {} : { running: agent.running }),
        ...(request ? { request } : {}),
        ...(queue ? { queue } : {}),
        ...(canQueue ? { canQueue } : {}),
        ...(canSendAnyway ? { canSendAnyway } : {}),
        name,
        face,
        status,
        address,
        key: "key",
        draftKey: "draft-" + address,
        photos: true,
        canSend: canSend ?? !remote,
        transcript: !remote,
        terminalOnly: !!remote,
        turns: world.turns[address],
      },
    });
  };
  await page.route("**/api/room**", (route) => {
    world.asked.push(route.request().method());
    if (world.down) return route.fulfill({ status: 503 });
    const before = new URL(route.request().url()).searchParams.get("before");
    const older = world.notes.filter((n) => !before || n.id < before);
    return route.fulfill({
      json: { notes: older.slice(-50), more: older.length > 50 },
    });
  });
  await page.route("**/api/june", (route) => answer(route, world.agents[0]));
  await page.route("**/api/agents**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const rest = path.split("/api/agents")[1];
    if (!rest)
      return world.down
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: { agents: world.agents } });
    const image = rest.split("/images/")[1];
    if (image) {
      world.fetched?.push(image);
      const picture = world.pictures?.[image] ?? world.pictures?.[image.replace("/small", "")];
      if (picture === "slow") return world.slow.push(route);
      // It fails, and then the question why is never answered.
      if (picture === "silent") return route.request().resourceType() === "fetch" ? world.slow.push(route) : route.fulfill({ status: 503 });
      return typeof picture === "string"
        ? route.fulfill({ contentType: "image/svg+xml", body: picture })
        : route.fulfill({ status: picture ?? 404 });
    }
    const address = decodeURIComponent(rest.slice(1));
    return answer(route, world.agents.find((a) => a.address === address));
  });
  await page.goto(base + query);
  await page.locator("main").waitFor();
  await page.evaluate(() => document.fonts.ready);
  const close = async () => {
    assert.deepEqual(errors, []);
    await context.close();
  };
  return { page, world, close };
}

const shot = (page, name) =>
  page.screenshot({ path: "artifacts/phone-" + name + ".png" });
const fits = async (page) =>
  assert.deepEqual(
    await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll("main,footer,header,nav,article,dialog[open]")]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.tagName),
    ),
    [],
  );
const tappable = async (page) =>
  assert.deepEqual(
    await page.evaluate(() =>
      [...document.querySelectorAll("button, a.agent, a.back, a.me, a.mine, summary, nav a, .cast a, article a")]
        .filter((e) => e.getClientRects().length)
        .map((e) => [e.id || e.className, e.getBoundingClientRect()])
        .filter(([, r]) => r.width < 44 || r.height < 44)
        .map(([name]) => name),
    ),
    [],
  );
const gap = (page) =>
  page
    .locator("main")
    .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
const names = (page) => page.locator(".agent .who b").allTextContents();
const larger = async (page) => {
  await page.locator(".aa").tap();
  for (let i = 0; i < 3; i++) await page.locator("#more").tap();
  await page.locator("#finished").tap();
};

describe("Phone page", { concurrency: true, timeout: 50000 }, () => {
  after(() => browser.close());

  test("The page opens on the live agent list whatever old view is asked for", async () => {
    for (const query of ["", "?view=choir", "?view=june", "?view=settings"]) {
      const { page, close } = await open(query);
      await page.locator(".agent").first().waitFor();
      assert.equal(await page.locator("h1").innerText(), "The choir");
      assert.equal(await page.locator("dialog[open]").count(), 0);
      const markup = await page.evaluate(() => {
        const copy = document.documentElement.cloneNode(true);
        copy.querySelectorAll("script, style").forEach((one) => one.remove());
        return copy.outerHTML;
      });
      assert.doesNotMatch(markup, /rehears/i);
      await close();
    }
  });

  test("Agents keep Herdr's order, whoever is waiting", async () => {
    const { page, close } = await open();
    await page.locator(".agent").first().waitFor();
    assert.deepEqual(await names(page), [
      "June",
      "Wilhelmina Featherstonehaugh",
      "Rowan",
      "Sage",
      "Ash",
    ]);
    await close();
  });

  test("Each row shows a face or the first letter, a name, a status and a place", async () => {
    const { page, close } = await open();
    const row = (name) => page.locator(".agent").filter({ hasText: name });
    await row("Rowan").waitFor();
    assert.equal(await row("Rowan").locator("img.avatar").getAttribute("src"), "api/faces/rowan.svg");
    assert.equal(await row("Rowan").locator(".status").innerText(), "Waiting");
    assert.match(await row("Rowan").innerText(), /~ \/ 3/);
    assert.equal(await row("Wilhelmina").locator(".avatar").innerText(), "W");
    assert.equal(await row("Sage").locator(".avatar").innerText(), "S");
    await row("Ash").locator("span.avatar").waitFor();
    assert.equal(await row("Ash").locator(".avatar").innerText(), "A");
    await close();
  });

  test("Tapping a row opens its conversation and Back returns to the list", async () => {
    const { page, close } = await open();
    await page.locator(".agent").filter({ hasText: "Rowan" }).tap();
    await page.locator("article").last().waitFor();
    assert.match(page.url(), /view=live&agent=t3$/);
    assert.equal(await page.locator("h1").innerText(), "Rowan");
    assert.equal(await page.locator("header img.avatar").getAttribute("src"), "api/faces/rowan.svg");
    await page.locator(".back").tap();
    await page.locator(".agent").first().waitFor();
    assert.equal(await page.locator("h1").innerText(), "The choir");
    await close();
  });

  test("Notification links open June or the named agent", async () => {
    for (const [query, heading] of [
      ["?view=live", "June"],
      ["?view=live&agent=t3", "Rowan"],
    ]) {
      const { page, close } = await open(query);
      await page.locator("article").last().waitFor();
      assert.equal(await page.locator("h1").innerText(), heading);
      await close();
    }
  });

  test("Replies format emphasis and code without interpreting examples or drafts", async () => {
    const world = herd();
    world.turns.t3 = [
      mine("Keep **these** and `this` literal."),
      theirs("Rowan", "**Ready.** Try `npm test` or [read more](https://example.test).\n```sh\necho '**hi** <img> https://example.test/long-path'\n```"),
    ];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.locator("article code.block").waitFor();
    assert.deepEqual(await page.locator("article p strong").allTextContents(), ["Ready."]);
    assert.deepEqual(await page.locator("article code").allTextContents(), [
      "npm test", "echo '**hi** <img> https://example.test/long-path'",
    ]);
    assert.equal(await page.locator("article p img").count(), 0);
    assert.deepEqual(await page.locator("article p a").allTextContents(), ["read more"]);
    assert.equal(await page.locator("article p").first().innerText(), world.turns.t3[0].text);
    await fits(page);
    await shot(page, "prose");
    await close();
  });

  test("Headings in replies are formatted at every level, and look-alikes stay as written", async () => {
    const world = herd();
    const odd = "#1 choice\n####### seven\n\\# escaped";
    world.turns.t3 = [
      mine("## Mine https://example.test/a"),
      theirs("Rowan", "# One\nText\n## Two **bold** `code`\n\n### [Three](https://example.test/b) ##\n#### Four\n##### Five\n###### Six\n" + odd + "\n```sh\n# a comment\n```\n### Last"),
    ];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const headings = page.locator("article").getByRole("heading");
    await headings.last().waitFor();
    assert.deepEqual(await headings.allTextContents(), ["One", "Two bold code", "Three", "Four", "Five", "Six", "Last"]);
    assert.deepEqual(
      await headings.evaluateAll((all) => all.map((el) => el.getAttribute("aria-level"))),
      ["2", "3", "4", "5", "6", "6", "4"],
    );
    assert.equal(await headings.locator("a").getAttribute("href"), "https://example.test/b");
    assert.equal(await page.locator("article code.block").textContent(), "# a comment");
    const all = await page.locator("article p").last().innerText();
    assert.ok(all.includes("#1 choice\n####### seven\n# escaped"), all);
    assert.equal(await page.locator("article p").first().innerText(), world.turns.t3[0].text);
    assert.equal(await page.locator("article p").first().locator("a").count(), 1);
    await fits(page);
    await shot(page, "headings");
    await close();
  });

  test("Tables have tinted rows and scroll sideways, and drawings keep their shape", async () => {
    const world = herd();
    const table = "| # of dishes | What it gives us |\n|---|---|\n| [Soup](https://example.test/soup) | **Warm** <b>and</b> quick |\n| Pie | " + "Featherstonehaugh ".repeat(6) + "|\n| Tea | |";
    const drawing = "          head\n           |\nshoulder --+-- " + "shoulder ".repeat(9);
    world.turns.t3 = [mine(table), theirs("Rowan", "Before\n\n" + table + "\n\nBetween\n```text\n" + drawing + "\n```\nAfter")];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const found = page.locator("article table");
    await found.waitFor();
    assert.equal(await found.count(), 1);
    assert.deepEqual(await found.locator("th").allTextContents(), ["# of dishes", "What it gives us"]);
    assert.equal(await found.getByRole("heading").count(), 0);
    assert.equal(await found.locator("tbody tr").count(), 3);
    assert.equal(await found.locator("a").getAttribute("href"), "https://example.test/soup");
    assert.equal(await found.locator("b").count(), 0);
    const tints = await found.locator("tbody tr").evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundColor));
    assert.equal(tints[0], tints[2]);
    assert.notEqual(tints[0], tints[1]);
    const code = page.locator("article code.block");
    assert.equal(await code.textContent(), drawing);
    assert.ok(await page.locator(".wide").last().evaluate((el) => el.scrollWidth > el.clientWidth && el.tabIndex === 0));
    assert.ok((await page.locator("article p").first().innerText()).includes("|---|---|"));
    for (const words of ["Before", "Between", "After"])
      assert.ok((await page.locator("article p").last().innerText()).includes(words));
    await fits(page);
    await shot(page, "tables");
    const wide = page.locator(".wide").last();
    await wide.evaluate((el) => (el.focus(), (el.scrollLeft = 120)));
    world.turns.t3 = [world.turns.t3[0], { ...world.turns.t3[1], text: world.turns.t3[1].text + " and more" }];
    await page.getByText("After and more").waitFor();
    assert.deepEqual(await wide.evaluate((el) => [el.scrollLeft, el === document.activeElement]), [120, true]);
    const [own, last] = world.turns.t3;
    const grid = (rows) => "| A | B |\n|---|---|\n" + ("| x | " + "y".repeat(12) + " |\n").repeat(rows);
    const long = grid(1).replace("| A | B |", "| A | " + "B".repeat(60) + " |");
    world.turns.t3 = [own, { ...last, text: long }];
    await page.locator("th", { hasText: "BBB" }).waitFor();
    await page.addStyleTag({ content: "article table { width: 900px }" });
    await page.locator(".wide").evaluate((el) => (el.scrollLeft = 90));
    world.turns.t3 = [own, { ...last, text: long + "| z | new row |\n" }];
    await page.getByText("new row").waitFor();
    assert.equal(await page.locator(".wide").evaluate((el) => el.scrollLeft), 90);
    await close();
  });

  test("An open page offers a newer version once, on every view, and leaves the reader alone", async () => {
    const world = herd();
    world.version = (await readFile("artifacts/phone/version.txt", "utf8")).trim();
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const update = page.getByRole("button", { name: "New version · Reload" });
    // As when Cami comes back to the page some minutes later.
    const comeBack = () =>
      page.evaluate(() => {
        updates.checked = 0;
        return checkUpdate();
      });
    await comeBack();
    assert.equal(await update.count(), 0);
    world.version = "";
    await comeBack();
    assert.equal(await update.count(), 0);
    world.version = "0123456789ab";
    await comeBack();
    await update.waitFor();
    assert.equal(await page.locator("article").count() > 0, true);
    await fits(page);
    await tappable(page);
    await shot(page, "update");
    const buffer = await page.screenshot();
    await page.locator("#files").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer });
    await page.getByRole("button", { name: "New version · Reload (clears photos)" }).waitFor();
    await page.locator("#tray button").first().tap();
    await page.getByRole("button", { name: "New version · Reload", exact: true }).waitFor();
    const sending = (on) =>
      page.evaluate((on) => {
        current.pending = on;
        repaint(current);
      }, on);
    await sending(true);
    assert.equal(await update.isDisabled(), true);
    await sending(false);
    assert.equal(await update.isDisabled(), false);
    await page.locator("a.back").tap();
    await page.locator(".agent").first().waitFor();
    assert.equal(await update.count(), 1);
    await fits(page);
    await page.evaluate(() => (window.old = true));
    await update.tap();
    await page.waitForFunction(() => !window.old);
    await close();
  });

  test("Everything Markdown has is drawn, and no words are lost while a reply grows", async () => {
    const world = herd();
    const text = await readFile("tests/fixtures/markdown.md", "utf8");
    world.turns.t3 = [theirs("Rowan", text)];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.locator("article hr").waitFor();
    const texts = (what) => page.locator("article " + what).allInnerTexts();
    assert.deepEqual(await page.getByRole("heading", { name: /heading/i }).allTextContents(), ["Heading one", "Setext heading"]);
    assert.deepEqual(await texts("em"), ["italic", "both", "italic too", "emphasis"]);
    assert.deepEqual(await texts("del"), ["struck", "x"]);
    assert.deepEqual(await texts("a"), ["Image: A cat", "Image: Badge", "the docs", "https://example.test/a", "www.example.test", "https://example.test/b_(c)", "link"]);
    assert.equal(await page.getByRole("link", { name: "Image: Badge" }).getAttribute("href"), "https://example.test/page");
    assert.deepEqual(await texts(".file"), ["build.js", "here", "half"]);
    assert.equal(await page.locator("article ol").first().getAttribute("start"), null);
    assert.equal(await page.locator("article ol[start='3'] > li").count(), 2);
    assert.equal(await page.locator("article ul ul ol li").innerText(), "Deep");
    assert.equal(await page.getByRole("img", { name: "Done", exact: true }).count(), 1);
    assert.equal(await page.getByRole("img", { name: "To do" }).count(), 1);
    assert.equal(await page.locator("article blockquote blockquote").innerText(), "nested");
    assert.deepEqual(await page.locator("article th").evaluateAll((all) => all.map((el) => el.style.textAlign)), ["", "center", "right"]);
    assert.equal(await page.locator("article td br").count(), 1);
    assert.deepEqual(await texts("code.block"), ["const a = `x` > 5;", "indented code"]);
    assert.equal(await page.locator("article p :is(details, summary, script, img)").count(), 0);
    const all = (await texts("p")).join("\n");
    for (const words of ["Escaped *stars* and & © 5 < 6.", "breaks stay", "Image: shot (/tmp/shot.png)", "here (docs/a.md), half (docs/50%.md)", "[this](javascript:alert(1))", "🎄 👩🏽‍💻 🏳️‍⚧️ 🚀 :unknown_one: at 10:30:45, ~5 and ~/Dev, *.js and *.ts, snake_case_name, 2 * 3 * 4, $5 and $6", "and a note[1].", "[1] The footnote words.", "More Hidden words", ">= 5 stays and an open `tick"])
      assert.ok(all.replace(/\s+/g, " ").includes(words), words);
    // Words of a coded character, a line break, an emoji's name, a path its label repeats, or the address of a linked picture.
    const gone = await page.evaluate((text) => {
      const words = (s) => s.match(/[\p{L}\p{N}]+/gu) ?? [];
      const missing = new Set();
      for (let end = 1; end <= text.length; end++) {
        const el = document.createElement("div");
        el.append(reply(text.slice(0, end)));
        const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let shown = "";
        while (nodes.nextNode()) shown += " " + nodes.currentNode.data;
        const here = new Set(words(shown));
        const linked = [...el.querySelectorAll("a")].flatMap((a) => words(a.href));
        const numbers = [...el.querySelectorAll("ol")].flatMap((ol) => [...ol.children].map((_, n) => String(ol.start + n)));
        for (const word of words(text.slice(0, end)))
          if (!here.has(word) && !linked.includes(word) && !numbers.includes(word)) missing.add(word);
      }
      return [...missing].sort();
    }, text);
    assert.deepEqual(gone.filter((word) => !["amp", "copy", "lt", "br", "tada", "rocket", "Users", "12", "js", "j", "x", "badge", "details", "summary"].includes(word)), []);
    await fits(page);
    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    await shot(page, "markdown");
    await close();
  });

  test("A singer's picture comes small, says when it can't be shown, and never moves the words", async () => {
    const world = herd();
    const [made, huge, broken, gone, busy, thin] = ["a", "b", "c", "d", "e", "f"].map((c) => c.repeat(32));
    const drawing = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#7a9"/></svg>`;
    world.pictures = { [made + "/small"]: "slow", [made]: drawing(1600, 900), [huge]: 413, [broken]: 422, [thin]: 415, [busy]: 503 };
    world.slow = [];
    world.fetched = [];
    const show = async (id) => {
      world.turns.t3 = [theirs("Rowan", "Here it is:"), { ...theirs("Rowan", ""), images: [id] }, theirs("Rowan", "After")];
      const opened = await open("?view=live&agent=t3", { world, width: 320 });
      await opened.page.getByText("After", { exact: true }).waitFor();
      await opened.page.evaluate(() => setSize(sizes.length - 1));
      const top = () => opened.page.getByText("After", { exact: true }).evaluate((el) => el.getBoundingClientRect().top + document.querySelector("main").scrollTop);
      return { ...opened, top };
    };
    const { page, top, close } = await show(made);
    await page.getByText("Opening image…").waitFor();
    const before = await top();
    await fits(page);
    await world.slow[0].fulfill({ contentType: "image/svg+xml", body: drawing(320, 180) });
    const open1 = page.getByRole("button", { name: "Image from Rowan. Open it larger" });
    await page.waitForFunction(() => document.querySelector(".pictures img")?.naturalWidth === 320);
    assert.equal(await page.getByText("Opening image…").count(), 0);
    assert.equal(await top(), before);
    // The large one is only fetched when she opens it, and leaves memory when she closes it.
    assert.deepEqual(new Set(world.fetched), new Set([made + "/small"]));
    await open1.tap();
    const large = page.getByRole("dialog", { name: "Picture" }).getByRole("img", { name: "Image from Rowan" });
    await large.waitFor();
    await page.waitForFunction(() => document.querySelector("#pictureView img").naturalWidth === 1600);
    await fits(page);
    await page.getByRole("button", { name: "Close" }).tap();
    await page.waitForFunction(() => !document.querySelector("#pictureView img"));
    assert.equal(await open1.evaluate((el) => el === document.activeElement), true);
    await close();
    // If the large one can't come, the small one stays.
    Object.assign(world.pictures, { [made + "/small"]: drawing(320, 180), [made]: 503 });
    const only = await show(made);
    await only.page.waitForFunction(() => document.querySelector(".pictures img")?.naturalWidth === 320);
    await only.page.getByRole("button", { name: "Image from Rowan. Open it larger" }).tap();
    await only.page.waitForTimeout(300);
    assert.equal(await only.page.locator("#pictureView img").evaluate((el) => el.naturalWidth), 320);
    await shot(only.page, "picture-made");
    await only.close();
    for (const [id, words] of [[huge, "Image · too large to show here"], [broken, "Image · damaged"], [thin, "Image · too thin to show here"], [gone, "Image · not available"]]) {
      const { page, top, close } = await show(id);
      await page.getByText(words, { exact: true }).waitFor({ timeout: 2500 });
      assert.equal(await top(), before, words);
      await fits(page);
      await close();
    }
    const late = await show(busy);
    const again = late.page.getByRole("button", { name: "Image from Rowan. It didn’t load. Try again" });
    await again.waitFor({ timeout: 10000 });
    assert.equal(await late.page.getByText("Image · didn’t load. Try again").count(), 1);
    assert.equal(await late.top(), before);
    await fits(late.page);
    await shot(late.page, "picture-again");
    world.pictures[busy] = drawing(320, 180);
    await again.tap();
    await late.page.getByRole("button", { name: "Image from Rowan. Open it larger" }).waitFor();
    await late.page.waitForFunction(() => document.querySelector(".pictures img")?.naturalWidth === 320);
    assert.equal(await late.top(), before);
    await late.close();
    // Her own, side by side, never write over each other.
    world.turns.t3 = [{ ...mine("Mine"), images: [busy, made, gone] }, theirs("Rowan", "After")];
    Object.assign(world.pictures, { [busy]: 503, [made + "/small"]: "slow" });
    const hers = await open("?view=live&agent=t3", { world, width: 320 });
    await hers.page.getByRole("button", { name: "Image 1 you sent. It didn’t load. Try again" }).waitFor({ timeout: 10000 });
    await hers.page.evaluate(() => setSize(sizes.length - 1));
    const boxes = await hers.page.locator(".pictures span").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, r.top, r.right, r.bottom]));
    assert.equal(boxes.length, 2);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], "words overlap");
    await fits(hers.page);
    await shot(hers.page, "picture-hers");
    await hers.close();
  });

  test("Footnotes, everyday HTML and notices are drawn, and nothing in a reply can act on the page", async () => {
    const world = herd();
    const plain = "Six.[^a] Press <kbd>Cmd</kbd>, <b>now</b>.\n\n[^a]: Or *later*.\n\n<details>\n<summary>More</summary>\n\n- Inside `x`\n\n</details>\n\n> [!NOTE]\n> Useful.\n\nAsk wren@example.test. **Bold:**then\n\n<ul><li>one</li><li>two</li></ul>";
    const rude = [
      '<script>window.ran = 1</script>', '<img src="x" onerror="window.ran = 2">', '<img src="https://elsewhere.test/spy.png" alt="Spy" onload="window.ran = 3">',
      '<a href="javascript:window.ran=4">tap</a>', '<a href="https://wren:pw@elsewhere.test/">odd</a>', '<iframe src="https://elsewhere.test"></iframe>', '<style>body{display:none}</style>',
      '<div style="position:fixed;inset:0;background:red" onclick="window.ran = 5">over everything</div>', '<b onmouseover="window.ran = 6">bold</b>', '<svg onload="window.ran = 7"></svg>',
      '<kbd>&lt;img src=x onerror=window.ran=8&gt;</kbd>', '[^x]\n\n[^x]: <img src=x onerror=window.ran=9>', '<a href="https://a.test/)<img src=x onerror=window.ran=10>">z</a>',
    ];
    world.turns.t3 = [theirs("Rowan", plain), mine("And?"), theirs("Rowan", rude.join("\n\n"))];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const asked = [];
    page.on("request", (request) => request.url().includes("elsewhere") && asked.push(request.url()));
    const shown = page.locator("article p").first();
    await shown.waitFor();
    assert.doesNotMatch(await shown.innerText(), /[<>*`]|\[[\^!]/);
    for (const words of ["Six.[1]", "Press Cmd, now.", "[1] Or later.", "More", "Inside x", "Note:", "Ask wren@example.test.", "Bold: then"])
      assert.ok((await shown.innerText()).includes(words), words);
    assert.deepEqual(await shown.locator("li").allInnerTexts(), ["Inside x", "one", "two"]);
    const last = page.locator("article p").last();
    assert.ok((await last.innerText()).includes("over everything"));
    assert.equal(await last.locator("script, img, iframe, style, svg, div, [style], [onclick], [onerror]").count(), 0);
    assert.deepEqual(await last.locator("a").evaluateAll((all) => all.map((a) => a.href)), ["https://elsewhere.test/spy.png"]);
    await page.evaluate(() => setSize(sizes.length - 1));
    await fits(page);
    await shot(page, "written-plainly");
    await page.waitForTimeout(300);
    assert.deepEqual([await page.evaluate(() => window.ran), asked], [undefined, []]);
    await close();
  });

  test("Math is drawn in plain characters, or whole as code, and fits", async () => {
    const world = herd();
    world.turns.t3 = [theirs("Rowan", "It costs $5 or $10, and $x^2 + \\frac{1}{2}$ is math.\n\n$$\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n\n- \\( \\alpha \\leq 3 \\)\n- $\\sum_{i=1}^{n} i^2$\n\n| A | B |\n|---|---|\n| $a_1$ | $90^\\circ$ |")];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const shown = page.locator("article p").first();
    await shown.waitFor();
    for (const words of ["It costs $5 or $10, and x² + ½ is math.", "x = (−b ± √(b² − 4ac))/(2a)", "α ≤ 3", "a₁", "90°"])
      assert.ok((await shown.innerText()).includes(words), words);
    assert.deepEqual(await shown.locator("code").allInnerTexts(), ["\\sum_{i=1}^{n} i^2"]);
    await page.evaluate(() => setSize(sizes.length - 1));
    await fits(page);
    await shot(page, "math");
    await close();
  });

  test("A picture the Mac never answers for ends in Try again, not in waiting", async () => {
    const world = herd(), id = "a".repeat(32);
    Object.assign(world, { slow: [], pictures: { [id]: "silent" } });
    world.turns.t3 = [theirs("Rowan", "Soon")];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.getByText("Soon", { exact: true }).waitFor();
    await page.evaluate(() => {
      const real = AbortSignal.timeout.bind(AbortSignal);
      window.limits = [];
      AbortSignal.timeout = (ms) => (window.limits.push(ms), real(ms === 8000 ? 100 : ms));
    });
    world.turns.t3 = [theirs("Rowan", "Soon"), { ...theirs("Rowan", ""), images: [id] }];
    await page.getByText("Opening image…").waitFor();
    await page.getByRole("button", { name: "Image from Rowan. It didn’t load. Try again" }).waitFor({ timeout: 8000 });
    assert.equal(await page.getByText("Opening image…").count(), 0);
    assert.equal((await page.evaluate(() => window.limits)).filter((ms) => ms === 8000).length, 2);
    await close();
  });

  test("Pictures sent and made show in the chat, open larger, and never move the words", async () => {
    const world = herd();
    const [sentId, made, gone] = ["a", "b", "c"].map((c) => c.repeat(32));
    const drawing = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#7a9"/></svg>`;
    world.turns.t3 = [
      { ...mine("Look at **this**"), images: [sentId, gone] },
      theirs("Rowan", "Here is mine:"),
      { ...theirs("Rowan", ""), images: [made] },
      theirs("Rowan", "After"),
    ];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.getByText("After", { exact: true }).waitFor();
    await page.getByText("Image · not available").nth(2).waitFor();
    const top = () => page.getByText("After", { exact: true }).evaluate((el) => el.getBoundingClientRect().top + document.querySelector("main").scrollTop);
    const before = await top();
    world.pictures = { [sentId]: drawing(600, 1200), [made]: drawing(1600, 900) };
    await page.reload();
    const small = page.getByRole("button", { name: "Image 1 you sent. Open it larger" });
    const large = page.getByRole("button", { name: "Image from Rowan. Open it larger" });
    await large.waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll(".pictures img")].every((img) => img.complete && img.naturalWidth));
    assert.equal(await top(), before);
    assert.equal(await page.locator("article p").first().innerText().then((t) => t.split("\n")[0]), "Look at **this**");
    await fits(page);
    await shot(page, "pictures");
    await small.tap();
    const box = page.getByRole("dialog", { name: "Picture" });
    const img = box.getByRole("img", { name: "Image 1 you sent" });
    await img.waitFor();
    const width = (await img.boundingBox()).width;
    await img.tap({ position: { x: 300, y: 500 } });
    assert.ok((await img.boundingBox()).width > width * 2);
    assert.ok(await page.locator("#pictureView").evaluate((el) => el.scrollLeft > 0 && el.scrollTop > 0));
    await shot(page, "picture-near");
    await box.getByRole("button", { name: "Close" }).tap();
    await box.waitFor({ state: "hidden" });
    // The next check keeps the same picture elements.
    const kept = await large.elementHandle();
    world.turns.t3 = [...world.turns.t3, theirs("Rowan", "More")];
    await page.getByText("More", { exact: true }).waitFor();
    assert.ok(await kept.evaluate((el) => el.isConnected));
    await close();
  });

  test("A quote has a bar beside it and no marks, whatever it holds", async () => {
    const world = herd();
    const text = "Ask something like:\n\n> Draw me a **big** flowchart.\n>\n> > And another\n>\n> | A | B |\n> |---|---|\n> | 1 | 2 |\n\nOn the Mac, `a > b`.\n```\n> code\n```";
    world.turns.t3 = [theirs("Rowan", text), theirs("Rowan", ">".repeat(3000) + " deep")];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const first = page.locator("article").first();
    assert.equal(await first.getByRole("blockquote").count(), 2);
    const quote = first.getByRole("blockquote").first();
    assert.doesNotMatch(await quote.innerText(), />|\|/);
    assert.equal(await quote.locator("strong").textContent(), "big");
    assert.equal(await quote.locator("table").count(), 1);
    assert.match(await first.innerText(), /a > b[\s\S]*> code/);
    await fits(page);
    await first.scrollIntoViewIfNeeded();
    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    await shot(page, "quote");
    await close();
  });

  test("A reply caught halfway through code shows its words, and the chat keeps updating", async () => {
    const world = herd();
    world.turns.t3 = [theirs("Rowan", "Start")];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    for (const text of ["Start and run `npm", "Start and run `npm test`", "Start and run `npm test` then ``", "Start and run `npm test` then ``x`` and\n\n> `a\n\nb` end"]) {
      world.turns.t3 = [theirs("Rowan", text)];
      const plain = text.replaceAll("`npm test`", "npm test").replaceAll("``x``", "x").replace("> ", "");
      await page.waitForFunction(
        (words) => document.querySelector("article p").innerText.replace(/\s+/g, " ").trim() === words,
        plain.replace(/\s+/g, " "),
      );
    }
    world.turns.t3 = [theirs("Rowan", "> > > > x\n> > > > > y\n> > > >\n> > > > | A | B |\n> > > > |---|---|\n> > > > | 1 | 2 |\n\n>= 5 stays")];
    await page.getByText(">= 5 stays").waitFor();
    assert.match(await page.locator("article p").first().innerText(), /x\s+y/);
    await close();
  });

  test("A mistake in drawing a reply shows its words, and doesn't stop the chat", async () => {
    const world = herd();
    world.turns.t3 = [theirs("Rowan", "One")];
    const { page } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.evaluate(() => {
      headingOf = () => {
        throw Error("Broken on purpose");
      };
    });
    world.turns.t3 = [theirs("Rowan", "One\n\n# Two")];
    await page.getByText("# Two").waitFor();
    await page.evaluate(() => {
      const paint = current.paint;
      current.paint = () => {
        current.paint = paint;
        throw Error("Broken on purpose");
      };
    });
    world.turns.t3 = [theirs("Rowan", "One\n\nThree")];
    await page.getByText("Three").waitFor({ timeout: 20000 });
    await page.context().close();
  });

  test("A diagram is drawn at reading size and stays put, and one that can't be drawn shows its words", async () => {
    const world = herd();
    const good = "flowchart LR\n A[Phone] -->|asks| B[Mac]\n B --> C[June] --> D[Kit] --> E[Heather]";
    const text = "Look\n```mermaid\n" + good + "\n```\n```mermaid\npie title Pets\n```\nDone";
    world.turns.t3 = [theirs("Rowan", text)];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    const img = page.locator("article img.diagram");
    await img.waitFor();
    assert.equal(await img.getAttribute("alt"), "Diagram. Phone to Mac: asks. Mac to June. June to Kit. Kit to Heather.");
    const drawing = await img.evaluate((el) => el.getBoundingClientRect().width / el.naturalWidth);
    const size = await img.evaluate((el) => parseFloat(getComputedStyle(el.parentNode).fontSize));
    assert.ok(Math.abs(drawing * 13 - size) < 0.5, "words at " + drawing * 13);
    assert.equal(await page.locator("article .wide code").textContent(), "pie title Pets");
    await page.locator(".wide").first().evaluate((el) => (el.scrollLeft = 70));
    world.turns.t3 = [theirs("Rowan", text + " and dusted")];
    await page.getByText("Done and dusted").waitFor();
    assert.equal(await page.locator(".wide").first().evaluate((el) => el.scrollLeft), 70);
    assert.deepEqual(world.drawn, [good, "pie title Pets"]);
    await fits(page);
    await shot(page, "diagram");
    await close();
  });

  test("Consecutive messages from one speaker share a single face and name", async () => {
    const world = herd();
    world.turns.t3 = [mine("one"), mine("two"), theirs("Rowan", "three"), theirs("Rowan", "four"), mine("five")];
    const { page, close } = await open("?view=live&agent=t3", { world });
    await page.locator("article").last().waitFor();
    assert.deepEqual(
      await page.locator("article").evaluateAll((all) =>
        all.map((a) => a.querySelector(".by strong")?.textContent || ""),
      ),
      ["Cami", "", "Rowan", "", "Cami"],
    );
    assert.equal(await page.locator(".by .avatar").count(), 3);
    await close();
  });

  test("When a group's first message drops off the next takes its face and name without moving the reader", async () => {
    const world = herd();
    world.turns.t3 = [theirs("Rowan", "Oldest"), ...thread("Rowan").map((t, i) => theirs("Rowan", i + " " + t.text))];
    const { page, close } = await open("?view=live&agent=t3", { world });
    await page.locator("article").last().waitFor();
    await page.locator("main").evaluate((main) => (main.scrollTop = 300));
    await page.locator("#latest").waitFor();
    const reading = await page.locator("article").evaluateAll((all) => {
      const top = document.querySelector("main").getBoundingClientRect().top;
      const el = all.find((a) => a.querySelector("p").getBoundingClientRect().top > top);
      el.dataset.reading = "yes";
      return el.querySelector("p").getBoundingClientRect().top;
    });
    world.turns.t3 = [...world.turns.t3.slice(1), theirs("Rowan", "Newest")];
    await page.getByText("↓ New reply").waitFor();
    assert.equal(await page.locator(".by").count(), 1);
    assert.equal(await page.locator("article").first().locator(".by strong").innerText(), "Rowan");
    const now = await page.locator("[data-reading] p").evaluate((p) => p.getBoundingClientRect().top);
    assert.ok(Math.abs(now - reading) < 2, `moved from ${reading} to ${now}`);
    await close();
  });

  test("A name that changes mid-conversation updates the labels and keeps the draft and messages", async () => {
    const world = herd();
    world.agents[2].status = "idle";
    const { page, close } = await open("?view=live&agent=t3", { world });
    await page.locator("article").last().waitFor();
    await page.locator("textarea").fill("Half a thought");
    await page.locator("article p").first().evaluate((p) => (p.dataset.kept = "yes"));
    Object.assign(world.agents[2], { name: "Marlowe <b>", face: null, status: "blocked" });
    world.turns.t3 = world.turns.t3.map((t) => (t.by === "Cami" ? t : theirs("Marlowe <b>", t.text)));
    await page.getByRole("heading", { name: "Marlowe <b>" }).waitFor();
    assert.equal(await page.locator("article p[data-kept]").count(), 1);
    assert.equal(await page.locator("textarea").inputValue(), "Half a thought");
    assert.equal(await page.locator("textarea").getAttribute("aria-label"), "Message live Marlowe <b>");
    assert.equal(await page.locator("#send").getAttribute("aria-label"), "Send to live Marlowe <b>");
    assert.equal(await page.locator(".attention summary").innerText(), "Marlowe <b> is waiting");
    assert.equal(await page.locator(".by strong").filter({ hasText: "Rowan" }).count(), 0);
    assert.equal(await page.locator("header .avatar").innerText(), "M");
    assert.equal(await page.title(), "Marlowe <b> · Chorale");
    assert.equal(await page.getByText(/session changed/).count(), 0);
    assert.equal(await page.locator("article b, header b").count(), 0);
    await close();
  });

  test("The list, the conversation and the profile say the same word for an agent", async () => {
    const request = { id: "a".repeat(32), heading: "Rowan is asking for permission", text: "Light the candles?", cut: false, choices: ["Yes", "No"] };
    for (const [change, word] of [
      [{ status: "idle" }, "Idle"],
      [{ status: "working" }, "Working"],
      [{ status: "done" }, "Done"],
      [{ status: "error" }, "Stopped"],
      [{ status: "blocked" }, "Waiting"],
      [{ status: "blocked", request: { ...request, choices: [], answered: true } }, "Waiting"],
      [{ status: "blocked", request }, "Asking"],
    ]) {
      const world = herd();
      Object.assign(world.agents[2], change);
      const { page, close } = await open("", { world });
      const row = page.locator(".agent").filter({ hasText: "Rowan" });
      await row.locator(".status", { hasText: word }).waitFor();
      await row.tap();
      await page.locator("header .title small", { hasText: new RegExp("^" + word + "$") }).waitFor();
      await page.locator("a.me").tap();
      await page.locator(".profile dd", { hasText: new RegExp("^" + word + "$") }).waitFor();
      await close();
    }
  });

  test("A long name at the largest text leaves the message box on a small screen", async () => {
    const world = herd();
    Object.assign(world.agents[1], { canSend: false, canQueue: true, queue: { waiting: [{ id: "a.2", text: "Then lay the spoons" }], aside: [{ id: "a.1", text: "And the forks", why: "Terminal changed" }], received: [] } });
    const { page, close } = await open("?view=live&agent=t2", { world, width: 320, height: 568 });
    await larger(page);
    await page.locator("#queue summary").tap();
    const { bottom } = await page.locator("textarea").evaluate((el) => el.getBoundingClientRect());
    assert.ok(bottom <= 568, String(bottom));
    assert.equal(await page.locator("h1").textContent(), "Wilhelmina Featherstonehaugh");
    await close();
  });

  test("A server that sends no face and no name for June still works", async () => {
    const world = herd();
    delete world.agents[0].face;
    delete world.agents[0].name;
    world.turns.t1 = [theirs("June", "Hello")];
    const { page, close } = await open("?view=live", { world });
    await page.getByText("Hello").waitFor();
    assert.equal(await page.locator("h1").innerText(), "June");
    assert.equal(await page.locator("header .avatar").innerText(), "J");
    assert.equal(await page.locator(".by .avatar").innerText(), "J");
    await close();
  });

  test("The list says plainly when no agents are running", async () => {
    const world = herd();
    world.agents = [];
    const { page, close } = await open("", { world });
    await page.getByText("No agents are running.").waitFor();
    await close();
  });

  test("An unreachable Mac is said plainly and the last list stays marked out of date", async () => {
    const { page, world, close } = await open();
    await page.locator(".agent").first().waitFor();
    world.down = true;
    await page.getByText("Can’t reach the Mac. This list may be out of date.").waitFor();
    assert.equal(await page.locator(".agent").count(), 5);
    assert.equal(await page.getByText("No agents are running.").count(), 0);
    world.down = false;
    await page.getByText(/out of date/).waitFor({ state: "detached" });
    await close();
  });

  test("An unreachable Mac with no list yet claims nothing about agents", async () => {
    const world = herd();
    world.down = true;
    const { page, close } = await open("", { world });
    await page.getByText("Can’t reach the Mac.", { exact: true }).waitFor();
    assert.equal(await page.getByText("No agents are running.").count(), 0);
    await close();
  });

  test("Settings say what happens to unsent text and photos", async () => {
    const { page, close } = await open();
    await page.locator(".aa").tap();
    await page.getByText("Unsent text stays on this phone. Photos clear on reload.").waitFor();
    await shot(page, "settings");
    await close();
  });

  test("A long conversation opens at the end and holds its place when a reply arrives", async () => {
    const { page, world, close } = await open("?view=live&agent=t3");
    await page.locator("article").last().waitFor();
    assert.ok((await gap(page)) < 3);
    await page.locator("main").evaluate((el) => (el.scrollTop -= 640));
    await page.locator("#latest").waitFor();
    const y = await page.locator("main").evaluate((el) => el.scrollTop);
    world.turns.t3 = [...world.turns.t3, theirs("Rowan", "One more")];
    await page.getByText("↓ New reply").waitFor();
    assert.ok(Math.abs((await page.locator("main").evaluate((el) => el.scrollTop)) - y) < 3);
    await page.locator("#latest").tap();
    assert.ok((await gap(page)) < 3);
    await page.locator(".attention summary").tap();
    assert.equal(await page.locator("details[open]").count(), 1);
    await close();
  });

  test("A draft and a photo stay with their agent and clear on send", async () => {
    const { page, world, close } = await open("?view=live&agent=t2");
    await page.locator("article").last().waitFor();
    await page.locator("textarea").fill("Testing\nmy draft");
    const buffer = await page.screenshot();
    await page.locator("#files").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer });
    await page.locator("#tray img").waitFor();
    await shot(page, "tray");
    await page.locator(".back").tap();
    await page.locator(".agent").filter({ hasText: "June" }).tap();
    await page.locator("article").last().waitFor();
    assert.equal(await page.locator("textarea").inputValue(), "");
    assert.equal(await page.locator("#tray img").count(), 0);
    await page.locator(".back").tap();
    await page.locator(".agent").filter({ hasText: "Wilhelmina" }).tap();
    assert.equal(await page.locator("textarea").inputValue(), "Testing\nmy draft");
    await page.locator("#send").tap();
    await page.locator("#tray img").waitFor({ state: "detached" });
    assert.equal(await page.locator("textarea").inputValue(), "");
    assert.equal(world.sent.length, 1);
    assert.equal(world.sent[0].images.length, 1);
    await close();
  });

  for (const width of [320, 390])
    test(`Every screen fits at ${width} pixels with normal and the largest text`, async () => {
      const { page, close } = await open("", { width, height: 640 });
      for (const size of ["", "-large"]) {
        if (size) await larger(page);
        await page.locator(".agent").first().waitFor();
        await fits(page);
        await tappable(page);
        await shot(page, "list-" + width + size);
        for (const name of ["June", "Wilhelmina", "Ash"]) {
          await page.goto(base + "?view=live&agent=" + encodeURIComponent({ June: "t1", Wilhelmina: "t2", Ash: "mini/t5" }[name]));
          if (name === "Ash") await page.getByText(/Terminal only\./).waitFor();
          else await page.locator("article").last().waitFor();
          await fits(page);
          await tappable(page);
          await shot(page, name.toLowerCase() + "-" + width + size);
        }
        await page.locator(".aa").tap();
        await fits(page);
        await tappable(page);
        await page.locator("#finished").tap();
        await page.goto(base);
      }
      await close();
    });

  test("The message box stays aligned with Send and grows with a second line at every size", async () => {
    const { page, close } = await open("?view=live&agent=t2", { height: 700 });
    await page.locator("article").last().waitFor();
    await larger(page);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      for (let i = 0; i < 5; i++) {
        const box = page.locator("textarea");
        // Compare the controls in the same layout frame during viewport changes.
        const [rect, send] = await page.evaluate(() =>
          ["textarea", "#send"].map((selector) =>
            document.querySelector(selector).getBoundingClientRect().toJSON(),
          ),
        );
        assert.ok(Math.abs(rect.y + rect.height / 2 - send.y - send.height / 2) < 1);
        assert.ok(rect.height < 70);
        await box.fill("a\nb");
        assert.ok((await box.boundingBox()).height > rect.height);
        await box.fill("");
        if (i === 4) break;
        await page.locator(".aa").tap();
        await page.locator(width === 320 ? "#less" : "#more").tap();
        await page.locator("#finished").tap();
      }
    }
    await close();
  });

  test("The agent list keeps updating after a slow first load and a trip to a chat", async () => {
    const world = herd();
    const { page, close } = await open("", { world });
    // The first visit's request answers before the second's, both late.
    const delays = [600, 900];
    await page.route("**/api/agents", async (route) => {
      await new Promise((done) => setTimeout(done, delays.shift() ?? 0));
      await route.fulfill({ json: { agents: world.agents } }).catch(() => {});
    });
    await page.evaluate(() => {
      history.pushState(null, "", "?view=live&agent=t3");
      dispatchEvent(new PopStateEvent("popstate"));
      history.pushState(null, "", "?view=agents");
      dispatchEvent(new PopStateEvent("popstate"));
      history.pushState(null, "", "?view=live&agent=t3");
      dispatchEvent(new PopStateEvent("popstate"));
      history.pushState(null, "", "?view=agents");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.waitForTimeout(1200);
    world.agents[3].name = "Renamed";
    await page.locator(".agent b", { hasText: "Renamed" }).waitFor();
    await close();
  });

  test("Messages from other agents carry their own names, apart from Cami's", async () => {
    const world = herd();
    const note = (by, text) => ({ by, text, note: true });
    world.turns.t3 = [
      mine("Ask around"),
      note("Wren <i>", "Report one"),
      note("Wren <i>", "Report two"),
      note("Rowan", "Same name as this agent"),
      theirs("Rowan", "Thanks both"),
    ];
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.getByText("Thanks both").waitFor();
    assert.deepEqual(await page.locator(".by strong").allTextContents(), [
      "Cami",
      "Wren <i>",
      "Wren <i>",
      "Rowan",
      "Rowan",
    ]);
    assert.equal(await page.locator(".by.note").count(), 3);
    const noteBody = page.getByText("Report one", { exact: true });
    assert.equal(await noteBody.isVisible(), false);
    await page.locator("summary.by.note").first().tap();
    await noteBody.waitFor();
    assert.equal(await page.getByText("Report two").isVisible(), false);
    await page.locator("summary.by.note").first().press("Enter");
    assert.equal(await noteBody.isVisible(), false);
    assert.equal(await page.locator(".by.note img").count(), 0);
    await fits(page);
    await shot(page, "notes-320");
    await close();
  });

  test("Opening a long coordination note holds its place through a rename and two polls", async () => {
    const world = herd();
    const report = { by: "Agent t7", note: true, text: "A very long report. ".repeat(300) };
    world.turns.t3 = [...thread("Rowan"), report];
    const { page, close } = await open("?view=live&agent=t3", { world });
    try {
      const label = page.locator("summary.by.note");
      await label.tap();
      await page.locator("#latest").waitFor();
      const position = () => page.locator("main").evaluate((el) => el.scrollTop);
      const before = await position();
      report.by = "Timber";
      await page.getByText("Timber", { exact: true }).waitFor();
      await page.waitForResponse((r) => r.url().includes("/api/agents/t3"));
      assert.equal(await position(), before);
      assert.equal(await page.locator("details[open]").count(), 1);
    } finally { await close(); }
  });

  const outOfUsage = () => {
    const world = herd();
    Object.assign(world.agents[2], {
      status: "error",
      stop: { until: Date.now() + 3600000 },
      canSend: false,
    });
    world.turns.t3 = [
      mine("Carry on"),
      theirs("Rowan", "Working on it"),
      { by: "Rowan", stop: true, text: "Rowan is out of Codex usage. Try again at 4:23 PM." },
    ];
    return world;
  };

  test("A usage stop is a notice with no face, and the next message is bylined again", async () => {
    const world = outOfUsage();
    world.turns.t3.push(theirs("Rowan", "Back now"));
    const { page, close } = await open("?view=live&agent=t3", { world });
    await page.getByText("Back now").waitFor();
    const notice = page.locator("article.stop");
    assert.equal(await notice.getAttribute("role"), "status");
    assert.equal(await notice.locator(".by, .avatar").count(), 0);
    assert.deepEqual(
      await page.locator("article").evaluateAll((all) =>
        all.map((a) => a.querySelector(".by strong")?.textContent || ""),
      ),
      ["Cami", "Rowan", "", "Rowan"],
    );
    await close();
  });

  test("Out of usage keeps the draft, and Send returns when the reset passes", async () => {
    const world = outOfUsage();
    const { page, close } = await open("?view=live&agent=t3", { world, width: 320 });
    await page.locator("article.stop").waitFor();
    assert.equal(await page.locator("header .title small").innerText(), "Out of usage");
    await page.locator("textarea").fill("For later");
    assert.ok(await page.locator("#send").isDisabled());
    await shot(page, "stop-320");
    await larger(page);
    await fits(page);
    await tappable(page);
    await shot(page, "stop-320-large");
    delete world.agents[2].stop;
    world.agents[2].canSend = true;
    world.turns.t3[2].text = "Rowan ran out of Codex usage. You can send again.";
    await page.getByText(/You can send again/).waitFor();
    assert.equal(await page.locator("article.stop").count(), 1);
    assert.equal(await page.locator("header .title small").innerText(), "Stopped");
    assert.equal(await page.locator("textarea").inputValue(), "For later");
    assert.ok(await page.locator("#send").isEnabled());
    assert.equal(world.sent.length, 0);
    await close();
  });

  test("A stop with no known time still says Out of usage and lets Cami send", async () => {
    const world = outOfUsage();
    world.agents[2].stop = { until: null };
    world.agents[2].canSend = true;
    const { page, close } = await open("?view=live&agent=t3", { world });
    await page.locator("article.stop").waitFor();
    assert.equal(await page.locator("header .title small").innerText(), "Out of usage");
    await page.locator("textarea").fill("Try now");
    assert.ok(await page.locator("#send").isEnabled());
    await close();
  });

  test("The list says Out of usage without marking that agent, and Stopped for other errors", async () => {
    const world = herd();
    Object.assign(world.agents[2], { stopped: true });
    Object.assign(world.agents[3], { status: "error" });
    const { page, close } = await open("", { world });
    await page.locator(".agent").first().waitFor();
    // "Out of usage" holds the letters of Sage, so rows are found by their name.
    const row = (name) =>
      page.locator(".agent").filter({ has: page.locator("b", { hasText: name }) });
    assert.equal(await row("Rowan").locator(".status").innerText(), "Out of usage");
    assert.equal(await row("Sage").locator(".status").innerText(), "Stopped");
    assert.doesNotMatch(await row("Rowan").getAttribute("class"), /waiting/);
    await shot(page, "list-stopped");
    await close();
  });

  test("Send anyway appears only while usage is the reason, and sends once when tapped", async () => {
    const world = herd();
    const sage = world.agents[3];
    Object.assign(sage, {
      stop: { until: Date.now() + 3600000 },
      canSend: false,
      canSendAnyway: true,
    });
    world.turns.t4 = [
      mine("Go"),
      { by: "Sage", stop: true, text: "Sage is out of Codex usage. Try again at 4:23 PM." },
    ];
    const { page, close } = await open("?view=live&agent=t4", { world, width: 320 });
    const anyway = page.getByRole("button", { name: "Send anyway" });
    await anyway.waitFor();
    assert.ok(await anyway.isDisabled());
    await page.locator("textarea").fill("Credits are in");
    assert.ok(await page.locator("#send").isDisabled());
    await page.locator("textarea").press("Meta+Enter");
    assert.equal(world.sent.length, 0);
    await larger(page);
    await fits(page);
    await tappable(page);
    await shot(page, "anyway-320-large");
    await anyway.tap();
    await page.getByText("Sent.", { exact: true }).waitFor();
    assert.equal(world.sent.length, 1);
    assert.equal(world.sent[0].anyway, true);
    assert.equal(world.sent[0].text, "Credits are in");
    for (const key of ["stop", "canSend", "canSendAnyway"]) delete sage[key];
    await anyway.waitFor({ state: "hidden" });
    await page.locator("textarea").fill("Next");
    await page.locator("#send").tap();
    await page.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.equal(world.sent[1].anyway, undefined);
    await close();
  });

  const session = "00000000-0000-4000-8000-000000000001";
  const older = "00000000-0000-4000-8000-000000000002";
  const command =
    "cd '/Users/test/Dev/a-very-long-project-folder-name-with-no-spaces-at-all' && claude --resume " + session;
  const profiled = () => {
    const world = herd();
    Object.assign(world.agents[0], { app: "codex", profile: { command: "codex resume " + session, session, earlier: [] } });
    Object.assign(world.agents[2], { app: "claude-code", profile: { command, session, earlier: [older] } });
    return world;
  };

  test("Tapping the face or name opens the profile, and Back keeps the draft", async () => {
    const { page, close } = await open("?view=live&agent=t3", { world: profiled() });
    await page.locator("article").last().waitFor();
    await page.locator("textarea").fill("Half a thought");
    for (const target of ["header a.me .avatar", "header a.me h1"]) {
      await page.locator(target).tap();
      await page.locator(".profile .command").waitFor();
      assert.match(page.url(), /view=profile&agent=t3$/);
      assert.equal(await page.locator("h1").innerText(), "Rowan");
      assert.equal(await page.locator(".profile img.avatar").getAttribute("src"), "api/faces/rowan.svg");
      assert.equal(await page.locator(".profile .command").innerText(), command);
      const facts = await page.locator(".profile dl").innerText();
      for (const fact of ["Claude Code", "Waiting", "~ / 3", "t3"]) await page.getByText(fact).first().waitFor();
      assert.match(facts, /Claude Code/);
      assert.deepEqual(await page.locator(".profile li").allTextContents(), [older]);
      await page.locator(".back").tap();
      await page.locator("article").last().waitFor();
      assert.match(page.url(), /view=live&agent=t3$/);
      assert.equal(await page.locator("textarea").inputValue(), "Half a thought");
    }
    await close();
  });

  test("June's resume command goes while the Mac can't tell whether June is open, and comes back once it can", async () => {
    const world = profiled(), june = world.agents[0], known = { profile: june.profile, running: undefined, status: june.status };
    const away = { running: false, status: "Not running", profile: known.profile };
    const doubt = { running: null, status: "Can’t tell", profile: { command: null, session: null, earlier: [] } };
    const { page, close } = await open("?view=profile", { world });
    const command = page.locator(".profile .command"), cant = page.getByText("The Mac can’t tell right now whether June is already open.");
    for (const state of [known, away]) {
      Object.assign(june, state);
      await command.waitFor();
      assert.equal(await command.innerText(), "codex resume " + session);
      assert.equal(await cant.count(), 0);
      Object.assign(june, doubt);
      await cant.waitFor();
      assert.equal(await command.count(), 0);
      assert.equal(await page.getByRole("button", { name: /Cop/ }).count(), 0);
      assert.doesNotMatch(await page.locator("main").innerText(), /codex resume|isn’t running|Not running/);
    }
    await shot(page, "profile-june-unsure");
    await close();
  });

  test("June's command goes when the Mac stops answering, and another singer's stays", async () => {
    const world = profiled();
    const { page, close } = await open("?view=profile", { world });
    const command = page.locator(".profile .command");
    await command.waitFor();
    await page.route("**/api/june", (route) => route.fulfill({ status: 503 }));
    await page.getByText("The Mac can’t tell right now whether June is already open.").waitFor();
    assert.equal(await command.count(), 0);
    await page.unroute("**/api/june");
    await page.route("**/api/june", (route) => route.fulfill({ json: { name: "June", key: "k", draftKey: null, status: "Not running", running: false, turns: [], profile: world.agents[0].profile } }));
    await command.waitFor();
    await close();
    const other = await open("?view=profile&agent=t3", { world: profiled() });
    await other.page.locator(".profile .command").waitFor();
    await other.page.route("**/api/agents/t3", (route) => route.fulfill({ status: 503 }));
    await other.page.getByText("Can’t reach Rowan.").waitFor();
    assert.equal(await other.page.locator(".profile .command").count(), 1);
    await other.close();
  });

  test("June's conversation says when the Mac can't tell, and not that June has gone", async () => {
    const world = profiled();
    Object.assign(world.agents[0], { running: null, status: "Can’t tell", canSend: false, profile: { command: null, session: null, earlier: [] } });
    const { page, close } = await open("?view=live", { world });
    await page.locator("#notice", { hasText: "The Mac can’t tell right now whether June is running." }).waitFor();
    await close();
  });

  test("June's profile has its own address and Copy takes the exact command", async () => {
    const { page, close } = await open("?view=live", { world: profiled() });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.locator("article").last().waitFor();
    await page.locator("header a.me").tap();
    await page.locator(".profile .command").waitFor();
    assert.match(page.url(), /view=profile$/);
    await page.getByRole("button", { name: "Copy" }).tap();
    await page.getByRole("button", { name: "Copied" }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "codex resume " + session);
    assert.equal(await page.getByText("Earlier conversations").count(), 0);
    await close();
  });

  test("A profile with no ID says so, and unsafe values are never markup", async () => {
    const world = profiled();
    const { page, close } = await open("?view=profile&agent=mini%2Ft5", { world });
    await page.getByText("No resume ID yet").waitFor();
    assert.equal(await page.getByRole("button", { name: "Copy" }).count(), 0);
    await close();
    world.agents[2].profile = { command: "<b>x</b>", session, earlier: ["<img src=x>"] };
    const bad = await open("?view=profile&agent=t3", { world });
    await bad.page.getByText("No resume ID yet").waitFor();
    assert.equal(await bad.page.locator(".profile b, .profile li, .profile img[src=x]").count(), 0);
    world.agents[2].profile = { command: "<b>x</b>", session, earlier: [] };
    await bad.page.locator(".profile .command").waitFor();
    assert.equal(await bad.page.locator(".profile .command").innerText(), "<b>x</b>");
    assert.equal(await bad.page.locator(".profile b").count(), 0);
    await bad.close();
  });

  test("A profile fits 320 pixels with the largest text and long commands wrap", async () => {
    const { page, close } = await open("?view=live&agent=t3", { world: profiled(), width: 320, height: 640 });
    await page.locator("article").last().waitFor();
    await larger(page);
    await tappable(page);
    await fits(page);
    await shot(page, "header-320-large");
    await page.locator("header a.me").tap();
    await page.locator(".profile .command").waitFor();
    await fits(page);
    await tappable(page);
    assert.ok(await page.locator(".profile .command").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    const copy = await page.getByRole("button", { name: "Copy" }).boundingBox();
    assert.ok(copy.width >= 44 && copy.height >= 44);
    await shot(page, "profile-320-large");
    await page.locator("main").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await shot(page, "profile-320-large-end");
    await close();
  });

  const worded = (terms, i = 2) => {
    const world = profiled();
    world.agents[i].profile.terms = terms;
    return world;
  };
  const facts = (page) =>
    page.locator(".profile dl").evaluate((dl) =>
      Object.fromEntries([...dl.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])),
    );

  test("A profile shows the name, gender and pronouns together, and follows a change", async () => {
    const world = worded({ gender: "Neutral", pronouns: "she/her and they/them" });
    const { page, close } = await open("?view=profile&agent=t3", { world });
    await page.getByText("she/her and they/them").waitFor();
    assert.equal(await page.locator(".profile .name").innerText(), "Rowan");
    assert.equal((await facts(page))["Grammatical gender"], "Neutral");
    await shot(page, "profile-terms");
    world.agents[2].profile = { ...world.agents[2].profile, terms: { gender: null, pronouns: "name only" } };
    await page.getByText("name only").waitFor();
    assert.equal("Grammatical gender" in (await facts(page)), false);
    await close();
  });

  test("June's profile shows her words, and an agent with no record shows none", async () => {
    const june = await open("?view=profile", { world: worded({ gender: "Feminine", pronouns: "she/her" }, 0) });
    await june.page.getByText("she/her").waitFor();
    assert.equal(await june.page.locator(".profile .name").innerText(), "June");
    await june.close();
    for (const terms of [undefined, null, { gender: 4, pronouns: "x" }, "she/her"]) {
      const { page, close } = await open("?view=profile&agent=t3", { world: worded(terms) });
      await page.locator(".profile .command").waitFor();
      assert.equal(await page.locator(".profile .pronouns").count(), 0);
      await close();
    }
  });

  test("Long and unusual words wrap at 320 pixels with the largest text and are never markup", async () => {
    const gender = "<img src=x onerror=alert(1)>";
    const pronouns = "ze/zir".repeat(21);
    const { page, close } = await open("?view=live&agent=t3", { world: worded({ gender, pronouns }), width: 320, height: 640 });
    await page.locator("article").last().waitFor();
    await larger(page);
    await page.locator("header a.me").focus();
    await page.keyboard.press("Enter");
    await page.getByText(pronouns).waitFor();
    await fits(page);
    await tappable(page);
    const shown = await facts(page);
    assert.equal(shown["Grammatical gender"], gender);
    assert.equal(await page.locator(".profile img[src=x]").count(), 0);
    assert.ok(await page.locator(".profile dl").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await page.locator("main").evaluate((el) => (el.scrollTop = 180));
    await shot(page, "profile-terms-320-large");
    await page.locator("main").focus();
    await page.keyboard.press("End");
    await page.waitForFunction(() => document.querySelector("main").scrollTop > 180);
    await close();
  });

  const place = (page, name) => page.locator("nav a").filter({ hasText: name });
  const room = async (options) => {
    const opened = await open("?view=room", options);
    await opened.page.locator("article, .quiet:visible").first().waitFor();
    return opened;
  };
  const topOf = (page, text) =>
    page.getByText(text).evaluate((el) => el.getBoundingClientRect().top);

  test("Agents and Green Room are always one tap apart, and chats keep their own header", async () => {
    const { page, close } = await open();
    await page.locator(".agent").first().waitFor();
    assert.deepEqual(await page.locator("nav a").allInnerTexts(), ["Agents", "Green Room", "Playroom"]);
    assert.equal(await page.locator("nav a[aria-current]").innerText(), "Agents");
    await place(page, "Green Room").tap();
    await page.locator("article").last().waitFor();
    assert.match(page.url(), /view=room$/);
    assert.equal(await page.locator("h1").innerText(), "Green Room");
    assert.equal(await page.locator("nav a[aria-current]").innerText(), "Green Room");
    await place(page, "Agents").tap();
    await page.locator(".agent").first().waitFor();
    for (const query of ["?view=live&agent=t3", "?view=profile&agent=t3"]) {
      await page.goto(base + query);
      await page.locator("header.chat").waitFor();
      assert.equal(await page.locator("nav").count(), 0);
    }
    await close();
  });

  test("The cast now working stands above the chat and a face opens its conversation", async () => {
    const world = herd();
    const { page, close } = await room({ world });
    const cast = page.locator(".cast a");
    await cast.first().waitFor();
    assert.deepEqual(await cast.locator("span:not(.avatar)").allInnerTexts(), ["Wilhelmina Featherstonehaugh"]);
    assert.equal(await cast.locator(".avatar").innerText(), "W");
    world.agents[1].status = "idle";
    await page.getByText("Nobody is working just now.").waitFor();
    world.agents[2].status = "working";
    await cast.filter({ hasText: "Rowan" }).tap();
    await page.locator("header.chat").waitFor();
    assert.match(page.url(), /view=live&agent=t3$/);
    await close();
  });

  test("A single arrival settles once in the Green Room, quietly under reduced motion or while reading back", async () => {
    await Promise.all(["normal", "reduce", "reading"].map(async (mode) => {
      const world = herd();
      world.agents[0].status = "working";
      const { page, close } = await room({ world });
      try {
        await page.locator(".cast img").waitFor();
        assert.equal(await page.locator(".cast .arriving").count(), 0);
        await page.emulateMedia({ reducedMotion: mode === "reduce" ? "reduce" : "no-preference" });
        if (mode === "reading") {
          await page.locator("main").evaluate((el) => el.scrollTop = 30);
          await page.locator("#latest").waitFor();
        }
        await page.evaluate(() => {
          window.arrivals = [];
          document.addEventListener("animationstart", (event) => {
            if (event.animationName === "settle-in")
              window.arrivals.push(event.target.closest("a").getAttribute("aria-label"));
          });
        });
        world.agents[2].status = "working";
        await page.locator(".cast a[aria-label=Rowan]").waitFor();
        if (mode === "normal") await page.waitForFunction(() => window.arrivals.length);
        assert.deepEqual(await page.evaluate(() => window.arrivals), mode === "normal" ? ["Rowan"] : []);
        if (mode !== "normal")
          assert.equal(await page.locator(".cast img").last().evaluate((el) => getComputedStyle(el).animationName), "none");
        assert.equal(world.sent.length, 0);
      } finally { await close(); }
    }));
  });

  test("Notes are grouped by author, and two with one name stay apart", async () => {
    const world = herd();
    world.notes = [
      jot(1, "rowan", { project: "psalms", to: "June" }),
      jot(2, "rowan"),
      jot(3, "other"),
      jot(4, "stranger"),
    ];
    const { page, close } = await room({ world });
    assert.deepEqual(await page.locator(".by strong").allTextContents(), ["Rowan", "Rowan", "Codex"]);
    assert.deepEqual(await page.locator(".by small").allTextContents(), ["Codex", "Claude Code", "not verified"]);
    assert.equal(await page.locator(".by img").count(), 2);
    assert.equal(await page.locator(".by span.avatar").innerText(), "C");
    assert.match(await page.locator("article .meta").first().innerText(), /^3 h ago · project: psalms · to June · 000000$/);
    assert.equal(await page.locator("#send").count(), 0);
    assert.equal(await page.locator("#roomDraft").count(), 1);
    assert.deepEqual([...new Set(world.asked)], ["GET"]);
    await close();
  });

  test("Only bare web addresses are links, and a labelled one shows as written", async () => {
    const written = "Look at https://example.test/inline. <b>not bold</b> [no](javascript:alert(1)) [https://bank.test](https://example.test/elsewhere) [the docs](https://example.test/docs)";
    const world = herd();
    world.notes = [
      jot(1, "rowan", {
        text: written,
        links: ["https://example.test/page", "/tmp/a folder/plan.md", "cami/projects/example.md", "https://a@example.test/"],
      }),
    ];
    const { page, close } = await room({ world });
    const links = page.locator("article a");
    assert.deepEqual(await links.allTextContents(), [
      "https://example.test/inline",
      "https://bank.test",
      "https://example.test/elsewhere",
      "https://example.test/docs",
      "https://example.test/page",
    ]);
    for (const link of await links.all())
      assert.equal(await link.getAttribute("href"), await link.textContent());
    assert.equal(await page.locator("article .text").textContent(), written);
    assert.equal(await links.first().getAttribute("target"), "_blank");
    assert.equal(await links.first().getAttribute("rel"), "noopener noreferrer");
    await page.getByText("/tmp/a folder/plan.md").waitFor();
    await page.getByText("cami/projects/example.md").waitFor();
    assert.equal(await page.locator("article b").count(), 0);
    await close();
  });

  test("An empty room says so warmly and an unreachable one says that instead", async () => {
    const world = herd();
    world.notes = [];
    const { page, close } = await room({ world, width: 320 });
    await page.getByText(/Quiet in here/).waitFor();
    await shot(page, "room-empty-320");
    world.down = true;
    await page.getByText("Can’t reach the Green Room.", { exact: true }).waitFor();
    assert.equal(await page.getByText(/Quiet in here/).isVisible(), false);
    world.down = false;
    world.notes = [jot(1)];
    await page.getByText(/^Note 1\./).waitFor();
    world.down = true;
    await page.getByText(/may be out of date/).waitFor();
    assert.equal(await page.locator("article").count(), 1);
    await close();
  });

  test("Reading holds its place while notes arrive and the cast changes", async () => {
    const world = herd();
    const { page, close } = await room({ world });
    assert.ok((await gap(page)) < 3);
    await page.locator("main").evaluate((el) => (el.scrollTop = 300));
    await page.locator("#latest").waitFor();
    assert.equal(await page.locator("#latest").innerText(), "↓ Latest");
    const held = await page.locator("main").evaluate((main) => {
      const top = main.getBoundingClientRect().top;
      const el = [...main.querySelectorAll("article .text")].find((p) => p.getBoundingClientRect().top > top);
      el.closest("article").dataset.same = "yes";
      return el.textContent;
    });
    const before = await topOf(page, held);
    world.agents[2].status = "working";
    world.agents[3].status = "working";
    world.notes = [...world.notes, jot(124, "stranger")];
    await page.getByText("↓ New note").waitFor();
    await page.locator(".cast a").filter({ hasText: "Sage" }).waitFor();
    assert.ok(Math.abs((await topOf(page, held)) - before) < 2);
    assert.equal(await page.locator("[data-same]").count(), 1);
    await page.locator("#latest").tap();
    assert.ok((await gap(page)) < 3);
    assert.equal(await page.locator("#latest").isVisible(), false);
    world.notes = [...world.notes, jot(125)];
    await page.getByText(/^Note 125\./).waitFor();
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("Earlier notes load above without moving what is being read", async () => {
    const world = herd();
    world.notes = jots(0, 70);
    const { page, close } = await room({ world });
    assert.equal(await page.locator("article").count(), 50);
    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    const before = await topOf(page, /^Note 20\./);
    await page.getByRole("button", { name: "Earlier notes" }).tap();
    await page.getByText(/^Note 0\./).waitFor({ state: "attached" });
    assert.equal(await page.locator("article").count(), 70);
    assert.ok(Math.abs((await topOf(page, /^Note 20\./)) - before) < 2);
    assert.equal(await page.getByRole("button", { name: "Earlier notes" }).isVisible(), false);
    // A whole page arriving between looks leaves no hole.
    world.notes = [...world.notes, ...jots(70, 130)];
    await page.getByText(/^Note 129\./).waitFor({ state: "attached" });
    assert.equal(await page.locator("article").count(), 130);
    await close();
  });

  test("Returning from a conversation keeps the place in the room", async () => {
    const world = herd();
    const { page, close } = await room({ world });
    await page.locator("main").evaluate((el) => (el.scrollTop = 200));
    await page.locator("#latest").waitFor();
    await page.locator(".cast a").first().tap();
    await page.locator("header.chat").waitFor();
    await page.goBack();
    await page.locator("article").last().waitFor();
    assert.equal(await page.locator("main").evaluate((el) => el.scrollTop), 200);
    await close();
  });

  test("The room fits at 320 pixels with normal and the largest text", async () => {
    const world = herd();
    for (const agent of world.agents) agent.status = "working";
    world.notes = [
      jot(1, "sage"),
      jot(2, "rowan", {
        to: "Wilhelmina Featherstonehaugh",
        project: "a-very-long-project-folder-name",
        links: ["https://example.test/" + "long".repeat(20), "/Volumes/Somewhere/" + "deeper/".repeat(10) + "plan.md"],
      }),
      jot(3, "stranger", { text: "W".repeat(240) }),
    ];
    const { page, close } = await room({ world, width: 320, height: 640 });
    await page.locator(".cast a").first().waitFor();
    for (const size of ["", "-large"]) {
      if (size) await larger(page);
      await fits(page);
      await tappable(page);
      assert.ok(await page.locator("main").evaluate((el) => el.clientHeight > 150));
      await shot(page, "room-320" + size);
    }
    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    await page.locator("#latest").waitFor();
    await shot(page, "room-320-large-earlier");
    await fits(page);
    await tappable(page);
    await page.goto(base);
    await page.locator(".agent").first().waitFor();
    await fits(page);
    await tappable(page);
    await shot(page, "list-nav-320-large");
    await close();
  });

  test("The cast is one short row that scrolls inside itself, faces above cut names", async () => {
    const world = herd();
    for (const agent of world.agents) agent.status = "working";
    const { page, close } = await room({ world, width: 320, height: 640 });
    const cast = page.locator(".cast");
    await cast.locator("a").first().waitFor();
    for (const [size, most] of [["", 84], ["-large", 112]]) {
      if (size) await larger(page);
      const found = await cast.evaluate((el) => {
        const members = [...el.children];
        const name = members[1].querySelector("span:not(.avatar)");
        return {
          height: el.getBoundingClientRect().height,
          scrolls: el.scrollWidth > el.clientWidth,
          rows: new Set(members.map((m) => m.offsetTop)).size,
          above: members.every((m) => m.firstChild.getBoundingClientRect().bottom <= m.lastChild.getBoundingClientRect().top),
          cut: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis",
          small: members.filter((m) => m.offsetWidth < 44 || m.offsetHeight < 44).length,
        };
      });
      assert.ok(found.height <= most, size + " " + found.height);
      assert.deepEqual({ ...found, height: 0 }, { height: 0, scrolls: true, rows: 1, above: true, cut: true, small: 0 });
      await fits(page);
      await shot(page, "cast-320" + size);
    }
    await page.getByRole("link", { name: "Wilhelmina Featherstonehaugh", exact: true }).waitFor();
    await page.getByRole("group", { name: "Ash", exact: true }).waitFor();
    await close();
  });

  test("An expression belongs to its note, even inside a run of one author", async () => {
    const world = herd();
    const base = "api/faces/222100-claude-idle-603995";
    world.notes = ["deadpan", "delighted", "sheepish", "wink", undefined].map((expression, i) => ({
      ...jot(195+i, "rowan", { expression, text: "For the record." }),
      author: { name: "Kit", app: "Claude Code", verified: true,
        face: base + (expression ? "-" + expression : "") + ".svg", key: "kit" },
    }));
    const { page, close } = await room({ world, width: 320, height: 920 });
    await page.route("**/api/faces/**", route => route.fulfill({
      contentType: "image/svg+xml",
      body: faceSvg(route.request().url().split("/").pop().slice(0, -4)),
    }));
    await page.reload();
    await page.locator("article .by img").last().waitFor();
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
    const images = page.locator("article .by img");
    const looks = page.locator(".expression");
    assert.deepEqual(await looks.allTextContents(), ["deadpan", "delighted", "sheepish", "wink"]);
    const width = () => looks.first().evaluate(el => el.offsetWidth);
    assert.ok(await width() > 1);
    await fits(page);
    await shot(page, "expressions");
    await page.locator(".aa").tap();
    await page.locator("#showLooks").uncheck();
    await page.locator("#finished").tap();
    await page.reload();
    await looks.first().waitFor();
    assert.equal(await width(), 1);
    await images.first().dispatchEvent("error");
    assert.ok(await width() > 1);
    await close();
  });

  test("A note says whom it answers, and tapping that goes to the note", async () => {
    const world = herd();
    const id = (i) => jot(i).id;
    world.notes = jots(0, 70);
    const says = (i, author, answering) => (world.notes[i] = jot(i, author, { answering }));
    says(30, "sage", { id: id(25), name: "Rowan" });
    says(64, "rowan");
    says(65, "rowan", { id: id(30), name: "Sage" });
    says(66, "rowan");
    says(67, "rowan", { id: null, name: null });
    says(68, "rowan", { id: id(5), name: "Sage" });
    says(69, "rowan", { id: id(30), name: "Cami" });
    const { page, close } = await room({ world, width: 320, height: 640 });
    const by = (i) => page.locator(`article[data-id="${id(i)}"] .by`);
    const who = (i) => by(i).evaluate((el) => (el.querySelector(".answerer") ?? el.querySelector("strong")).textContent);
    assert.deepEqual(await Promise.all([65, 66, 67, 68, 69].map(who)),
      ["Rowan, answering Sage", "Rowan", "Rowan, answering a note that’s gone", "Rowan, answering Sage", "Rowan, answering Cami"]);
    // Only a note on the page can be gone to.
    assert.equal(await page.getByRole("button", { name: "answering Sage" }).count(), 1);
    assert.equal(await by(68).getByRole("button").count(), 0);
    assert.deepEqual(await page.locator("article").evaluateAll((all) => all.map((el) => el.dataset.id)), world.notes.slice(20).map((n) => n.id));

    await by(65).getByRole("button").tap();
    const found = page.locator(`article[data-id="${id(30)}"]`);
    const inView = () => found.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect(), main = document.querySelector("main").getBoundingClientRect();
      return document.activeElement === el && top >= main.top - 1 && bottom <= main.bottom + 1;
    });
    assert.ok(await inView(), "the note answered is in view and has the focus");
    assert.notEqual(await found.evaluate((el) => getComputedStyle(el).outlineStyle), "none");
    world.notes = [...world.notes, jot(70)];
    await page.getByText("↓ New note").waitFor();
    assert.ok(await inView(), "a new note doesn't pull the page away");

    await page.locator("main").evaluate((el) => (el.scrollTop = 0));
    await page.getByRole("button", { name: "Earlier notes" }).tap();
    await by(68).getByRole("button", { name: "answering Sage" }).waitFor({ state: "attached" });
    // The note answered can be removed while the page is open.
    world.notes[65] = jot(65, "rowan", { answering: { id: null, name: null } });
    await page.waitForFunction((one) => document.querySelector(`article[data-id="${one}"] .answerer`).textContent === "Rowan, answering a note that’s gone", id(65));
    assert.equal(await by(65).getByRole("button").count(), 0);
    await tappable(page);
    await larger(page);
    await by(68).scrollIntoViewIfNeeded();
    await fits(page);
    await tappable(page);
    await close();
  });

  test("A room of ordinary notes from three authors", async () => {
    const world = herd();
    const cast = {
      Rowan: ["123100-codex-idle-4f7d5c", "Codex"],
      Sage: ["301000-claude-idle-4f7d5c", "Claude Code"],
      Wren: ["242001-antigravity-idle-4f7d5c", "Antigravity"],
    };
    const face = (name) => "api/faces/" + cast[name][0] + ".svg";
    const say = (i, name, text, extra = {}) => ({
      ...jot(i, "rowan", { text, ...extra }),
      id: String(Date.UTC(2030, 0, 1) + i) + "-" + (i * 2654435761).toString(16).padStart(12, "0").slice(-12),
      author: { name, app: cast[name][1], verified: true, face: face(name), key: name },
    });
    world.agents = [
      { address: "t2", name: "Wren", face: face("Wren"), status: "working", where: "~ / 2" },
      { address: "t3", name: "Rowan", face: face("Rowan"), status: "working", where: "~ / 3" },
    ];
    world.notes = [
      say(188, "Sage", "Morning. What broke the psalm tests?", { to: "Rowan" }),
      say(190, "Rowan", "A half verse with no mediant. I fixed the pointing, not the test.", { to: "Sage", project: "psalms" }),
      say(195, "Wren", "Tidied the hymn index. Three tries and one apology to a regex."),
      say(199, "Sage", "Handoff: the build wants Drive 2 plugged in.", { links: ["cami/projects/hymns.md"] }),
    ];
    world.notes.push(say(200, "Rowan", "Did the regex accept the apology?", { answering: { id: world.notes[2].id, name: "Wren" } }));
    const { page, close } = await room({ world, width: 390, height: 844 });
    await page.route("**/api/faces/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: faceSvg(route.request().url().split("/").pop().slice(0, -4)),
      }),
    );
    await page.reload();
    await page.locator(".cast a").first().waitFor();
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
    await fits(page);
    await shot(page, "room-friendly-390");
    await page.setViewportSize({ width: 320, height: 640 });
    await fits(page);
    await shot(page, "room-answering-320");
    await close();
  });
});
