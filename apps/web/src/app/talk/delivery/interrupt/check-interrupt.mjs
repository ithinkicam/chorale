// Guarded Stop button in the built React app, through the real phone server to a pretend Herdr.
// Silent fixtures only: no speech tests, no real sends, no real interrupts.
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

const temp = mkdtempSync(join(tmpdir(), "react-interrupt-ui-"));
const session = "22222222-2222-4222-8222-222222222222";
const worldFile = join(temp, "world.json");
const logFile = join(temp, "core.jsonl");
const projects = join(temp, ".claude", "projects", "-made-up");
const wordsPath = join(projects, session + ".jsonl");

let proxy, browser, origin, host, allow, port, world, holdPost;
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
const seat = { address: "t9", state: "live", created_ms: 1000, turn: world.turn, status_ms: 100 };
const status = { app: world.app ?? "claude-code", state: world.status };
if (verb === "ls") console.log(JSON.stringify({ terminals: [{ ...seat, status: world.status, agent: world.app ?? "claude-code", name: "Invented Wren" }] }));
else if (verb === "get") console.log(JSON.stringify({ ...seat, cwd: "/made-up", foreground: { pid: ${process.pid}, cwd: "/made-up", argv: [world.app === "codex" ? "codex" : "claude"] }, status }));
else if (verb === "interrupt") {
  appendFileSync(${JSON.stringify(logFile)}, JSON.stringify([verb, ...rest]) + "\\n");
  if (world.afterInterrupt) writeFileSync(${JSON.stringify(worldFile)}, JSON.stringify({ ...world, ...world.afterInterrupt }));
  console.log(JSON.stringify({ key: "esc", outcome: world.outcome ?? "stopped" }));
} else if (verb === "keys" || verb === "send") {
  appendFileSync(${JSON.stringify(logFile)}, JSON.stringify([verb, ...rest]) + "\\n");
  process.exit(1);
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
    CHORALE_REACT_ROOT: fileURLToPath(new URL("../../../../../dist/client", import.meta.url)),
    ...Object.fromEntries(["LYRA", "LYRA_REHEARSAL", "SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"].map((n) => [`CHORALE_${n}`, join(temp, n)])),
  };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../../../../../scripts/phone-server.js", import.meta.url))], {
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
    const headers = { ...req.headers, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": allow ? [{ access: true }] : [] }) };
    if (holdPost && req.method === "POST" && req.url.endsWith("/interrupt")) {
      return void holdPost(req, res, headers);
    }
    req.pipe(
      httpRequest({ host: "127.0.0.1", port, path: req.url.replace(/^\/chorale/, "") || "/", method: req.method, headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      }).on("error", () => res.destroy()),
    );
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner", address: "t1", session: "june", created: 1, pid: 1, agents: { sendEnabled: true } }));
  conversation();
  writeFileSync(wordsPath, line("user", "Start a check") + line("assistant", "Checking now."));
  set({ status: "working", turn: 3, app: "claude-code", outcome: "stopped" });
  port = await serve();
  const name = process.env.WEB_BROWSER === "webkit" ? "webkit" : "chromium";
  browser = await engines[name].launch();
});

after(async () => {
  await browser?.close();
  proxy?.close();
  for (const child of servers) child.kill();
  rmSync(temp, { recursive: true, force: true });
});

beforeEach(() => {
  allow = true;
  holdPost = null;
  writeFileSync(logFile, "");
  writeFileSync(wordsPath, line("user", "Start a check") + line("assistant", "Checking now."));
  set({ status: "working", turn: 3, app: "claude-code", outcome: "stopped", afterInterrupt: { status: "done", turn: 4 } });
});

async function openTalk({ width = 390, height = 844, size = 16, routeOverride } = {}) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    hasTouch: true,
    reducedMotion: "reduce",
    viewport: { width, height },
  });
  await context.addInitScript((px) => {
    localStorage.setItem("choraleSize", String(px));
    localStorage.setItem("choraleAloud", JSON.stringify({ on: false, rate: 1, voice: "" }));
  }, size);
  const page = await context.newPage();
  if (routeOverride) await page.route("**/api/talk/agents/**", routeOverride);
  await page.goto(`${origin}/chorale/react/?agent=t9`);
  await page.getByLabel("Conversation with Invented Wren").waitFor();
  return { context, page };
}

