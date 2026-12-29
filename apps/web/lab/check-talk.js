// Sending from the built page, through the whole real phone server and its queue, to a pretend Herdr that types into a
// temporary file. Its home folder, singer, words, grant and certificate are all made up, and it can find nothing real.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";

const temp = mkdtempSync(join(tmpdir(), "react-talk-"));
const session = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const worldFile = join(temp, "world.json"), sentFile = join(temp, "sent.jsonl");
const projects = join(temp, ".claude", "projects", "-made-up");
const words = (id) => join(projects, id + ".jsonl");
let proxy, browser, origin, host, allow, lose, asked;
const servers = [];
let world;
const set = (extra) => writeFileSync(worldFile, JSON.stringify((world = { ...world, ...extra })));
const sent = () => (existsSync(sentFile) ? readFileSync(sentFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const line = (type, text) => JSON.stringify({ type, uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), sessionId: session, message: { role: type, content: type === "user" ? text : [{ type: "text", text }], ...(type === "assistant" && { stop_reason: "end_turn" }) } }) + "\n";
const conversation = (id) => writeFileSync(join(temp, ".claude", "sessions", process.pid + ".json"), JSON.stringify({ pid: process.pid, sessionId: id, cwd: "/made-up",
  procStart: execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], { env: { TZ: "UTC" } }).toString().trim() }));

