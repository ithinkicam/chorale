// Sending from the built page, through the whole real phone server and its queue, to a pretend Herdr that types into a
// temporary file. Its home folder, singer, words, grant and certificate are all made up, and it can find nothing real.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  if (world.begins) {
    writeFileSync(${JSON.stringify(worldFile)}, JSON.stringify({ ...world, begins: undefined, status: "working" }));
    console.error('{"error":{"kind":"status_mismatch"}}');
    process.exit(9);
  }
  appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify(rest) + "\\n");
  if (!world.holds) appendFileSync(world.path, JSON.stringify({ type: "user", uuid: require("node:crypto").randomUUID(), timestamp: new Date().toISOString(), message: { role: "user", content: rest.at(-1) } }) + "\\n");
  console.log(JSON.stringify({ started: true, turn: world.turn, status: world.status }));
}, world.slow ?? 0);
else process.exit(1);
`;

// Plans already read, so the server never starts a real program to ask.
const usage = join(temp, "usage");
async function serve(send, pin = "pin.json") {
  const home = { HOME: temp, PATH: "/usr/bin:/bin", CHORALE_PIN: join(temp, pin), CHORALE_PORT: "0", CHORALE_REQUIRE_GRANT: "1",
    CHORALE_REACT_ENABLED: "1", CHORALE_REACT_SEND: send, CHORALE_USAGE: usage, CHORALE_REACT_ROOT: fileURLToPath(new URL("dist/client", import.meta.url)),
    ...Object.fromEntries(["SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"].map((name) => [`CHORALE_${name}`, join(temp, name + send + pin)])) };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/phone-server.js", import.meta.url))], { env: home, stdio: ["ignore", "ignore", "inherit", "ipc"] });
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
      res.once("close", () => answer.destroy());
      answer.pipe(res);
    }).on("error", () => res.destroy()));
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner", agents: { sendEnabled: true } }));
  writeFileSync(join(temp, "native.json"), JSON.stringify({ host, login: "owner", agents: { sendEnabled: true, nativeQueue: ["claude-code"] } }));
  const [on, off, native] = await Promise.all([serve("1"), serve("0"), serve("1", "native.json")]);
  ports = { on, off, native };
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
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

// Let the read that catches up after the stream opens finish before cutting the connection.
async function watching(page) {
  await page.waitForFunction(() => performance.getEntriesByType("resource").filter(e => e.name.endsWith("/agents/t9")).length >= 2, null, { timeout: 3200 });
}

test("offline, the page says so, and nothing goes by itself when the phone is back", async () => {
  const { page, box, send, queue, says, saved, close } = await open();
  await watching(page);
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
  // They are kept as the draft, and as a message whose fate isn't known.
  assert.deepEqual([sent(), await box.inputValue(), [...new Set(await saved())]], [[], "Written on the train", ["Written on the train"]]);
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
  await page.locator("canvas[data-letter]").waitFor();
  lose = false;
  assert.deepEqual([await box.inputValue(), await saved(), sent()], ["", [], []]);
  set({ status: "idle", turn: 4, since: Date.now() });
  await page.getByText("1 message waiting").waitFor({ state: "detached", timeout: 25000 });
  await page.locator("canvas[data-letter]").waitFor({ state: "detached" });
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

for (const [width, big] of [[320, true], [390, false]])
  test(`a message handed to Claude Code is shown as unread at ${width} pixels, then as sent once it is in the conversation`, async () => {
    port = ports.native;
    set({ status: "working", holds: true });
    const { page, box, queue, says, close } = await open({ width, big });
    await box.fill("Slower, please");
    await queue.tap();
    await says("Queued.");
    await page.getByText("1 message waiting").tap();
    await page.getByText("With Invented Wren, not read yet").waitFor();
    await page.getByText("Invented Wren has this and reads it at the next pause. It can’t be taken back.").waitFor();
    assert.equal(await page.getByRole("button", { name: /^(Edit|Remove): / }).count(), 0);
    assert.deepEqual(sent(), [["--if", "working", "--", "t9", "Slower, please"]]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id), []);
    await picture(page, `dist/handed-${width}.png`);
    writeFileSync(words(session), readFileSync(words(session), "utf8") + JSON.stringify({ type: "attachment", uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt: "Slower, please", origin: { kind: "human" } } }) + "\n");
    await page.getByText("1 message waiting").waitFor({ state: "detached" });
    await says("Sent.");
    assert.equal(sent().length, 1);
    await close();
  });

test("a Send whose answer was lost is found to have gone, and isn't offered again", async () => {
  const { box, send, says, saved, close } = await open();
  await box.fill("Only once");
  lose = true;
  await send.tap();
  await says("Sent.");
  lose = false;
  assert.deepEqual([await box.inputValue(), await saved(), sent().length], ["", [], 1]);
  await close();
});

test("a Send that meets a turn just begun is queued, once, and the page says so", async () => {
  const { page, box, send, says, saved, close } = await open();
  await box.fill("Before you go on");
  set({ begins: true });
  await send.tap();
  await says("Queued.");
  await page.getByText("1 message waiting").waitFor();
  assert.deepEqual([await box.inputValue(), await saved(), sent()], ["", [], []]);
  set({ begins: undefined, status: "idle", turn: 40, since: Date.now() });
  await page.getByText("1 message waiting").waitFor({ state: "detached", timeout: 25000 });
  assert.equal(sent().length, 1);
  await close();
});

test("a command stays here, and a message for a singer waiting for an answer queues behind the request", async () => {
  const { page, box, send, queue, says, close } = await open();
  await box.fill("/clear");
  await says("Commands starting with / or ! only work in the terminal.");
  assert.equal(await send.isDisabled(), true);
  await box.fill("Then this");
  set({ status: "blocked" });
  await says("Invented Wren is waiting for an answer.");
  assert.deepEqual([await send.count(), await box.inputValue(), sent()], [0, "Then this", []]);
  await queue.tap();
  await says("Queued.");
  await page.getByText("1 message waiting").waitFor();
  assert.deepEqual(sent(), []);
  await page.getByText("1 message waiting").tap();
  await page.getByRole("button", { name: "Remove: Then this" }).tap();
  await says("Removed.");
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
    const ledge = await page.locator(".message-box").boundingBox();
    const seated = await singer.boundingBox();
    assert.ok(seated.x > width / 2 && Math.abs(ledge.width - width) <= 1, "right corner on a full-width ledge");
    assert.equal(await page.locator("[data-slot=bubble-content]").last().evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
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
  await page.setViewportSize({ width: 390, height: 310 });
  await page.waitForTimeout(300);
  assert.equal(await singer.count(), 1);
  await page.setViewportSize({ width: 390, height: 260 });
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

const installFakeSpeech = () => {
  const events = [];
  const voices = [
    { voiceURI: "com.apple.voice.enhanced.en-US.Samantha", name: "Samantha", lang: "en-US", localService: true, default: true },
    { voiceURI: "remote.voice", name: "Remote", lang: "en-US", localService: false, default: false },
  ];
  let active = null;
  window.__speech = {
    events,
    getActive: () => active,
    finishCurrent: () => active?.onend?.({}),
  };
  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.voice = null;
      this.lang = "";
      this.rate = 1;
      this.onend = null;
      this.onerror = null;
    }
  }
  const fakeSynth = {
    getVoices: () => voices,
    speak(utterance) {
      active = utterance;
      events.push({ kind: "speak", text: utterance.text, voiceURI: utterance.voice?.voiceURI, rate: utterance.rate, activeTag: document.activeElement?.tagName ?? "" });
    },
    cancel() {
      active = null;
      events.push({ kind: "cancel" });
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: fakeSynth, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: FakeUtterance, configurable: true });
  document.addEventListener("blur", (event) => {
    if (event.target?.matches?.("textarea")) events.push({ kind: "blur-textarea" });
  }, true);
};

async function openWithSpeech(options = {}) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: options.width ?? 390, height: options.height ?? 740 }, hasTouch: true });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await page.addInitScript(installFakeSpeech);
  if (options.big) await page.addInitScript(() => localStorage.setItem("choraleSize", "30"));
  await page.goto(`${origin}/chorale/react/?talk=true`);
  const shown = () => page.getByText("The invented lantern song.").waitFor();
  await singerIn(page).tap();
  await shown();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  const says = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const close = async () => {
    assert.deepEqual([errors, await page.evaluate(() => window.violations)], [[], []]);
    await ctx.close();
  };
  return { page, box, shown, says, close, queue: page.getByRole("button", { name: "Queue for Invented Wren’s next turn" }) };
}

test("read aloud wires into real settings, blurs composer before speaking, and keeps bookmark text clean", async () => {
  const { page, box, shown, close } = await openWithSpeech();
  await page.getByRole("button", { name: "Settings" }).tap();
  const toggle = page.getByRole("checkbox", { name: "Offer to read replies aloud" });
  await toggle.tap();
  await page.getByRole("button", { name: "Try this voice" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak" && e.text === "This is how replies will sound."));
  // Only the local voice appears in Settings.
  const voiceOptions = await page.getByLabel("Voice").locator("option").allTextContents();
  assert.deepEqual(voiceOptions, ["Automatic", "Samantha · en-US"]);
  // Closing Settings stops sample playback.
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "cancel"));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("choraleAloud")).on), true);

  // Per-turn Read appears only on the agent reply, outside [data-turn].
  assert.equal(await page.getByRole("button", { name: "Read", exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Read latest reply" }).count(), 1);
  const turnText = await page.evaluate(() => [...document.querySelectorAll("[data-turn]")].at(-1)?.textContent);
  assert.equal(turnText, "The invented lantern song.");

  // Focus composer, then press Read: textarea blurs strictly before speak().
  await page.evaluate(() => { window.__speech.events.length = 0; });
  await box.focus();
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  const events = await page.evaluate(() => window.__speech.events);
  const blurAt = events.findIndex((e) => e.kind === "blur-textarea");
  const speakAt = events.findIndex((e) => e.kind === "speak");
  assert.ok(blurAt >= 0 && blurAt < speakAt, JSON.stringify(events));
  assert.equal(events[speakAt].text, "The invented lantern song.");
  assert.equal(events[speakAt].voiceURI, "com.apple.voice.enhanced.en-US.Samantha");

  // Reload keeps read-aloud preference and buttons.
  await page.reload();
  await shown();
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  // Opening Settings stops an active reply.
  await page.evaluate(() => { window.__speech.events.length = 0; });
  await page.getByRole("button", { name: "Read latest reply" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "cancel"));
  await page.getByRole("button", { name: "Settings" }).tap();
  assert.equal(await page.getByRole("button", { name: "Stop reading" }).count(), 0);
  await close();
});

test("read aloud stops on focus, typing, sending, Edit, Remove, unmount, vanished turn, skips notes/stops, and shows failures", async () => {
  const { page, box, queue, says, close } = await openWithSpeech();
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("checkbox", { name: "Offer to read replies aloud" }).tap();
  await page.getByRole("button", { name: "Settings" }).tap();

  const startLatest = async () => {
    await page.evaluate(() => { window.__speech.events.length = 0; });
    await page.getByRole("button", { name: "Read latest reply" }).tap();
    await page.getByRole("button", { name: "Stop reading" }).waitFor();
    // Wait past speech.ts's CANCEL_BREATH_MS delay so a recent stop/remove does not leave events empty.
    await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  };
  const stopped = () => page.getByRole("button", { name: "Stop reading" }).waitFor({ state: "detached" });

  // Focusing the box stops reading.
  await startLatest();
  await box.tap();
  await stopped();

  // Typing in the box stops reading (using per-turn Read since the box is focused).
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await box.fill("Draft words");
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });

  // Sending stops reading, and Read latest reply stays visible through "Sent.".
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await page.getByRole("button", { name: "Send to Invented Wren" }).tap();
  await says("Sent");
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();

  // Speech failure shows in the status line ahead of "Sent." and clears on restart.
  await startLatest();
  await page.evaluate(() => window.__speech.getActive().onerror({}));
  await stopped();
  await says("Reading stopped partway.");
  await startLatest();
  assert.equal(await page.getByRole("status").filter({ hasText: "Reading stopped partway." }).count(), 0);
  await page.getByRole("button", { name: "Stop reading" }).tap();

  // Edit and Remove in the waiting list stop reading; open list hides Read latest reply, emptying brings it back.
  set({ status: "working" });
  await box.fill("Queued one");
  await queue.tap();
  await says("Queued.");
  await box.fill("Queued two");
  await queue.tap();
  await says("Queued.");
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  await page.getByText("2 messages waiting").tap();
  await page.getByRole("button", { name: "Read latest reply" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await page.getByRole("button", { name: "Edit: Queued one" }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await box.fill("");
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await page.getByRole("button", { name: "Remove: Queued two" }).tap();
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();

  // Blocked status keeps Read latest reply visible and prepends waiting notice.
  set({ status: "blocked" });
  await page.getByRole("status").filter({ hasText: "Invented Wren is waiting for an answer." }).waitFor();
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  await startLatest();
  assert.equal((await page.evaluate(() => window.__speech.events.find((e) => e.kind === "speak"))).text, "Invented Wren is waiting.");
  await page.getByRole("button", { name: "Stop reading" }).tap();

  // Note from another agent and rate-limit stop turn get no Read button and are skipped by Read latest reply.
  set({ status: "idle" });
  await page.getByRole("status").filter({ hasNotText: "waiting for an answer" }).waitFor();
  appendFileSync(words(session), line("user", '<hc from="t5">Please check the invented bell.</hc>'));
  appendFileSync(words(session), JSON.stringify({ type: "assistant", uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), sessionId: session, isApiErrorMessage: true, error: "rate_limit", message: { role: "assistant", content: [{ type: "text", text: "You've hit your limit · resets 3pm" }] } }) + "\n");
  await page.getByText("Please check the invented bell.").waitFor();
  await page.getByText(/out of .* usage/i).waitFor();
  assert.equal(await page.getByRole("button", { name: "Read", exact: true }).count(), 1);
  await startLatest();
  assert.equal((await page.evaluate(() => window.__speech.events.find((e) => e.kind === "speak"))).text, "The invented lantern song.");
  await page.getByRole("button", { name: "Stop reading" }).tap();

  // Vanished turn cancels active reading.
  await page.evaluate(() => { window.__speech.events.length = 0; });
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  writeFileSync(words(session), line("user", "Which song is first?") + line("assistant", "A different chorus now."));
  await page.getByText("A different chorus now.").waitFor();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "cancel"));
  assert.equal(await page.getByRole("button", { name: "Stop", exact: true }).count(), 0);

  // Navigating away unmounts OpenTalk and cancels active reading.
  await page.evaluate(() => { window.__speech.events.length = 0; });
  await page.getByRole("button", { name: "Read", exact: true }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  await page.getByRole("button", { name: "All singers" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "cancel"));
  await close();
});

test("read aloud respects keyboard crowding, words-only mode, 320px/30px layout, and axe", async () => {
  const { page, close } = await openWithSpeech({ width: 320, big: true, height: 640 });
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("checkbox", { name: "Offer to read replies aloud" }).tap();
  await page.getByRole("checkbox", { name: "Names and words only in this conversation" }).tap();
  // Axe clean and no sideways overflow with Settings open and words-only enabled.
  const settingsAudit = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(settingsAudit.violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), []);
  await page.evaluate(() => (window.violations = []));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.getByRole("button", { name: "Settings" }).tap();
  assert.equal(await page.locator("[data-slot=nook], [data-slot=portrait]").count(), 0);
  assert.equal(await page.locator("[data-slot=read-aloud-button] svg").count(), 0);

  // Start reading latest reply, then shrink viewport like virtual keyboard: Stop reading stays visible.
  await page.getByRole("button", { name: "Read latest reply" }).tap();
  await page.waitForFunction(() => window.__speech.events.some((e) => e.kind === "speak"));
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { get: () => 300, configurable: true });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.waitForTimeout(200);
  assert.equal(await page.getByRole("button", { name: "Stop reading" }).isVisible(), true);
  await page.getByRole("button", { name: "Stop reading" }).tap();
  // Once stopped while keyboard is up, Read latest reply stays hidden.
  assert.equal(await page.getByRole("button", { name: "Read latest reply" }).count(), 0);
  await page.evaluate(() => {
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const talkAudit = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(talkAudit.violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), []);
  await page.evaluate(() => (window.violations = []));
  await close();
});

test("read aloud latest button recovers when the focused box closes and settles after blur", async () => {
  const { page, box, queue, close } = await openWithSpeech({ width: 320, height: 640 });
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("checkbox", { name: "Offer to read replies aloud" }).tap();
  await page.getByRole("button", { name: "Settings" }).tap();

  // Closing the box while focused resets boxFocused so Read latest reply comes back.
  await box.tap();
  await page.getByRole("button", { name: "Read latest reply" }).waitFor({ state: "detached" });
  const seat = join(temp, ".claude", "sessions", process.pid + ".json");
  renameSync(seat, seat + ".away");
  await box.waitFor({ state: "detached" });
  renameSync(seat + ".away", seat);
  await box.waitFor();
  await page.getByText("The invented lantern song.").waitFor();
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  await close();

  // Leaving the box waits 300ms before bringing Read latest reply back, so a slow press lands.
  for (const big of [false, true]) {
    const run = await openWithSpeech({ width: 320, height: 640, big });
    set({ status: "working" });
    await run.box.fill("Queued one");
    await run.queue.tap();
    // Wait for queueing to clear the draft before measuring summary, so clearing a wrapped line does not shift it mid-press.
    await run.says("Queued.");
    await run.page.getByText("1 message waiting").waitFor();
    await run.box.focus();
    await run.page.getByRole("button", { name: "Read latest reply" }).waitFor({ state: "detached" });
    const summary = run.page.locator("details summary");
    const at = await summary.boundingBox();
    await run.page.mouse.move(at.x + 40, at.y + at.height - 8);
    await run.page.mouse.down();
    await run.page.waitForTimeout(120);
    const now = await summary.boundingBox();
    assert.equal(now.y, at.y, `summary shifted ${now.y - at.y}px at big=${big}`);
    await run.page.mouse.up();
    await run.page.waitForFunction(() => document.querySelector("details")?.open === true);
    await run.page.getByRole("button", { name: "Remove: Queued one" }).tap();
    await run.says("Removed.");
    await run.close();
  }
});

test("combined Settings with both AloudSettings and AlertSettings passes axe and fits at 320px/30px", async () => {
  const { page, close } = await openWithSpeech({ width: 320, height: 640, big: true });
  const keyBytes = new Uint8Array(65);
  keyBytes[0] = 4;
  await page.addInitScript((bytes) => {
    const rawKey = new Uint8Array(bytes).buffer;
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    Object.defineProperty(window, "Notification", {
      value: { permission: "granted", requestPermission: async () => "granted" },
      configurable: true,
    });
    Object.defineProperty(window, "PushManager", { value: function PushManager() {}, configurable: true });
    const fakeSub = {
      endpoint: "https://push.invalid/device-1",
      options: { applicationServerKey: rawKey },
      toJSON: () => ({ endpoint: "https://push.invalid/device-1", keys: { p256dh: "a", auth: "b" } }),
      unsubscribe: async () => true,
    };
    const fakeReg = {
      update: async () => {},
      pushManager: { getSubscription: async () => fakeSub, subscribe: async () => fakeSub },
    };
    Object.defineProperty(navigator, "serviceWorker", {
      value: { getRegistration: async () => fakeReg, addEventListener() {} },
      configurable: true,
    });
  }, [...keyBytes]);
  await page.route("**/api/push", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { publicKey: Buffer.from(keyBytes).toString("base64url") } });
    }
    const choices = route.request().postDataJSON()?.choices ?? null;
    return route.fulfill({ json: { choices, usual: { needs: true, finishes: true, quiet: false } } });
  });
  await page.reload();
  await page.getByText("The invented lantern song.").waitFor();
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("checkbox", { name: "Offer to read replies aloud" }).tap();
  await page.locator("#live-settings [data-slot=aloud-settings]").waitFor();
  await page.getByRole("checkbox", { name: "Quiet hours" }).tap();
  await page.locator("[data-slot=quiet-times]").waitFor();
  const fits = await page.locator("#live-settings").evaluate((el) => {
    const children = [...el.children].map((child) => child.getBoundingClientRect());
    const noOverlap = children.every((rect, i) => i === 0 || children[i - 1].bottom <= rect.top + 1);
    const buttonsFit = [...el.querySelectorAll(".chorale-aloud__button")].every((btn) => btn.scrollHeight <= btn.clientHeight + 1);
    return {
      noOverlap,
      buttonsFit,
      scrollable: el.scrollHeight >= el.clientHeight,
      sideways: el.scrollWidth > el.clientWidth,
      wide: document.documentElement.scrollWidth > innerWidth,
    };
  });
  assert.deepEqual(fits, { noOverlap: true, buttonsFit: true, scrollable: true, sideways: false, wide: false });
  const audit = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(audit.violations.map(({ id, nodes }) => [id, nodes[0].html.slice(0, 120)]), []);
  await page.evaluate(() => (window.violations = []));
  // Also assert every read-aloud button in the conversation fits its wrapped label at 320px/30px.
  await page.getByRole("button", { name: "Settings" }).tap();
  const readButtonsFit = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-slot=read-aloud-button]")]
        .map((btn) => ({ text: btn.textContent, scroll: btn.scrollHeight, client: btn.clientHeight }))
        .every((info) => info.scroll <= info.client + 1),
    );
  await page.getByRole("button", { name: "Read latest reply" }).waitFor();
  assert.equal(await readButtonsFit(), true, "Read latest reply / Read buttons clipped at 320px/30px");
  if (process.env.ALOUD_SHOTS) {
    await picture(page, `dist/aloud-idle-${process.env.WEB_BROWSER ?? "chromium"}.png`);
  }
  await page.getByRole("button", { name: "Read latest reply" }).tap();
  await page.getByRole("button", { name: "Stop reading" }).waitFor();
  assert.equal(await readButtonsFit(), true, "Stop reading / Stop buttons clipped at 320px/30px");
  if (process.env.ALOUD_SHOTS) {
    await picture(page, `dist/aloud-reading-${process.env.WEB_BROWSER ?? "chromium"}.png`);
  }
  await page.getByRole("button", { name: "Stop reading" }).tap();
  await close();
});

test("Stop reading stays stable with queued messages and 30px text at 320px", async () => {
  const { page, box, queue, close } = await openWithSpeech({ width: 320, height: 640, big: true });
  await page.getByRole("button", { name: "Settings" }).tap();
  await page.getByRole("checkbox", { name: "Offer to read replies aloud" }).tap();
  await page.getByRole("button", { name: "Settings" }).tap();
  set({ status: "working" });
  await box.fill("First waiting");
  await queue.tap();
  await page.getByText(/\d+ messages? waiting/).waitFor();
  await page.getByRole("button", { name: "Read latest reply" }).tap();
  const stop = page.getByRole("button", { name: "Stop reading" });
  await stop.waitFor();
  const layout = await page.evaluate(async () => {
    const findStop = () => [...document.querySelectorAll("[data-slot=read-aloud-button]")].find((el) => /Stop reading/.test(el.textContent));
    const samples = [];
    for (let i = 0; i < 6; i++) {
      await new Promise((done) => requestAnimationFrame(done));
      const p = document.querySelector("[role=status]");
      const btn = findStop();
      samples.push({
        nook: document.querySelector("[data-slot=nook]")?.getAttribute("data-placement") ?? null,
        statusWidth: p?.getBoundingClientRect().width ?? 0,
        btnY: btn?.getBoundingClientRect().y ?? 0,
      });
    }
    return samples;
  });
  assert.ok(layout.every((s) => s.statusWidth >= 140), `status squeezed: ${JSON.stringify(layout)}`);
  // Allow up to 2px for the button's 1px active press transition; nook oscillation jumps ~20px.
  assert.ok(layout.every((s) => s.nook === layout[0].nook && Math.abs(s.btnY - layout[0].btnY) <= 2), `layout oscillated: ${JSON.stringify(layout)}`);
  await stop.tap();
  await page.locator("details summary").tap();
  await page.getByRole("button", { name: "Remove: First waiting" }).tap();
  await page.getByRole("status").filter({ hasText: "Removed." }).waitFor();
  await close();
});

test("queue summary stays stable through a delayed POST with a poll arriving first and a wrapped draft", async () => {
  const { page, box, queue, says, close } = await open({ width: 320, big: true });
  set({ status: "working" });

  let holdPost = false;
  let postResponse = null;
  let releasePost = null;
  let postHeld = null;
  let resolvePostHeld = null;
  let waitPollCount = null;
  let resolvePoll = null;
  let pollSaw = 0;

  const withTimeout = (promise, label) => {
    let timer;
    return Promise.race([
      promise.finally(() => clearTimeout(timer)),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 9000))),
    ]);
  };
  const armDelayedPost = (expectWaiting) => {
    holdPost = true;
    postResponse = null;
    waitPollCount = expectWaiting;
    postHeld = withTimeout(new Promise((done) => (resolvePostHeld = done)), "delayed POST");
    const pollSeen = withTimeout(new Promise((done) => (resolvePoll = done)), `poll with ${expectWaiting} waiting`);
    return {
      postHeld,
      pollSeen,
      release: async () => {
        const fn = releasePost;
        releasePost = null;
        fn?.();
      },
    };
  };

  await page.route("**/api/talk/agents/t9", async (route) => {
    const req = route.request();
    if (req.method() === "POST" && holdPost) {
      holdPost = false;
      const body = await (await route.fetch()).text();
      postResponse = { status: 200, contentType: "application/json", body };
      resolvePostHeld?.();
      await new Promise((done) => (releasePost = done));
      await route.fulfill(postResponse);
      return;
    }
    if (req.method() === "GET" && waitPollCount !== null) {
      const response = await route.fetch();
      const body = await response.text();
      let waitingCount = -1;
      try {
        waitingCount = JSON.parse(body)?.queue?.waiting?.length ?? -1;
      } catch {}
      await route.fulfill({ response, body });
      if (waitingCount === waitPollCount) {
        pollSaw = waitingCount;
        waitPollCount = null;
        resolvePoll?.();
      }
      return;
    }
    await route.continue();
  });

  // Case 1: 0 messages waiting initially. A poll containing the in-flight message must not show the summary
  // above the still-wrapped draft before POST resolves.
  const first = armDelayedPost(1);
  await box.fill("Queued one");
  await queue.tap();
  await says("Queueing…");
  await first.postHeld;
  // Trigger a GET poll while POST is still held; wait until the poll actually returns the queued item.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await first.pollSeen;
  assert.equal(pollSaw, 1);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await page.locator("details summary").count(), 0, "summary appeared before POST resolved and cleared wrapped draft");
  assert.equal(await box.inputValue(), "Queued one", "draft cleared before POST resolved");

  await first.release();
  await says("Queued.");
  assert.equal(await box.inputValue(), "");
  await page.getByText("1 message waiting").waitFor();

  const summary1 = page.locator("details summary");
  const at1 = await summary1.boundingBox();
  await page.mouse.move(at1.x + 40, at1.y + 8);
  await page.mouse.down();
  await page.waitForTimeout(120);
  const now1 = await summary1.boundingBox();
  assert.equal(now1.y, at1.y, `case 1 summary shifted ${now1.y - at1.y}px`);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector("details")?.open === true);

  // Case 2: 1 message already waiting. Queue a wrapped 2nd draft, let poll return 2 waiting while POST is held,
  // press near the top of the summary, then let POST resolve mid-press and clear the draft.
  const second = armDelayedPost(2);
  await box.fill("Queued two");
  await queue.tap();
  await says("Queueing…");
  await second.postHeld;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await second.pollSeen;
  assert.equal(pollSaw, 2);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.equal(await summary1.textContent(), "1 message waiting", "in-flight second message showed before POST resolved");
  assert.equal(await box.inputValue(), "Queued two", "second draft cleared before POST resolved");

  // Close the list first so we test opening it with a press near its top edge.
  await summary1.tap();
  await page.waitForFunction(() => document.querySelector("details")?.open === false);
  const at2 = await summary1.boundingBox();
  await page.mouse.move(at2.x + 40, at2.y + 8);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await second.release();
  await says("Queued.");
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
  const now2 = await summary1.boundingBox();
  assert.equal(now2.y, at2.y, `case 2 summary shifted ${now2.y - at2.y}px during press`);
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector("details")?.open === true);
  await page.getByText("2 messages waiting").waitFor();

  // Clean up both waiting items.
  await page.getByRole("button", { name: "Remove: Queued two" }).tap();
  await says("Removed.");
  await page.getByRole("button", { name: "Remove: Queued one" }).tap();
  await says("Removed.");
  await close();
});

test("leaving and returning while queueing keeps waiting messages visible", async () => {
  const { page, box, queue, says, enter, close } = await open({ width: 320, big: true });
  set({ status: "working" });
  await box.fill("Older one");
  await queue.tap();
  await says("Queued.");
  await page.getByText("1 message waiting").waitFor();

  let release;
  const held = new Promise((done) => (release = done));
  let got;
  let timer;
  const posted = Promise.race([
    new Promise((done) => (got = done)).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("timed out waiting for delayed POST")), 9000))),
  ]);
  await page.route("**/api/talk/agents/t9", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    got();
    await held;
    await route.fulfill({ response });
  });

  await box.fill("Newer one");
  await queue.tap();
  await says("Queueing…");
  await posted;
  await page.getByRole("button", { name: "All singers" }).tap();
  await enter();

  const summary = page.locator("details summary");
  await summary.waitFor();
  assert.equal(await summary.textContent(), "2 messages waiting");
  assert.equal(await box.inputValue(), "Newer one");

  release();
  await says("Queued.");
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
  assert.equal(await summary.textContent(), "2 messages waiting");

  await summary.tap();
  await page.getByRole("button", { name: "Remove: Newer one" }).tap();
  await says("Removed.");
  await page.getByRole("button", { name: "Remove: Older one" }).tap();
  await says("Removed.");
  await close();
});

test("device type preserves the chosen size and the compact ledge expands for words", async () => {
  const { page, box, close } = await open({ width: 390, big: true });
  const ledge = page.locator(".message-box");
  const height = async () => (await ledge.boundingBox()).height;
  const empty = await height();
  await box.fill("A line for the choir");
  assert.ok(await height() > empty);
  await box.fill("");
  assert.equal(await height(), empty);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const follow = page.getByLabel("Follow device text size");
  if (await page.evaluate(() => CSS.supports("font", "-apple-system-body"))) {
    await follow.check();
    await page.waitForFunction(() => document.documentElement.hasAttribute("data-device-type"));
    assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /IBM Plex Mono/);
    await follow.uncheck();
    await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === "30px");
  } else assert.equal(await follow.count(), 0);
  await close();
});

test("rapid shortcuts and a tap share one send and its receipt stays on the button", async () => {
  set({ slow: 800 });
  const { page, box, send, says, close } = await open();
  await box.fill("Only once");
  await box.evaluate(el => {
    for (const metaKey of [true, false, true]) {
      const event = new KeyboardEvent("keydown", { key: "Enter", metaKey, ctrlKey: !metaKey, bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      if (!event.defaultPrevented) throw Error("shortcut inserted a newline");
    }
    el.form.requestSubmit();
  });
  await page.locator('button[data-delivery="pending"]').waitFor();
  await send.evaluate(el => el.click());
  await says("Sent.");
  await page.locator('button[data-delivery="sent"]').waitFor();
  await page.locator('[data-slot=nook][data-placement=compose]').waitFor();
  assert.equal(sent().length, 1);
  assert.equal(await box.inputValue(), "");
  await page.locator('button[data-delivery]').waitFor({ state: "detached" });
  assert.equal(sent().length, 1);
  await close();
});

test("one singer moves into the live turn and leaves the tools behind when done", async () => {
  const { page, close } = await open();
  const seat = page.locator('[data-slot=nook][data-stage=home]');
  await seat.waitFor();
  set({ status: "working" });
  await page.locator('.stream-work [data-action="reading"]').waitFor();
  const record = JSON.parse(line("assistant", "ignored"));
  record.message.content = [{ type: "tool_use", name: "Read", id: "sample", input: { file_path: "/hidden-example" } }];
  writeFileSync(words(session), JSON.stringify(record) + "\n", { flag: "a" });
  set({ status: "working" });
  const work = page.locator(".stream-work");
  await work.getByText("1 tool call").waitFor();
  assert.equal(await work.locator('[data-actor="working"][data-action="writing"]').count(), 1);
  assert.equal(await work.locator(".singer-label").count(), 0);
  assert.ok(await work.locator("canvas").evaluate(canvas => canvas.getBoundingClientRect().width >= 70));
  assert.equal(await page.getByText(/hidden-example/).count(), 0);
  await page.locator('[data-slot=nook][data-stage=working]').waitFor();
  set({ status: "done" });
  await seat.waitFor();
  assert.equal(await work.count(), 0);
  await close();
});

test("a delayed transcript write wakes the open conversation before the idle poll", async () => {
  const { page, close } = await open();
  await watching(page);
  assert.ok(asked.some(path => path.endsWith("/t9/events")));
  writeFileSync(words(session), line("assistant", "A line after the first look."), { flag: "a" });
  await page.getByText("A line after the first look.", { exact: false }).waitFor({ timeout: 2500 });
  await close();
});

test("a lost connection noticed before the tap keeps the draft through reconnect", async () => {
  const { page, box, send, saved, close } = await open();
  await watching(page);
  await box.fill("Still writing");
  await page.context().setOffline(true);
  await page.getByRole("alert").filter({ hasText: "Can’t reach the Mac" }).waitFor();
  assert.equal(await send.isDisabled(), true);
  await page.context().setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.getByRole("alert").waitFor({ state: "detached" });
  assert.deepEqual([sent(), await box.inputValue(), await saved()], [[], "Still writing", ["Still writing"]]);
  await close();
});
