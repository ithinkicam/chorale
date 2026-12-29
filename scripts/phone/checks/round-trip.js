// npm run build:phone && node --test scripts/phone/checks/round-trip.js
// Leaving a conversation and coming back, on a narrow phone at the largest text.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
const home = "https://chorale.test/chorale/";
const chat = "?view=live&agent=t2";
const ordinary = Array.from({ length: 30 }, (_, i) => ({
  id: "r" + i,
  by: "Wren",
  text: `Reply ${i}. ` + "The altos want biscuits and the kettle is on. ".repeat(3),
}));
const draft = "A half-written thought about the biscuits\nand a second line";
const wren = { name: "Wren", address: "t2", status: "idle", canSend: true, transcript: true };

async function open(turns = ordinary) {
  const context = await browser.newContext({ viewport: { width: 320, height: 693 }, isMobile: true, hasTouch: true });
  await context.addInitScript(() => localStorage.getItem("choraleSize") || localStorage.setItem("choraleSize", "30"));
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const world = { turns };
  const html = await readFile("artifacts/phone/index.html");
  await page.route("https://chorale.test/**", (route) => {
    const { pathname } = new URL(route.request().url());
    // Stands in for any page of its own, such as the shelf.
    const body = pathname === "/chorale/" ? html : `<!doctype html><a href="${home + chat}">Back to chat</a>`;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body });
  });
  await page.route("**/api/room**", (route) => route.fulfill({ json: { notes: [], more: false } }));
  await page.route("**/api/agents**", (route) =>
    world.fails ? route.fulfill({ status: world.fails }) : route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith("/agents")
        ? { agents: [wren] }
        : { ...wren, key: "key", draftKey: world.session ?? "one", left: world.left, turns: world.turns },
    }),
  );
  await page.goto(home + chat);
  await page.locator("article").last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return {
    page,
    world,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

// The first words on screen, and how far they are from the top.
const place = (page) =>
  page.evaluate(() => {
    const top = document.querySelector("main").getBoundingClientRect().top;
    const p = [...document.querySelectorAll("article p:not(.meta)")].find((el) => el.getBoundingClientRect().bottom > top);
    return { text: p.textContent.slice(0, 9), y: p.getBoundingClientRect().top - top };
  });
const gap = (page) => page.locator("main").evaluate((m) => m.scrollHeight - m.scrollTop - m.clientHeight);

const sideways = (page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll("main, header, footer")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName),
  );
// Into one project's page. A phone page without a shelf has nothing to try.
async function toProject(page) {
  await page.locator(".back").tap();
  await page.locator("a.agent").first().waitFor();
  const projects = page.locator(".toProjects");
  if (!(await projects.count())) return false;
  await projects.tap();
  assert.deepEqual(await sideways(page), [], "the shelf fits");
  await page.locator('main a[href*="project="]:visible').first().tap();
  await page.waitForURL(/project=/);
  assert.deepEqual(await sideways(page), [], "the project fits");
  return true;
}
// Older replies leave the window as this one arrives, while she is elsewhere.
const newReply = (world) => (world.turns = [...world.turns.slice(1), { id: "new" + world.turns.length, by: "Wren", text: "One more, sent while away." }]);

async function readBack(page) {
  await page.locator("textarea").fill(draft);
  await page.locator("main").evaluate((m) => (m.scrollTop = m.scrollHeight / 2));
  await page.locator("#latest").waitFor();
  await page.waitForTimeout(150);
  return place(page);
}
async function back(page, was) {
  await page.locator("article").last().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator("textarea").inputValue(), draft, "the draft");
  const now = await place(page);
  assert.ok(now.text === was.text && Math.abs(now.y - was.y) <= 2, `the place: was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`);
  assert.equal(await page.locator("#latest").isVisible(), true, "still reading, not following");
}