const core = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const world = JSON.parse(readFileSync(${JSON.stringify(worldFile)}, "utf8"));
const [verb, ...rest] = process.argv.slice(2);
const seat = { address: "t9", state: "live", created_ms: 1000, turn: world.turn, status_ms: world.since };
if (world.gone) verb === "ls" ? console.log('{"terminals":[]}') : process.exit(3);
else if (verb === "ls") console.log(JSON.stringify({ terminals: [{ ...seat, status: world.status, agent: "claude-code", name: "Invented Wren" }] }));
else if (verb === "get") console.log(JSON.stringify({ ...seat, cwd: "/made-up", foreground: { pid: ${process.pid}, cwd: "/made-up", argv: ["claude"] }, status: { app: "claude-code", state: world.status } }));
else if (verb === "send") setTimeout(() => {
  if (world.fail) process.exit(1);
  appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify(rest) + "\\n");
  appendFileSync(world.path, JSON.stringify({ type: "user", uuid: require("node:crypto").randomUUID(), timestamp: new Date().toISOString(), message: { role: "user", content: rest.at(-1) } }) + "\\n");
  console.log(JSON.stringify({ started: true, turn: world.turn, status: world.status }));
}, world.slow ?? 0);
else process.exit(1);
`;

// Plans already read, so the server never starts a real program to ask.
const usage = join(temp, "usage");
async function serve(send) {
  const home = { HOME: temp, PATH: "/usr/bin:/bin", CHORALE_PIN: join(temp, "pin.json"), CHORALE_PORT: "0", CHORALE_REQUIRE_GRANT: "1",
    CHORALE_REACT_ENABLED: "1", CHORALE_REACT_SEND: send, CHORALE_USAGE: usage, CHORALE_REACT_ROOT: fileURLToPath(new URL("dist/client", import.meta.url)),
    ...Object.fromEntries(["LYRA", "LYRA_REHEARSAL", "SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"].map((name) => [`CHORALE_${name}`, join(temp, name + send)])) };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../scripts/phone-server.js", import.meta.url))], { env: home, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  servers.push(child);
  return (await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]))[0];
}

let port, ports;
before(async () => {
  mkdirSync(join(temp, ".config", "herdr-app"), { recursive: true });
  writeFileSync(join(temp, ".config", "herdr-app", "shared.json"), JSON.stringify({ "chorale-dev.singers": { version: 1, seats: {
    t9: { name: "Invented Wren", app: "claude-code", face: { skin: 2, hair: 1, style: 0, glasses: false, beard: false, moustache: false } } } } }));
  mkdirSync(usage);
  for (const plan of ["codex", "antigravity"])
    writeFileSync(join(usage, plan + ".json"), JSON.stringify({ limits: [{ name: "Week", used: 10, resetsAt: null, minutes: 10080, at: Date.now() }] }));
  for (const folder of [join(temp, ".local", "bin"), join(temp, ".claude", "sessions"), projects]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(temp, ".local", "bin", "herdr-core"), core, { mode: 0o755 });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-keyout", join(temp, "key.pem"), "-out", join(temp, "cert.pem")], { stdio: "ignore" });
  // Stands in for Tailscale Serve.
  proxy = createServer({ key: readFileSync(join(temp, "key.pem")), cert: readFileSync(join(temp, "cert.pem")) }, (req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const headers = { ...req.headers, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": allow ? [{ access: true }] : [] }) };
    req.pipe(request({ host: "127.0.0.1", port, path: req.url.replace(/^\/chorale/, "") || "/", method: req.method, headers }, (answer) => {
      // The Mac did its part, and the phone never heard.
      if (lose && req.method === "POST") return void (answer.resume(), res.destroy());
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    }).on("error", () => res.destroy()));
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner", agents: { sendEnabled: true } }));
  ports = { on: await serve("1"), off: await serve("0") };
  browser = await engines[process.env.LAB_BROWSER ?? "chromium"].launch();
});
beforeEach(() => {
  [port, allow, lose, asked] = [ports.on, true, false, []];
  writeFileSync(sentFile, "");
  for (const id of [session, other]) writeFileSync(words(id), line("user", "Which song is first?") + line("assistant", "The invented lantern song."));
  conversation(session);
  world = {};
  set({ status: "idle", turn: 3, since: Date.now() - 60000, path: words(session) });
});
after(async () => {
  await browser?.close();
  servers.forEach((child) => child.kill());
  proxy?.close();
  rmSync(temp, { recursive: true, force: true });
});

/** WebKit's pictures add a style that the page refuses. Only what they cause is forgotten. */
async function picture(page, name) {
  assert.deepEqual(await page.evaluate(() => window.violations), []);
  await page.screenshot({ path: fileURLToPath(new URL(name, import.meta.url)) });
  await page.evaluate(() => (window.violations = []));
}

/** The way into a conversation: a button in the read-only look, and the row beside the portrait where it can be answered. */
const singerIn = (page) => page.getByRole("button", { name: /^Invented Wren/ }).or(page.getByRole("link", { name: /^Invented Wren(?!’)/ }));
async function open({ path = "?talk=true", width = 390, big = false } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 740 }, hasTouch: true });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  if (big) await page.addInitScript(() => localStorage.setItem("choraleSize", "30"));
  await page.goto(`${origin}/chorale/react/${path}`);
  const shown = () => page.getByText("The invented lantern song.").waitFor();
  const enter = async () => {
    await singerIn(page).tap();
    await shown();
  };
  await enter();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  const says = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const saved = () => page.evaluate(() => Object.entries({ ...localStorage }).filter(([name]) => /^choraleDraft:.+/.test(name)).map(([, value]) => JSON.parse(value).text));
  const close = async () => {
    assert.deepEqual([errors, await page.evaluate(() => window.violations)], [[], []]);
    await context.close();
  };
  return { page, box, enter, shown, says, saved, close, send: page.getByRole("button", { name: "Send to Invented Wren" }), queue: page.getByRole("button", { name: "Queue for Invented Wren’s next turn" }) };
}

test("a message goes once to the singer on the page, appears there, and leaves no draft", async () => {
  const { page, box, send, says, saved, close } = await open();
  assert.equal(await send.isDisabled(), true, "nothing to send");
  await box.fill("The lantern one, please.\nTwice.");
  assert.deepEqual(await saved(), ["The lantern one, please.\nTwice."]);
  await send.dblclick();
  await says("Sent");
  await page.getByText("The lantern one, please.").waitFor();
  assert.deepEqual(sent(), [["--if", "idle", "--", "t9", "The lantern one, please.\nTwice."]]);
  assert.deepEqual([await box.inputValue(), await saved()], ["", []]);
  await close();
});

test("a draft is still there after a reload, and never moves to a new session", async () => {
  const { page, box, shown, says, saved, close } = await open();
  await box.fill("Half a thought");
  await page.reload();
  await shown();
  assert.equal(await box.inputValue(), "Half a thought");
  conversation(other);
  set({ path: words(other) });
  await says("Your earlier draft was not carried over.");
  assert.deepEqual([await box.inputValue(), await saved()], ["", ["Half a thought"]]);
  conversation(session);
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "Half a thought");
  assert.deepEqual(sent(), []);
  await close();
});

test("a session that changed since the last look is refused by the Mac, and the draft is kept", async () => {
  const { box, send, saved, says, close } = await open();
  await box.fill("For the first one");
  conversation(other);
  await send.tap();
  await says(/draft is kept|not carried over/);
  assert.deepEqual([sent(), await saved()], [[], ["For the first one"]]);
  await close();
});

test("a failed send keeps the draft and says to check first", async () => {
  set({ fail: true });
  const { box, send, says, close } = await open();
  await box.fill("Hello?");
  await send.tap();
  await says("Send not confirmed. Your draft is kept. Check the conversation before sending again.");
  assert.equal(await box.inputValue(), "Hello?");
  await close();
});

test("offline, the page says so, and nothing goes by itself when the phone is back", async () => {
  const { page, box, send, queue, says, saved, close } = await open();
  await box.fill("Written on the train");
  // The page thinks it can still send, and the tap comes first.
  await page.context().setOffline(true);
  // As a real phone tells its page, which TanStack Query listens for.
  await page.evaluate(() => dispatchEvent(new Event("offline")));
  await send.tap();
  await says("Send not confirmed. Your draft is kept.");
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Mac" }).waitFor();
  assert.equal(await send.isDisabled(), true);
  await page.context().setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.getByRole("alert").waitFor({ state: "detached" });
  await page.waitForTimeout(1500);
  assert.deepEqual([sent(), await box.inputValue(), await saved()], [[], "Written on the train", ["Written on the train"]]);
  assert.equal(await queue.count(), 0);
  await close();
});

test("leaving while a message is on its way and coming back can't send it again", async () => {
  set({ slow: 1500 });
  const { page, box, enter, send, says, close } = await open();
  await box.fill("Slowly");
  await send.tap();
  await page.getByRole("button", { name: /^All singers$/i }).tap();
  await enter();
  assert.equal(await send.isDisabled(), true);
  await says("Sent");
  assert.deepEqual([await box.inputValue(), sent().length], ["", 1]);
  await close();
});

test("a message for a busy singer waits its turn and then goes once, even if the first answer was lost", async () => {
  set({ status: "working" });
  const { page, box, queue, says, saved, close } = await open();
  await box.fill("After this one");
  lose = true;
  await queue.tap();
  // The next look says the Mac has it already.
  await says("Queued.");
  await page.getByText("1 message waiting").waitFor();
  lose = false;
  assert.deepEqual([await box.inputValue(), await saved(), sent()], ["", [], []]);
  set({ status: "idle", turn: 4, since: Date.now() });
  await page.getByText("1 message waiting").waitFor({ state: "detached", timeout: 25000 });
  assert.deepEqual(sent().map((args) => args.at(-1)), ["After this one"]);
  await says("Sent");
  await close();
});

test("waiting messages can be taken back to the box or removed", async () => {
  set({ status: "working" });
  const { page, box, queue, says, saved, close } = await open();
  for (const text of ["First thought", "Second thought"]) {
    await box.fill(text);
    await queue.tap();
    await says("Queued.");
  }
  await page.getByText("2 messages waiting").tap();
  await page.getByRole("button", { name: "Edit: First thought" }).tap();
  await says("It’s in the message box.");
  assert.deepEqual([await box.inputValue(), await saved()], ["First thought", ["First thought"]]);
  await page.getByRole("button", { name: "Edit: Second thought" }).tap();
  await says("Send or clear this draft first.");
  await page.getByRole("button", { name: "Remove: Second thought" }).tap();
  await says("Removed.");
  await page.locator("details").waitFor({ state: "detached", timeout: 500 });
  assert.deepEqual(sent(), []);
  await close();
});

test("a command stays here, and a singer waiting for an answer can't be sent to", async () => {
  const { box, send, says, close } = await open();
  await box.fill("/clear");
  await says("Commands starting with / or ! only work in the terminal.");
  assert.equal(await send.isDisabled(), true);
  await box.fill("Then this");
  set({ status: "blocked" });
  await says("Invented Wren is waiting for an answer.");
  assert.deepEqual([await send.isDisabled(), await box.inputValue(), sent()], [true, "Then this", []]);
  await close();
});

test("a singer who stops to ask is what the page says, not an old notice, and typing clears one", async () => {
  const { box, send, says, close, page } = await open();
  await box.fill("Off you go");
  await send.tap();
  await says("Sent");
  set({ status: "blocked" });
  await says("Invented Wren is waiting for an answer.");
  set({ status: "idle", fail: true });
  await box.fill("Again");
  await send.and(page.locator(":not([aria-disabled=true])")).waitFor();
  await send.tap();
  await says("Send not confirmed.");
  await box.fill("Different");
  await page.getByRole("status").filter({ hasText: "Send not confirmed." }).waitFor({ state: "detached", timeout: 1000 });
  await close();
});

test("a conversation that can't be found for a moment says so, and the draft comes back", async () => {
  const { page, box, says, close } = await open();
  await box.fill("Still mine");
  rmSync(join(temp, ".claude", "sessions", process.pid + ".json"));
  await says("Can’t find Invented Wren’s conversation.");
  conversation(session);
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "Still mine");
  await close();
});

test("the keyboard keeps its place", async () => {
  set({ status: "working" });
  const { page, box, queue, says, close } = await open();
  const at = (what) => page.waitForFunction((what) => document.activeElement?.matches(what), what);
  await page.getByRole("button", { name: /^All singers$/i }).press("Enter");
  await singerIn(page).press("Enter");
  await at("[aria-label='Conversation with Invented Wren']");
  for (const text of ["First thought", "Second thought"]) {
    await box.fill(text);
    await queue.press("Enter");
    await says("Queued.");
    await at("form button");
  }
  await page.locator("summary").press("Enter");
  // Rows can't be used for a moment after the list changes.
  const settled = (count) => page.waitForFunction((count) => document.querySelectorAll("details li:not([inert])").length === count, count);
  await settled(2);
  await page.getByRole("button", { name: "Remove: First thought" }).press("Enter");
  await says("Removed.");
  await at("summary");
  await settled(1);
  await page.getByRole("button", { name: "Edit: Second thought" }).press("Enter");
  await says("It’s in the message box.");
  await at("textarea");
  await box.fill("Third");
  await queue.press("Enter");
  await says("Queued.");
  await page.locator("summary").focus();
  set({ status: "idle", turn: 4, since: Date.now() });
  await page.locator("details").waitFor({ state: "detached", timeout: 25000 });
  await at("[role=status]");
  await close();
});

for (const held of [false, true])
test(`Send stays in sight above the keyboard with 30 pixel text${held ? " and a message waiting" : ""}`, async () => {
  if (held) set({ status: "working" });
  const { page, box, queue, says, close, ...rest } = await open({ width: 320, big: true });
  const send = held ? queue : rest.send;
  if (held) {
    await box.fill("Wait");
    await queue.tap();
    await says("Queued.");
    await page.getByText("1 message waiting").waitFor();
  }
  await box.fill("A longer draft that runs well over three lines of the box at this size of text");
  // As an iPhone's keyboard does it: only the visible part gets smaller.
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { get: () => 300, configurable: true });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await box.focus();
  await page.waitForTimeout(300);
  for (const part of [box, send]) {
    const { y, height } = await part.boundingBox();
    assert.ok(y >= 0 && y + height <= 300, `${y} to ${y + height}`);
  }
  if (held) {
    await page.evaluate(() => {
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await page.getByText("1 message waiting").tap();
    await page.getByRole("button", { name: /^Remove/ }).tap();
    await says("Removed.");
  }
  await close();
});

test("the phone page and this one share a draft, and it goes once whichever sends it", async () => {
  const { page, box, send, says, saved, close } = await open();
  const phone = await page.context().newPage();
  await phone.goto(`${origin}/chorale/?view=live&agent=t9`);
  const words = phone.locator("textarea"), same = (text) => Promise.all([phone, page].map((one) => one.waitForFunction((text) => document.querySelector("textarea")?.value === text, text)));
  await words.waitFor();
  await box.fill("Hello once");
  await same("Hello once");
  await send.tap();
  await says("Sent");
  await same("");
  assert.equal(await phone.locator("#send").isDisabled(), true);
  set({ turn: 4, since: Date.now() - 60000 });
  await words.fill("And from the phone page");
  await same("And from the phone page");
  await phone.locator("#send:not(:disabled)").tap();
  await same("");
  assert.equal(await send.isDisabled(), true);
  assert.deepEqual(sent().map((args) => args.at(-1)), ["Hello once", "And from the phone page"]);
  // A long draft here isn't cut down to one letter typed there.
  await box.fill("A long draft, written here");
  await same("A long draft, written here");
  await words.press("End");
  await words.pressSequentially("!");
  await same("A long draft, written here!");
  assert.deepEqual(await saved(), ["A long draft, written here!"]);
  await close();
});

test("when the grant goes, the words leave the page and the draft stays on the device", async () => {
  const { page, box, saved, close } = await open();
  await box.fill("Kept");
  allow = false;
  await page.getByText("This device isn’t allowed to read conversations.").waitFor();
  assert.deepEqual([await page.getByText("The invented lantern song.").count(), await saved()], [0, ["Kept"]]);
  await close();
});

test("read only stays apart: no box, and none of the sending addresses", async () => {
  const { page, close } = await open({ path: "?live=true" });
  assert.equal(await page.locator("textarea, input, form, details").count(), 0);
  assert.equal(await page.getByRole("button", { name: /Bookmark|stand/ }).count(), 0);
  assert.deepEqual([...new Set(asked.filter((ask) => /\/api\//.test(ask)))], ["GET /chorale/react/api/agents", "GET /chorale/react/api/agents/t9"]);
  await close();
});

test("with sending switched off on the Mac, Live says so and reading still works", async () => {
  port = ports.off;
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${origin}/chorale/react/?talk=true`);
  await page.getByText("Answering from here is switched off on the Mac.").waitFor();
  await page.goto(`${origin}/chorale/react/?talk=true&agent=t9`);
  await page.getByText("sending from here is switched off").waitFor();
  assert.equal(await page.locator("textarea").count(), 0);
  await page.goto(`${origin}/chorale/react/?live=true`);
  await singerIn(page).click();
  await page.getByText("The invented lantern song.").waitFor();
  await context.close();
});

