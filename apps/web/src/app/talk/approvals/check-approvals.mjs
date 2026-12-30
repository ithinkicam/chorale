// Approvals and usage stops in the built React app, through the real phone server to a pretend Herdr.
// Silent fixtures only: no speech tests, no real sends, no real approvals.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import * as engines from "playwright";

const temp = mkdtempSync(join(tmpdir(), "react-approvals-"));
const session = "11111111-1111-4111-8111-111111111111";
const worldFile = join(temp, "world.json");
const sentFile = join(temp, "sent.jsonl");
const keysFile = join(temp, "keys.jsonl");
const projects = join(temp, ".claude", "projects", "-made-up");
const wordsPath = join(projects, session + ".jsonl");

const PROMPT_SCREEN = [
  "Run the invented check in /made-up?",
  "❯ 1. Yes",
  "  2. Yes, and always allow invented checks",
  "  3. No",
].join("\n");

const UNREADABLE_SCREEN = "Waiting on an unfamiliar terminal dialog with no list.";

let proxy, browser, origin, host, allow, lose, asked, port, world;
const servers = [];
const set = (extra) => writeFileSync(worldFile, JSON.stringify((world = { ...world, ...extra })));
const readLines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const line = (type, text) =>
  JSON.stringify({
    type,
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    sessionId: session,
    message: { role: type, content: type === "user" ? text : [{ type: "text", text }], ...(type === "assistant" && { stop_reason: "end_turn" }) },
  }) + "\n";
const stopLine = (text) =>
  JSON.stringify({
    type: "assistant",
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    sessionId: session,
    isApiErrorMessage: true,
    error: "rate_limit",
    message: { role: "assistant", content: [{ type: "text", text }], stop_reason: "stop_sequence" },
  }) + "\n";
const conversation = () =>
  writeFileSync(
    join(temp, ".claude", "sessions", process.pid + ".json"),
    JSON.stringify({
      pid: process.pid,
      sessionId: session,
      cwd: "/made-up",
      procStart: execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], { env: { TZ: "UTC" } }).toString().trim(),
    }),
  );