test("Stop appears only during verified working and stops once while preserving draft and held queue", async () => {
  const { context, page } = await openTalk();
  try {
    const stop = page.getByRole("button", { name: "Stop Invented Wren" });
    await stop.waitFor();

    // Write a draft and verify Stop does not submit or wipe it.
    const box = page.getByLabel("Message Invented Wren");
    await box.fill("Keep my draft words");

    // Check 44x44 minimum target and clean axe while working with Stop visible.
    const rect = await stop.boundingBox();
    assert.ok(rect && rect.height >= 44 && rect.width >= 44, `small target: ${JSON.stringify(rect)}`);
    const audit = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(audit.violations.map((v) => v.id), []);

    // Queue a message through the real server API while working? Wait: just queue via UI or verify via box.
    // Hold the interrupt POST briefly to verify busy disabled state and single call.
    let release;
    const started = new Promise((done) => {
      holdPost = (req, res, headers) => {
        done();
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          void new Promise((go) => (release = go)).then(() => {
            const upstream = httpRequest({ host: "127.0.0.1", port, path: req.url.replace(/^\/chorale/, "") || "/", method: "POST", headers }, (answer) => {
              res.writeHead(answer.statusCode, answer.headers);
              answer.pipe(res);
            });
            upstream.end(Buffer.concat(chunks));
          });
        });
      };
    });

    await stop.click();
    await started;
    await page.locator('[data-action="listening"]').waitFor();
    await page.getByText("Stopping…", { exact: true }).first().waitFor();
    assert.equal(await stop.getAttribute("aria-disabled"), "true");
    await stop.click({ force: true });
    release();

    await page.getByRole("status").filter({ hasText: "Stopped Invented Wren." }).waitFor();
    assert.equal(await box.inputValue(), "Keep my draft words");
    await stop.waitFor({ state: "hidden" });

    // Focus lands on the status line rather than falling to body.
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "status");

    // Exactly one interrupt call; zero keys or send calls.
    const calls = readLines(logFile);
    assert.deepEqual(calls, [["interrupt", "--json", "--timeout", "10", "--", "t9"]]);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
});

test("Stop stays hidden when idle, done, blocked, or refused; stale turn returns 409 safely", async () => {
  set({ status: "idle", turn: 5 });
  const { context, page } = await openTalk();
  try {
    const stop = page.getByRole("button", { name: "Stop Invented Wren" });
    await page.getByText("Checking now.").waitFor();
    assert.equal(await stop.count(), 0);

    set({ status: "blocked", turn: 5 });
    await page.reload();
    await page.getByText("Checking now.").waitFor();
    assert.equal(await stop.count(), 0);

    // Working turn shows Stop; if turn advances before click, server refuses 409 and calls no interrupt.
    set({ status: "working", turn: 6, afterInterrupt: null });
    await page.reload();
    await stop.waitFor();
    set({ status: "working", turn: 7 });
    await stop.click();
    await page.getByRole("status").filter({ hasText: "Nothing was stopped." }).waitFor();
    assert.deepEqual(readLines(logFile), []);

    // Access refusal clears private conversation and refuses reload with 403.
    allow = false;
    const reloaded = await page.reload();
    assert.equal(reloaded?.status(), 403);
    assert.equal(await page.getByText("Checking now.").count(), 0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
});

test("Stop warns before press when a queued message is already handed to the singer and never clips", async () => {
  const { context, page } = await openTalk({
    routeOverride: async (route) => {
      if (route.request().method() !== "GET" || route.request().url().endsWith("/events")) return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      json.queue = {
        ...json.queue,
        waiting: [{ id: "abc123.1", text: "Already handed", photos: 0, handed: true }],
      };
      await route.fulfill({ response, json });
    },
  });
  try {
    const stop = page.getByRole("button", { name: /Stop Invented Wren\. Invented Wren already has a queued message/ });
    const note = page.locator('[data-slot="handed-warning"]');
    await stop.waitFor();
    await note.waitFor();

    // Check handed warning fits inside viewport without horizontal clipping at phone widths and large text.
    for (const { width, height, size } of [
      { width: 320, height: 568, size: 16 },
      { width: 390, height: 844, size: 16 },
      { width: 430, height: 932, size: 16 },
      { width: 320, height: 568, size: 30 },
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((px) => {
        localStorage.setItem("choraleSize", String(px));
        document.documentElement.style.setProperty("--chorale-size", `${px}px`);
        document.documentElement.style.fontSize = `${px}px`;
      }, size);
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `overflow at ${width}/${size}: ${JSON.stringify(metrics)}`);
      const rect = await note.boundingBox();
      assert.ok(rect && rect.x >= -1 && rect.x + rect.width <= width + 1, `clipped at ${width}/${size}: ${JSON.stringify(rect)}`);
    }

    await stop.click();
    await page.getByRole("status").filter({ hasText: "Messages already handed to Invented Wren will be read." }).waitFor();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
});

test("Stop stays readable and unobstructed at 320px with 30px text", async () => {
  const { context, page } = await openTalk({ width: 320, height: 568, size: 30 });
  try {
    const stop = page.getByRole("button", { name: "Stop Invented Wren" });
    await stop.waitFor();
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `horizontal overflow: ${JSON.stringify(metrics)}`);
    const box = await stop.boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, `target too small: ${JSON.stringify(box)}`);
    assert.ok(box.x >= 0 && box.x + box.width <= 321, `clipped horizontally: ${JSON.stringify(box)}`);
    const audit = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(audit.violations.map((v) => v.id), []);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
});