for (const [width, big] of [[390, false], [320, false], [320, true]])
  test(`the singer sits clear of the words, and looks up only for a delivery, at ${width}${big ? " with 30 pixel text" : ""}`, async () => {
    writeFileSync(words(session), Array.from({ length: 14 }, (_, i) => line(i % 2 ? "assistant" : "user", i === 13 ? "The invented lantern song." : `Rehearsal note ${i}, long enough to wrap once or twice.`)).join(""));
    const { page, box, send, says, close } = await open({ width, big });
    const singer = page.locator("[data-slot=nook]"), portrait = page.locator("[data-slot=portrait]");
    const looks = () => page.evaluate(() => window.looks);
    await singer.waitFor();
    await page.evaluate(() => {
      window.looks = 0;
      new MutationObserver((all) => all.forEach(({ target }) => target.hasAttribute("data-looking") && looks++)).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-looking"] });
    });
    assert.equal(await portrait.count(), 0, "one portrait at a time");
    const clear = () => page.evaluate(() => {
      const at = (el) => el.getBoundingClientRect(), him = at(document.querySelector("[data-slot=nook]"));
      const last = at([...document.querySelectorAll("[data-slot=bubble-content]")].at(-1));
      const covered = [...document.querySelectorAll("button, summary, [role=status], details p")].filter((el) => {
        const it = at(el);
        return el.checkVisibility({ opacityProperty: true }) && el.textContent && it.width && !(it.left >= him.right || him.left >= it.right || it.top >= him.bottom || him.top >= it.bottom) &&
          !(el.matches("[role=status]") && parseFloat(getComputedStyle(el).paddingLeft) + it.left >= him.right - 3);
      });
      return { last: last.bottom <= him.top + 1, covered: covered.map((el) => el.textContent), wide: document.documentElement.scrollWidth > innerWidth };
    });
    const fine = { last: true, covered: [], wide: false };
    await page.waitForTimeout(300);
    await picture(page, `dist/seat-${width}${big ? "-big" : ""}.png`);
    assert.deepEqual(await clear(), fine);
    await box.fill("Off it goes");
    assert.equal(await looks(), 0);
    await send.tap();
    await says("Sent");
    await page.waitForFunction(() => window.looks === 1);
    await page.getByText("Off it goes").waitFor();
    assert.deepEqual(await clear(), fine);
    await page.locator("[data-looking]").waitFor();
    set({ fail: true, turn: 4, since: Date.now() - 60000 });
    await box.fill("This one fails");
    assert.equal(await box.inputValue(), "This one fails", "what she types as the singer looks up is kept");
    await singer.and(page.locator(":not([data-looking])")).waitFor();
    await page.locator("form button[type=submit]:not([aria-disabled=true])").tap();
    await says("Send not confirmed.");
    assert.equal(await looks(), 1, "a send that failed is not news");
    await page.getByRole("button", { name: /^All singers$/i }).tap();
    await singerIn(page).tap();
    await singer.waitFor();
    await page.waitForTimeout(300);
    assert.equal(await looks(), 1, "nor is one from before");
    await close();
  });