const core = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const world = JSON.parse(readFileSync(${JSON.stringify(worldFile)}, "utf8"));
const [verb, ...rest] = process.argv.slice(2);
const seat = { address: "t9", state: "live", created_ms: 1000, turn: world.turn, status_ms: world.since };
const status = { app: "claude-code", state: world.status, ...(world.statusMsg ? { msg: world.statusMsg, kind: "permission" } : {}) };
if (verb === "ls") console.log(JSON.stringify({ terminals: [{ ...seat, status: world.status, agent: "claude-code", name: "Invented Wren" }] }));
else if (verb === "get") console.log(JSON.stringify({ ...seat, cwd: "/made-up", foreground: { pid: ${process.pid}, cwd: "/made-up", argv: ["claude"] }, status }));
else if (verb === "read") console.log(JSON.stringify({ text: world.screen ?? "" }));
else if (verb === "keys") {
  appendFileSync(${JSON.stringify(keysFile)}, JSON.stringify(rest) + "\\n");
  if (world.failKeys) process.exit(1);
  if (world.afterKeys) writeFileSync(${JSON.stringify(worldFile)}, JSON.stringify({ ...world, ...world.afterKeys }));
  console.log(JSON.stringify({ ok: true }));
} else if (verb === "send") {
  if (world.failSend) process.exit(1);
  appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify(rest) + "\\n");
  appendFileSync(world.path, JSON.stringify({ type: "user", uuid: require("node:crypto").randomUUID(), timestamp: new Date().toISOString(), message: { role: "user", content: rest.at(-1) } }) + "\\n");
  console.log(JSON.stringify({ started: true, turn: world.turn, status: world.status }));
} else process.exit(1);
`;

const usageDir = join(temp, "usage");
async function serve() {
  const env = {
    HOME: temp,
    PATH: "/usr/bin:/bin",
    CHORALE_PIN: join(temp, "pin.json"),
    CHORALE_PORT: "0",
    CHORALE_REQUIRE_GRANT: "1",
    CHORALE_REACT_ENABLED: "1",
    CHORALE_REACT_SEND: "1",
    CHORALE_USAGE: usageDir,
    CHORALE_REACT_ROOT: fileURLToPath(new URL("../../../../dist/client", import.meta.url)),
    ...Object.fromEntries(["SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"].map((n) => [`CHORALE_${n}`, join(temp, n)])),
  };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../../../../scripts/phone-server.js", import.meta.url))], {
    env,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  servers.push(child);
  return (await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]))[0];
}

before(async () => {
  mkdirSync(join(temp, ".config", "herdr-app"), { recursive: true });
  writeFileSync(
    join(temp, ".config", "herdr-app", "shared.json"),
    JSON.stringify({
      "chorale-dev.singers": {
        version: 1,
        seats: { t9: { name: "Invented Wren", app: "claude-code", face: { skin: 2, hair: 1, style: 0, glasses: false, beard: false, moustache: false } } },
      },
    }),
  );
  mkdirSync(usageDir);
  for (const plan of ["codex", "antigravity"])
    writeFileSync(join(usageDir, plan + ".json"), JSON.stringify({ limits: [{ name: "Week", used: 10, resetsAt: null, minutes: 10080, at: Date.now() }] }));
  for (const folder of [join(temp, ".local", "bin"), join(temp, ".claude", "sessions"), projects]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(temp, ".local", "bin", "herdr-core"), core, { mode: 0o755 });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", join(temp, "key.pem"), "-out", join(temp, "cert.pem")], { stdio: "ignore" });
  proxy = createServer({ key: readFileSync(join(temp, "key.pem")), cert: readFileSync(join(temp, "cert.pem")) }, (req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const headers = { ...req.headers, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": allow ? [{ access: true }] : [] }) };
    req.pipe(
      httpRequest({ host: "127.0.0.1", port, path: req.url.replace(/^\/chorale/, "") || "/", method: req.method, headers }, (answer) => {
        if (lose && req.method === "POST") return void (answer.resume(), res.destroy());
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      }).on("error", () => res.destroy()),
    );
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner", agents: { sendEnabled: true, approvals: true } }));
  port = await serve();
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});

beforeEach(() => {
  allow = true;
  lose = false;
  asked = [];
  writeFileSync(sentFile, "");
  writeFileSync(keysFile, "");
  writeFileSync(wordsPath, line("user", "Which song is first?") + line("assistant", "The invented lantern song."));
  conversation();
  world = {};
  set({ status: "blocked", statusMsg: "needs permission to run check", turn: 3, since: Date.now() - 60000, path: wordsPath, screen: PROMPT_SCREEN });
});

after(async () => {
  await browser?.close();
  servers.forEach((c) => c.kill());
  proxy?.close();
  rmSync(temp, { recursive: true, force: true });
});

async function open({ width = 390, height = 740, size = 16, routeOverride } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: "reduce" });
  await context.addInitScript((px) => {
    localStorage.setItem("choraleSize", String(px));
    localStorage.setItem("choraleAloud", JSON.stringify({ on: false, rate: 1, voice: "" }));
  }, size);
  const page = await context.newPage();
  if (routeOverride) await page.route("**/api/talk/agents/**", routeOverride);
  await page.goto(`${origin}/chorale/react/?agent=t9`);
  return { context, page, close: () => context.close() };
}

test("approval card settles before enabling, marks lasting choices, keeps draft, restores focus, and answers once", async () => {
  let holdGet = false;
  let releaseGet = () => {};
  const gate = new Promise((done) => (releaseGet = done));
  const { page, close } = await open({
    routeOverride: async (route) => {
      if (holdGet && route.request().method() === "GET") await gate;
      return route.continue();
    },
  });
  const card = page.getByRole("region", { name: "Request from Invented Wren" });
  await card.waitFor();
  assert.match(await card.textContent(), /Needs permission to run check/);
  assert.match(await card.textContent(), /Part of this request may be off the screen/);
  assert.match(await card.textContent(), /Lasts beyond this request/);

  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  await box.fill("Draft stays safe");
  await box.blur();

  const yes = card.getByRole("button", { name: /^Yes$/ });
  assert.equal(await yes.getAttribute("aria-disabled"), "true", "disabled during 1000ms settle window");
  await page.waitForTimeout(1050);
  assert.notEqual(await yes.getAttribute("aria-disabled"), "true");

  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id), []);

  // Hold the follow-up GET so we verify the fallback does not flash before the fresh poll lands.
  set({ afterKeys: { status: "idle", screen: "" } });
  holdGet = true;
  await yes.click();
  await page.getByRole("status").filter({ hasText: /Answered “Yes”\. Invented Wren has moved on\./ }).waitFor();
  assert.equal(await page.locator("summary", { hasText: "Invented Wren is waiting" }).count(), 0, "fallback must not flash while settling");
  holdGet = false;
  releaseGet();
  assert.equal(readLines(keysFile).length, 1);
  assert.equal(await box.inputValue(), "Draft stays safe");
  assert.equal(await card.count(), 0);
  const activeInfo = await page.evaluate(() => ({ tag: document.activeElement?.tagName, role: document.activeElement?.getAttribute("role"), text: document.activeElement?.textContent?.slice(0, 60) }));
  assert.equal(activeInfo.role, "status", JSON.stringify(activeInfo));
  await close();
});

test("stale 409 and lost answer keep draft and never retry automatically", async () => {
  const { page, close } = await open();
  const card = page.getByRole("region", { name: "Request from Invented Wren" });
  await card.waitFor();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  await box.fill("Keep me");
  await box.blur();
  await page.waitForTimeout(1050);

  // Change screen before click so real server returns 409.
  set({ screen: PROMPT_SCREEN.replace("Run the invented check", "Run a DIFFERENT check") });
  await card.getByRole("button", { name: /^No$/ }).click();
  await page.getByRole("status").filter({ hasText: /Nothing was pressed/ }).waitFor();
  assert.equal(readLines(keysFile).length, 0);
  assert.equal(await box.inputValue(), "Keep me");

  // Wait for refreshed prompt and drop POST response so outcome is uncertain.
  await page.getByText("Run a DIFFERENT check").waitFor();
  await page.waitForTimeout(1050);
  let appPosts = 0;
  await page.route("**/api/talk/agents/**", (route) => {
    if (route.request().method() === "POST") appPosts++;
    return route.continue();
  });
  lose = true;
  await card.getByRole("button", { name: /^Yes$/ }).click();
  await page.getByRole("status").filter({ hasText: /Can’t confirm the answer/ }).waitFor();
  await page.waitForTimeout(500);
  // App issues exactly one POST (no TanStack Query retry); even if HTTP keep-alive resends on socket reset, Herdr receives one key press.
  assert.equal(appPosts, 1, "app makes no silent retry after lost response");
  assert.equal(readLines(keysFile).length, 1, "server guard allows at most one key press");
  assert.equal(await box.inputValue(), "Keep me");
  await close();
});

test("unreadable, already-answered, generic blocked, remote, and offline states show safe non-clickable UI", async () => {
  // Unreadable screen -> explicit reason guidance, no buttons.
  set({ screen: UNREADABLE_SCREEN });
  let run = await open();
  await run.page.getByText(/Couldn’t read a selectable list of choices/).waitFor();
  assert.equal(await run.page.getByRole("region", { name: "Request from Invented Wren" }).getByRole("button").count(), 0);
  await run.close();

  // Question kind -> explicit question reason at 320px/30px, axe clean.
  run = await open({
    width: 320,
    height: 640,
    size: 30,
    routeOverride: async (route) =>
      route.fulfill({
        json: {
          name: "Invented Wren",
          status: "blocked",
          transcript: true,
          face: null,
          turns: [{ id: "1", by: "Invented Wren", text: "Quick question" }],
          key: "k",
          draftKey: session,
          canSend: false,
          canQueue: false,
          readOnly: false,
          terminalOnly: false,
          stopped: false,
          queue: null,
          request: { id: "c".repeat(32), heading: "Choose option", text: "Which one?", cut: false, choices: [], reason: "question" },
        },
      }),
  });
  await run.page.getByText(/This is a question prompt, not a permission request\./).waitFor();
  assert.equal(await run.page.getByRole("region", { name: "Request from Invented Wren" }).getByRole("button").count(), 0);
  assert.deepEqual((await new AxeBuilder({ page: run.page }).analyze()).violations.map((v) => v.id), []);
  await run.close();

  // Read-only (Antigravity-style) local agent has no message box yet can still answer a request.
  let readOnlyAnswered = false;
  run = await open({
    routeOverride: async (route) => {
      if (route.request().method() === "POST") {
        readOnlyAnswered = true;
        return route.fulfill({ json: { ok: true, outcome: "moved" } });
      }
      return route.fulfill({
        json: {
          name: "Invented Jay",
          status: readOnlyAnswered ? "idle" : "blocked",
          transcript: true,
          face: null,
          turns: [{ id: "1", by: "Invented Jay", text: "Need approval" }],
          key: "k",
          draftKey: session,
          canSend: false,
          canQueue: false,
          readOnly: true,
          terminalOnly: false,
          stopped: false,
          queue: null,
          request: readOnlyAnswered
            ? undefined
            : { id: "d".repeat(32), heading: "Run check", text: "Allow check?", cut: false, choices: ["Yes", "Allow for this project", "No"] },
        },
      });
    },
  });
  const roCard = run.page.getByRole("region", { name: "Request from Invented Jay" });
  await roCard.waitFor();
  assert.equal(await run.page.getByRole("textbox").count(), 0, "read-only agent has no message box");
  assert.match(await run.page.locator("form [role='status']").textContent(), /still answer the request above/i);
  assert.match(await roCard.getByRole("button", { name: /Allow for this project/ }).textContent(), /Lasts beyond this request/);
  await run.page.waitForTimeout(1050);
  await roCard.getByRole("button", { name: /^Yes$/ }).click();
  await run.page.locator("form [role='status']").filter({ hasText: /Answered “Yes”\. Invented Jay has moved on\./ }).waitFor();
  assert.equal(readOnlyAnswered, true);
  await run.close();

  // No-transcript local agent (e.g. first-run folder trust) can still answer its prompt.
  let trustAnswered = false;
  run = await open({
    routeOverride: async (route) => {
      if (route.request().method() === "POST") {
        trustAnswered = true;
        return route.fulfill({ json: { ok: true, outcome: "moved" } });
      }
      return route.fulfill({
        json: {
          name: "Invented Lark",
          status: trustAnswered ? "idle" : "blocked",
          transcript: false,
          face: null,
          turns: [],
          key: "k",
          draftKey: null,
          canSend: false,
          canQueue: false,
          readOnly: false,
          terminalOnly: false,
          stopped: false,
          queue: null,
          request: trustAnswered
            ? undefined
            : { id: "e".repeat(32), heading: "Trust this folder", text: "Trust /made-up?", cut: false, choices: ["No, exit", "Yes, I trust this folder"] },
        },
      });
    },
  });
  const trustCard = run.page.getByRole("region", { name: "Request from Invented Lark" });
  await trustCard.waitFor();
  assert.equal(await run.page.getByRole("textbox").count(), 0, "no-transcript agent has no message box");
  assert.match(await run.page.locator("form [role='status']").textContent(), /still answer the request above/i);
  await run.page.waitForTimeout(1050);
  await trustCard.getByRole("button", { name: "No, exit" }).click();
  await run.page.locator("form [role='status']").filter({ hasText: /Answered “No, exit”\. Invented Lark has moved on\./ }).waitFor();
  assert.equal(trustAnswered, true);
  await run.close();

  // A lost answer notice on a read-only singer clears when the singer moves on and pauses for a new request.
  let roPhase = "first";
  run = await open({
    routeOverride: async (route) => {
      if (route.request().method() === "POST") {
        roPhase = "working";
        return route.abort("failed");
      }
      const next = roPhase === "second";
      return route.fulfill({
        json: {
          name: "Invented Jay",
          status: roPhase === "working" ? "working" : "blocked",
          transcript: true,
          face: null,
          turns: [{ id: "1", by: "Invented Jay", text: "Checking" }],
          key: "k",
          draftKey: session,
          canSend: false,
          canQueue: false,
          readOnly: true,
          terminalOnly: false,
          stopped: false,
          queue: null,
          request:
            roPhase === "working"
              ? undefined
              : {
                  id: (next ? "f" : "d").repeat(32),
                  heading: next ? "Second check" : "First check",
                  text: next ? "Allow second?" : "Allow first?",
                  cut: false,
                  choices: ["Yes", "No"],
                },
        },
      });
    },
  });
  await run.page.getByRole("region", { name: "Request from Invented Jay" }).waitFor();
  await run.page.waitForTimeout(1050);
  await run.page.getByRole("button", { name: /^Yes$/ }).click();
  await run.page.locator("form [role='status']").filter({ hasText: /Can’t confirm the answer/ }).waitFor();
  roPhase = "second";
  await run.page.getByText("Second check").waitFor();
  await run.page.locator("form [role='status']").filter({ hasText: /still answer the request above/i }).waitFor();
  await run.close();

  // Remote / terminalOnly -> no card, no Send anyway.
  run = await open({
    routeOverride: async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: {
            name: "Remote Finch",
            status: "blocked",
            transcript: false,
            face: null,
            turns: [],
            key: "k",
            draftKey: null,
            canSend: false,
            canQueue: false,
            readOnly: false,
            terminalOnly: true,
            stopped: false,
            queue: null,
            request: { id: "a".repeat(32), heading: "Hidden", text: "Should not show", cut: false, choices: ["Yes"] },
          },
        });
      }
      return route.abort();
    },
  });
  await run.page.getByText("Remote Finch can only be answered in the terminal.").waitFor();
  assert.equal(await run.page.getByRole("region", { name: /Request from/ }).count(), 0);
  await run.close();

  // Generic blocked without request -> collapsible attention panel.
  run = await open({
    routeOverride: async (route) =>
      route.fulfill({
        json: {
          name: "Invented Wren",
          status: "blocked",
          transcript: true,
          face: null,
          turns: [{ id: "1", by: "Invented Wren", text: "Hi" }],
          key: "k",
          draftKey: session,
          canSend: false,
          canQueue: false,
          readOnly: false,
          terminalOnly: false,
          stopped: false,
          queue: null,
        },
      }),
  });
  await run.page.locator("summary", { hasText: "Invented Wren is waiting" }).waitFor();
  assert.deepEqual((await new AxeBuilder({ page: run.page }).analyze()).violations.map((v) => v.id), [], "fallback details must pass axe");
  await run.close();

  // Offline after load -> stale request card disappears.
  let failGet = false;
  set({ screen: PROMPT_SCREEN });
  run = await open({
    routeOverride: async (route) => {
      if (failGet && route.request().method() === "GET") return route.abort("failed");
      return route.continue();
    },
  });
  await run.page.getByRole("region", { name: "Request from Invented Wren" }).waitFor();
  failGet = true;
  await run.page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await run.page.waitForFunction(() => !document.querySelector("[aria-label='Request from Invented Wren']"), null, { timeout: 6000 });
  await run.close();
});

test("usage stop renders status notice and Send anyway respects draft safety and 320px/30px layout", async () => {
  const future = new Date(Date.now() + 2 * 3600000);
  const reset = future.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  writeFileSync(wordsPath, line("user", "Start work") + stopLine(`Claude AI usage limit reached. Try again at ${reset}.`));
  set({ status: "error", statusMsg: "", screen: "" });

  const { page, close } = await open({ width: 320, height: 640, size: 30 });
  await page.getByRole("status").filter({ hasText: /out of Claude Code usage/ }).waitFor();
  const anyway = page.getByRole("button", { name: "Send anyway" });
  await anyway.waitFor();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  await box.fill("Override stop draft");
  await box.blur();

  const layout = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "Send anyway");
    return {
      wide: document.documentElement.scrollWidth > window.innerWidth,
      fits: buttons.every((b) => b.scrollHeight <= b.clientHeight + 1),
    };
  });
  assert.deepEqual(layout, { wide: false, fits: true });

  // Server failure before sending keeps draft and leaves Send anyway available for retry.
  set({ failSend: true });
  await anyway.click();
  await page.getByRole("status").filter({ hasText: /Send not confirmed/ }).waitFor();
  assert.equal(await box.inputValue(), "Override stop draft");
  assert.equal(readLines(sentFile).length, 0);

  // Confirmed Send anyway clears draft and sends through real server.
  set({ failSend: false });
  await anyway.click();
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "", null, { timeout: 5000 });
  assert.equal(readLines(sentFile).length, 1);
  await close();
});

test("lost Send anyway response keeps draft and removes Send anyway once poll shows message landed", async () => {
  const future = new Date(Date.now() + 2 * 3600000);
  const reset = future.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  writeFileSync(wordsPath, line("user", "Start work") + stopLine(`Claude AI usage limit reached. Try again at ${reset}.`));
  set({ status: "error", statusMsg: "", screen: "", failSend: false });

  const { page, close } = await open({ width: 320, height: 640, size: 16 });
  const anyway = page.getByRole("button", { name: "Send anyway" });
  await anyway.waitFor();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  await box.fill("Dropped reply draft");
  await box.blur();

  lose = true;
  await anyway.click();
  await page.getByRole("status").filter({ hasText: /Send not confirmed/ }).waitFor();
  assert.equal(await box.inputValue(), "Dropped reply draft");
  assert.equal(readLines(sentFile).length, 1);
  await anyway.waitFor({ state: "detached", timeout: 5000 });
  await close();
});

test("approval card fits at 320px width with 30px text without sideways scroll or spilled button text", async () => {
  set({ screen: PROMPT_SCREEN });
  const { page, close } = await open({ width: 320, height: 640, size: 30 });
  const card = page.getByRole("region", { name: "Request from Invented Wren" });
  await card.waitFor();
  const layout = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("[aria-label='Request from Invented Wren'] button")];
    return {
      wide: document.documentElement.scrollWidth > window.innerWidth,
      buttonCount: buttons.length,
      fits: buttons.every((b) => b.scrollHeight <= b.clientHeight + 1),
    };
  });
  assert.deepEqual(layout, { wide: false, buttonCount: 3, fits: true });
  await close();
});

test("lost ordinary send warning survives a permission pause and stays visible when idle returns", async () => {
  set({ status: "idle", statusMsg: "", screen: "" });
  const { page, close } = await open();
  const box = page.getByRole("textbox", { name: "Message Invented Wren" });
  await box.waitFor();
  await box.fill("Do this once");
  await box.blur();

  const statusLine = page.locator("form [role='status']");
  // It never reaches the Mac. One that did is found out and said to be sent.
  await page.route((url) => url.pathname.endsWith("/agents/t9"), (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await page.getByRole("button", { name: "Send to Invented Wren" }).click();
  await statusLine.filter({ hasText: /Send not confirmed/ }).waitFor();
  assert.equal(readLines(sentFile).length, 0);

  set({ status: "blocked", statusMsg: "needs permission to run check", screen: PROMPT_SCREEN });
  await page.getByRole("region", { name: "Request from Invented Wren" }).waitFor();
  assert.match(await statusLine.textContent(), /Send not confirmed/);

  set({ status: "idle", statusMsg: "", screen: "" });
  await page.getByRole("region", { name: "Request from Invented Wren" }).waitFor({ state: "detached" });
  assert.match(await statusLine.textContent(), /Send not confirmed/);
  assert.equal(await box.inputValue(), "Do this once");
  await close();
});