const trips = {
  "the list and the singer's row": async (page) => {
    await page.locator(".back").tap();
    await page.locator("a.agent").first().tap();
  },
  "the list and browser Back": async (page) => {
    await page.locator(".back").tap();
    await page.locator("a.agent").first().waitFor();
    await page.goBack();
  },
  "the Projects shelf and browser Back": async (page, world) => {
    if (!(await toProject(page))) return false;
    newReply(world);
    for (let i = 0; i < 3; i++) await page.goBack();
  },
  "the Projects shelf and its own way out": async (page, world) => {
    if (!(await toProject(page))) return false;
    newReply(world);
    await page.locator("a.back").tap();
    await page.locator("h1").getByText("Projects").waitFor();
    await page.locator("a.back").tap();
    await page.locator("a.agent").first().tap();
  },
  "a page of its own and browser Back": async (page) => {
    await page.goto(home + "return/");
    await page.goBack();
  },
  "a page of its own and its link back": async (page) => {
    await page.goto(home + "return/");
    await page.getByText("Back to chat").tap();
  },
};

describe("Coming back to a conversation at 320px and the largest text", { concurrency: true, timeout: 90000 }, () => {
  after(() => browser.close());

  for (const [name, trip] of Object.entries(trips)) {
    test(`By way of ${name}, the draft and the place read are kept`, async (t) => {
      const { page, world, close } = await open();
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "30px");
      const was = await readBack(page);
      if ((await trip(page, world)) === false) {
        await close();
        return t.skip("no shelf on this page");
      }
      await back(page, was);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing sticks out sideways");
      await mkdir("artifacts", { recursive: true });
      await page.screenshot({ path: `artifacts/round-trip-${Object.keys(trips).indexOf(name)}.png` });
      await close();
    });
  }

  test("A scroll that arrives after she has left doesn't cost her the place", async () => {
    const { page, close } = await open();
    const was = await readBack(page);
    const left = await page.locator("main").elementHandle();
    await page.locator(".back").tap();
    await page.locator("a.agent").first().waitFor();
    // As a flick still moving does, once its page is gone and measures as empty.
    await left.evaluate((main) => main.dispatchEvent(new Event("scroll")));
    await page.locator("a.agent").first().tap();
    await back(page, was);
    await close();
  });

  // One long reply, with every kind of part that wraps in its own way.
  const long = Array.from({ length: 40 }, (_, i) =>
    i % 4 === 3
      ? "```\n" + Array.from({ length: 6 }, (_, n) => `short ${i} ${n}`).join("\n") + "\n```"
      : `Part ${i} begins. ` + `Verse ${i} has **altos** and a kettle in it. `.repeat(5),
  ).join("\n\n");
  const oneLong = [...ordinary.slice(0, 4), { id: "long", by: "Wren", text: long }, ...ordinary.slice(4, 8)];
  // The first words on screen inside whatever is there, and the line they are on.
  const words = (page) =>
    page.evaluate(() => {
      const top = document.querySelector("main").getBoundingClientRect().top;
      const walk = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let count = 0;
      while (walk.nextNode()) {
        const node = walk.currentNode;
        for (let i = 0; i < node.length; i++) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const box = range.getBoundingClientRect();
          if (box.height && box.bottom > top) return { at: count + i, y: box.top - top, text: node.data.slice(i, i + 20) };
        }
        count += node.length;
      }
    });
  const setSize = async (page, button, times) => {
    await page.locator(".aa").tap();
    for (let i = 0; i < times; i++) await page.locator(button).tap();
    await page.locator("#finished").tap();
  };
  const near = (now, was, slack) => assert.ok(Math.abs(now.at - was.at) <= slack, `was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`);
  const inLong = async (page, part = 0.5) => {
    await page.locator("textarea").fill(draft);
    await page.locator("main").evaluate((m, part) => (m.scrollTop = m.scrollHeight * part), part);
    await page.locator("#latest").waitFor();
    await page.waitForTimeout(150);
    return words(page);
  };
  const returned = async (page) => {
    await page.locator("article").last().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator("textarea").inputValue(), draft, "the draft");
    assert.equal(await page.locator("#latest").isVisible(), true, "still reading");
    return words(page);
  };

  test("A reload deep in a long reply comes back to the same line, with the draft", async () => {
    for (const part of [0.2, 0.5, 0.8]) {
      const { page, close } = await open(oneLong);
      const was = await inLong(page, part);
      await page.reload();
      const now = await returned(page);
      assert.ok(now.at === was.at && Math.abs(now.y - was.y) <= 2, `was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`);
      await close();
    }
  });

  test("Text made smaller away from the conversation still comes back to the same words, and so does putting it back", async () => {
    const { page, close } = await open(oneLong);
    const was = await inLong(page);
    for (const [button, line] of [["#less", 40], ["#more", 1]]) {
      await page.locator(".back").tap();
      await page.locator("a.agent").first().waitFor();
      await setSize(page, button, 4);
      await page.locator("a.agent").first().tap();
      near(await returned(page), was, line);
    }
    await close();
  });

  test("Text made smaller and larger again in the middle of a long reply keeps the words", async () => {
    for (const part of [0.35, 0.65]) {
      const { page, close } = await open(oneLong);
      await inLong(page, part);
      // Among words that wrap, a few lines into a paragraph.
      await page.evaluate(() => {
        const main = document.querySelector("main"), top = main.getBoundingClientRect().top;
        const para = [...main.querySelectorAll(".para")].find((el) => el.getBoundingClientRect().top > top);
        main.scrollTop += para.getBoundingClientRect().top - top + 160;
      });
      await page.waitForTimeout(150);
      const was = await words(page);
      for (let i = 0; i < 3; i++) {
        await setSize(page, "#less", 4);
        near(await words(page), was, 40);
        await setSize(page, "#more", 4);
        near(await words(page), was, 1);
      }
      await close();
    }
  });

  test("A size changed on a page of its own is met by the same words", async () => {
    const { page, close } = await open(oneLong);
    const was = await inLong(page);
    await page.goto(home + "return/");
    await page.evaluate(() => localStorage.setItem("choraleSize", "17"));
    await page.getByText("Back to chat").tap();
    near(await returned(page), was, 40);
    await close();
  });

  test("Replies that came during a reload are offered, and never move the place", async () => {
    const { page, world, close } = await open();
    const was = await readBack(page);
    newReply(world);
    await page.reload();
    await back(page, was);
    assert.equal(await page.locator("#latest").innerText(), "↓ New reply");
    await page.locator("#latest").tap();
    assert.ok((await gap(page)) < 3);
    // Caught up, so there is no place to go back to, not even an earlier one.
    await readBack(page);
    await trips["the list and the singer's row"](page);
    await page.locator("#latest").tap();
    assert.ok((await gap(page)) < 3);
    await page.reload();
    await page.locator("article").last().waitFor();
    await page.waitForTimeout(300);
    assert.ok((await gap(page)) < 3);
    assert.equal(await page.locator("#latest").isVisible(), false);
    await close();
  });

  test("After a reload, a place that has left the page, or another conversation, opens at the end", async () => {
    const { page, world, close } = await open();
    await readBack(page);
    world.turns = Array.from({ length: 30 }, (_, i) => ({ ...ordinary[i], id: "other" + i }));
    for (let i = 0; i < 2; i++) {
      await page.reload();
      await page.locator("article").last().waitFor();
      await page.waitForTimeout(300);
      assert.ok((await gap(page)) < 3);
      assert.equal(await page.locator("#latest").isVisible(), false);
    }
    await close();
  });

  test("What is kept for a reload is a name and numbers, never words, and only in that tab", async () => {
    const { page, close } = await open(oneLong);
    await inLong(page);
    await page.locator(".back").tap();
    await page.locator("a.agent").first().waitFor();
    const [tab, lasting] = await page.evaluate(() => [Object.entries(sessionStorage), Object.entries(localStorage)]);
    assert.deepEqual(tab.map(([name]) => name), ["choralePlace:t2"]);
    const { at, lines, ...rest } = JSON.parse(tab[0][1]);
    assert.ok(Number.isInteger(at) && Number.isFinite(lines));
    assert.deepEqual(rest, { id: "long", inside: true, last: "r7" });
    assert.equal(lasting.some(([name]) => /place/i.test(name)), false);
    await close();
  });

  test("A place spoiled in storage opens at the end without a fault", async () => {
    const { page, close } = await open();
    for (const bad of ["{", "null", "7", '{"id":"r9"}', '{"id":"r9","at":1e9,"lines":0}', '{"id":"r9","at":-4,"lines":0}', '{"id":"r9","at":0,"lines":"x"}']) {
      // A page's own farewell would write over it.
      await page.goto(home + "return/");
      await page.evaluate((bad) => sessionStorage.setItem("choralePlace:t2", bad), bad);
      await page.goto(home + chat);
      await page.locator("article").last().waitFor();
      await page.waitForTimeout(150);
      if (!bad.includes("1e9")) assert.ok((await gap(page)) < 3, bad);
    }
    await close();
  });

  test("Reading inside an opened note comes back to it, still open", async () => {
    for (const reload of [false, true]) {
      const { page, close } = await open([...ordinary.slice(0, 6), { id: "note", note: true, by: "Rowan", text: long }, ...ordinary.slice(6, 12)]);
      await page.locator("summary", { hasText: "Rowan" }).tap();
      await page.locator("details[open]").waitFor();
      const was = await inLong(page);
      if (reload) await page.reload();
      else await trips["the list and the singer's row"](page);
      const now = await returned(page);
      assert.ok(Math.abs(now.at - was.at) <= 1 && Math.abs(now.y - was.y) <= 2, `was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`);
      await close();
    }
  });

  test("A diagram drawn higher up in the reply being read doesn't move the words", async () => {
    const { page, close } = await open([...ordinary.slice(0, 3), { id: "long", by: "Wren", text: "```mermaid\nflowchart TD\n A --> B\n```\n\n" + long }]);
    let arrive;
    await page.route("**/api/diagram?**", async (route) => {
      await new Promise((resolve) => (arrive = resolve));
      await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="600"/>' });
    });
    const was = await inLong(page);
    await page.reload();
    const before = await returned(page);
    arrive();
    await page.locator("img.diagram").waitFor({ state: "attached" });
    const now = await returned(page);
    for (const one of [before, now]) assert.ok(one.text === was.text && Math.abs(one.y - was.y) <= 2, `was ${JSON.stringify(was)}, now ${JSON.stringify(one)}`);
    await close();
  });

  test("With a diagram at the top of the screen, the words under it stay put when it is drawn after a reload", async () => {
    const source = "flowchart TD\n" + Array.from({ length: 12 }, (_, i) => ` A${i} --> B${i}`).join("\n");
    const { page, close } = await open([...ordinary.slice(0, 3), { id: "long", by: "Wren", text: "```mermaid\n" + source + "\n```\n\nJust under it. " + long }]);
    let arrive;
    await page.route("**/api/diagram?**", async (route) => {
      await new Promise((resolve) => (arrive = resolve));
      await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"/>' });
    });
    await inLong(page);
    await page.locator("[data-source]").evaluate((el) => (document.querySelector("main").scrollTop += el.getBoundingClientRect().bottom - document.querySelector("main").getBoundingClientRect().top - 120));
    await page.waitForTimeout(150);
    const under = () => page.evaluate(() => [...document.querySelectorAll(".para")].find((el) => el.textContent.startsWith("Just under")).getBoundingClientRect().top);
    const was = await under();
    await page.reload();
    await returned(page);
    assert.ok(Math.abs((await under()) - was) <= 2, "after the reload");
    arrive();
    await page.locator("img.diagram").waitFor({ state: "attached" });
    await returned(page);
    assert.ok(Math.abs((await under()) - was) <= 2, "once it is drawn");
    await close();
  });

  test("Lyra's conversation comes back to the same words after a reload, and after a visit to June's", async () => {
    const { page, close } = await open();
    const messages = oneLong.flatMap(({ id, text }) => [{ role: "user", id, text: "And then?" }, { role: "assistant", id, text }]);
    await page.route("**/api/lyra", (route) => route.fulfill({ json: { messages, busy: false } }));
    await page.route("**/api/june", (route) => route.fulfill({ json: { ...wren, name: "June", key: "june", draftKey: "june", turns: ordinary.map((turn) => ({ ...turn, by: "June" })) } }));
    await page.goto(home + "?view=agents#lyra");
    await page.locator("h1", { hasText: "Lyra" }).waitFor();
    await page.locator("article").last().waitFor();
    const was = await inLong(page);
    const same = async () => {
      const now = await returned(page);
      assert.ok(now.at === was.at && Math.abs(now.y - was.y) <= 2, `was ${JSON.stringify(was)}, now ${JSON.stringify(now)}`);
    };
    await page.reload();
    await same();
    await page.goto(home + "?view=live");
    await page.getByText("Reply 29").waitFor();
    await page.waitForTimeout(150);
    assert.ok((await gap(page)) < 3, "June's opens at its own end");
    await page.goto(home + "?view=agents#lyra");
    await same();
    await close();
  });

  test("In the Green Room, text made smaller elsewhere comes back to the same note", async () => {
    const { page, close } = await open();
    const notes = ordinary.map(({ text }, i) => ({
      id: String(Date.UTC(2030, 0, 1) + i) + "-" + i.toString(16).padStart(12, "0"),
      at: Date.now(), text, to: null, project: null, links: [],
      author: { name: "Wren", app: "Codex", verified: true, face: null, key: "a" },
    }));
    await page.route("**/api/room**", (route) => route.fulfill({ json: { notes, more: false } }));
    await page.locator(".back").tap();
    await page.locator('footer a[href*="view=room"]').tap();
    await page.locator("article").last().waitFor();
    await page.locator("main").evaluate((m) => (m.scrollTop = m.scrollHeight / 2));
    await page.locator("#latest").waitFor();
    await page.waitForTimeout(150);
    const was = await place(page);
    await page.locator('footer a[href*="view=agents"]').tap();
    await page.locator("a.agent").first().waitFor();
    await setSize(page, "#less", 4);
    await page.locator('footer a[href*="view=room"]').tap();
    await page.locator("article").last().waitFor();
    await page.waitForTimeout(300);
    assert.equal((await place(page)).text, was.text);
    await close();
  });

  test("Someone caught up is still at the end after a page of its own", async () => {
    const { page, close } = await open();
    await page.locator("textarea").fill(draft);
    await trips["a page of its own and its link back"](page);
    await page.locator("article").last().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator("textarea").inputValue(), draft);
    assert.ok((await gap(page)) < 3);
    await close();
  });

  test("A singer's note opens on demand, leaving the draft and scroll position alone", async () => {
    const {page,world,close} = await open();
    const mark = page.getByRole("button",{name:"Where we left off"});
    assert.equal(await mark.count(),0);
    await page.locator("textarea").fill(draft);
    await page.locator("textarea").blur();
    await page.locator("main").evaluate(el => { el.scrollTop = 200; });
    world.left = {line:"Leave <b>both</b> versions.",next:"Check the proof.",at:Date.now(),progress:"more"};
    await mark.waitFor();
    const before = await gap(page);
    await mark.tap();
    const note = page.locator("#handoff");
    await note.getByText(world.left.line,{exact:true}).waitFor();
    assert.match(await note.innerText(),/More work followed/);
    assert.equal(await note.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.screenshot({path:"artifacts/handoff.png"});
    await note.getByRole("button",{name:"Read on"}).tap();
    assert.equal(await gap(page),before);
    assert.equal(await page.locator("textarea").inputValue(),draft);
    world.left = null;
    await mark.waitFor({state:"hidden"});
    await close();
  });

  test("An open note survives a missed refresh, and closes when another conversation takes the terminal", async () => {
    const {page,world,close} = await open(), note = page.locator("#handoff[open]");
    world.left = {line:"The first conversation's words.",next:"",at:1700000000000,progress:"more"};
    await page.getByRole("button",{name:"Where we left off"}).tap();
    await note.waitFor();
    world.fails = 503;
    await page.getByText("Not connected").waitFor();
    assert.equal(await note.count(),1);
    world.fails = 0;
    await page.getByText("Not connected").waitFor({state:"hidden"});
    assert.equal(await note.count(),1);
    world.left = {...world.left,line:"Another conversation's words."};
    world.session = "two";
    await note.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"Where we left off"}).tap();
    await note.getByText(world.left.line).waitFor();
    world.fails = 403;
    await note.waitFor({state:"hidden"});
    await close();
  });

  test("A note's button leaves the singer's name whole at the narrowest width and largest text", async () => {
    const {page,world,close} = await open();
    const name = page.locator(".title h1");
    await page.locator("#toStand").waitFor();
    world.left = {line:"A line.",next:"",at:1700000000000,progress:"more"};
    await page.getByRole("button",{name:"Where we left off"}).waitFor();
    const lines = await name.evaluate(el => { el.textContent = "Timber"; return Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)); });
    assert.equal(lines,1);
    await close();
  });
});