test("reading further up stays put when the singer sits down or leaves", async () => {
  writeFileSync(words(session), Array.from({ length: 40 }, (_, i) => line(i % 2 ? "assistant" : "user", i === 39 ? "The invented lantern song." : `Rehearsal note ${i}`)).join(""));
  const { page, close } = await open();
  const thread = page.getByRole("region", { name: "Conversation with Invented Wren" }), singer = page.locator("[data-slot=nook]");
  await singer.waitFor();
  await thread.hover();
  await page.mouse.wheel?.(0, -500).catch(() => {});
  await thread.evaluate((el) => { el.dispatchEvent(new WheelEvent("wheel", { deltaY: -500, bubbles: true })); el.scrollTop = 200; });
  await page.waitForTimeout(300);
  const at = () => thread.evaluate((el) => el.scrollTop), before = await at();
  await page.setViewportSize({ width: 390, height: 300 });
  await singer.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 390, height: 740 });
  await singer.waitFor();
  await page.waitForTimeout(400);
  assert.ok(Math.abs((await at()) - before) < 3, `${before} to ${await at()}`);
  await close();
});

for (const [width, big] of [[390, false], [320, true]])
  test(`a message can be bookmarked and found again beside a draft at ${width}${big ? " with 30 pixel text" : ""}`, async () => {
    const { page, box, shown, says, close } = await open({ width, big });
    await box.fill("Half a thought");
    await page.getByRole("button", { name: "Invented Wren. Bookmark this message" }).tap();
    const sheet = page.getByRole("dialog", { name: "Bookmark" });
    await sheet.getByText("The invented lantern song.").waitFor();
    await sheet.getByRole("button", { name: "Just Invented Wren and me" }).tap();
    await says("Bookmarked.");
    await page.reload();
    await shown();
    assert.equal(await box.inputValue(), "Half a thought");
    const stand = page.getByRole("button", { name: "Invented Wren’s stand, 1 bookmark" });
    await stand.waitFor();
    await page.waitForTimeout(300);
    await picture(page, `dist/stand-${width}.png`);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("header button")].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.textContent)), []);
    await stand.tap();
    await page.getByRole("dialog").getByRole("button", { name: "The invented lantern song.", exact: true }).tap();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    // The words themselves can be selected, and the ribbon keeps clear of Send and the singer.
    await page.evaluate(() => getSelection().selectAllChildren([...document.querySelectorAll("[data-turn]")].at(-1)));
    const ribbon = await page.getByRole("button", { name: "Bookmark", exact: true }).boundingBox();
    const others = await page.evaluate(() => [...document.querySelectorAll("form button, textarea, [data-slot=nook]")].map((el) => el.getBoundingClientRect().toJSON()));
    assert.ok(others.every((it) => ribbon.x >= it.right || it.left >= ribbon.x + ribbon.width || ribbon.y >= it.bottom || it.top >= ribbon.y + ribbon.height), "covers nothing");
    // Tidy, for the next test.
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.getByRole("button", { name: "Invented Wren. Bookmark this message" }).tap();
    await page.getByRole("button", { name: "Remove bookmark" }).tap();
    await says("Bookmark removed.");
    assert.deepEqual(sent(), []);
    await close();
  });

test("at the largest text on a short screen, Settings don't overlap, and its buttons keep the keyboard's place", async () => {
  const { page, close } = await open({ width: 320 });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "Settings" }).press("Enter");
  const larger = page.getByRole("button", { name: "Larger text" });
  for (const size of [23, 26, 30]) {
    await larger.press("Enter");
    await page.waitForFunction((size) => document.documentElement.style.fontSize === size + "px", size);
  }
  assert.equal(await larger.isDisabled(), true);
  assert.equal(await larger.evaluate((el) => el === document.activeElement), true);
  await larger.press("Enter");
  assert.equal(await page.evaluate(() => localStorage.choraleSize), "30");
  const fits = await page.locator("#live-settings").evaluate((el) => {
    const [size, words] = [...el.children].map((child) => child.getBoundingClientRect());
    const label = el.lastElementChild;
    return size.bottom <= words.top && label.scrollHeight <= label.clientHeight + 1;
  });
  assert.equal(fits, true);
  await close();
});

test("text size and words only are kept, and are the phone page's own settings", async () => {
  const { page, shown, close } = await open();
  const size = () => page.getByText("The invented lantern song.").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await page.waitForFunction(() => document.documentElement.style.fontSize === "20px");
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("button", { name: "Larger text" }).tap();
  await page.getByRole("button", { name: "Larger text" }).tap();
  assert.equal(await size(), 26);
  await page.getByRole("checkbox", { name: "Names and words only in this conversation" }).tap();
  await page.locator("[data-slot=nook]").waitFor({ state: "detached" });
  assert.equal(await page.locator("[data-slot=portrait]").count(), 0);
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.reload();
  await shown();
  await page.waitForFunction(() => document.documentElement.style.fontSize === "26px");
  assert.deepEqual([await size(), await page.locator("[data-slot=nook], [data-slot=portrait]").count()], [26, 0]);
  const phone = await page.context().newPage();
  await phone.goto(`${origin}/chorale/?view=live&agent=t9`);
  await phone.locator("textarea").waitFor();
  assert.equal(await phone.evaluate(() => getComputedStyle(document.documentElement).fontSize), "26px");
  await phone.locator("#wordsOnly").waitFor();
  await close();
});

for (const [width, big] of [[390, false], [320, true]])
  test(`it fits and reads well at ${width}${big ? " with 30 pixel text" : ""}`, async () => {
    set({ status: "working" });
    const { page, box, queue, says, close } = await open({ width, big });
    await box.fill("A message that waits for the turn to finish");
    await queue.tap();
    await says("Queued.");
    // The singer has moved from the box to above the list, and must still be drawn there.
    const drawn = () => page.locator("[data-slot=nook][data-placement=footer]").evaluate((el) => el.getContext("2d").getImageData(0, 0, el.width, el.height).data.some(Boolean));
    assert.equal(await drawn(), true);
    await page.getByText("1 message waiting").tap();
    await box.fill("A longer draft that runs over more than one line of the box");
    const bad = await page.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ["sideways"] : []),
      ...[...document.querySelectorAll("button, textarea, summary")].filter((el) => el.checkVisibility({ opacityProperty: true }) && !el.closest("[inert]")).flatMap((el) => {
        const { width, height, right, bottom } = el.getBoundingClientRect();
        return width < 43.5 || height < 43.5 || right > innerWidth + 1 || (el.closest("form") && bottom > innerHeight + 1) ? [el.textContent || el.ariaLabel] : [];
      }),
    ]);
    await picture(page, `dist/talk-${width}.png`);
    assert.deepEqual(bad, []);
    assert.ok(await page.getByRole("region", { name: "Conversation with Invented Wren" }).evaluate((el) => el.clientHeight > 80), "the words keep some room");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--c-action")), "", "opened from a link, it has its colors");
    const { violations } = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), []);
    // Axe adds styles of its own, so what it was refused isn't counted.
    await page.evaluate(() => (window.violations = []));
    await page.getByRole("button", { name: /^Remove/ }).tap();
    await says("Removed.");
    await close();
  });

test("the real list leads to a profile and says what is left of each plan", async () => {
  const { page, close } = await open();
  await page.getByRole("button", { name: "All singers" }).tap();
  await page.locator("summary").filter({ hasText: "Usage" }).tap();
  await page.getByRole("heading", { name: "Codex" }).waitFor();
  const { violations } = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(violations.map(({ id }) => id), []);
  await picture(page, "dist/list-real-390.png");
  await page.getByRole("link", { name: "Invented Wren’s profile" }).tap();
  await page.getByRole("heading", { level: 1, name: "Invented Wren" }).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /\bt9\b/);
  await picture(page, "dist/profile-real-390.png");
  await page.goBack();
  await singerIn(page).waitFor();
  await close();
});

test("a message left for a singer who has gone can be found under the list and removed, and never goes", async () => {
  set({ status: "working" });
  const { page, box, close } = await open();
  await box.fill("Bring the invented lantern.");
  await page.getByRole("button", { name: /^Queue/ }).tap();
  await page.getByText("1 message waiting").waitFor();
  set({ gone: true });
  await page.getByRole("button", { name: "All singers" }).tap();
  const entry = page.locator("details").filter({ hasText: "1 message not sent" });
  await entry.locator("summary").tap();
  await entry.getByRole("heading", { name: "Not sent to Invented Wren" }).waitFor();
  await entry.getByText("Terminal closed").waitFor();
  await page.waitForTimeout(750);
  await entry.getByRole("button", { name: "Remove: Bring the invented lantern." }).tap();
  await entry.waitFor({ state: "detached" });
  assert.deepEqual(sent(), []);
  await close();
});

test("project files open on demand without taking the draft", async () => {
  writeFileSync(words(session), line("assistant", "The invented lantern song.") + line("assistant", "See docs/score.md"));
  const { page, box, close } = await open({ width: 320, big: true });
  const file = page.locator(".open-file").first();
  await box.fill("Keep my place");
  const reply = page.waitForResponse(r => r.url().includes("/api/reader?agent="));
  await file.click();
  assert.equal((await reply).status(), 404);
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("alert").waitFor();
  await sheet.getByText("Close").click();
  await page.route("**/api/reader?*", route => route.fulfill({ json: route.request().url().includes("agent=")
    ? { id: "score", key: "abcde12345678900" }
    : { name: "Score", text: "A **quiet** entrance." } }));
  await file.click();
  await sheet.getByText("quiet", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await sheet.waitFor({state:"hidden"});
  assert.equal(await box.inputValue(), "Keep my place");
  await close();
});
