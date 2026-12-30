// Headless Playwright + axe check for talk-mode photo attachments and guarded transcript photos.
// Runs under Chromium (default) or WebKit via WEB_BROWSER=webkit at 320px and 390px.
// Uses a temporary HOME, fake herdr-core, and real phone-server.js image serving so nothing live is touched.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium, webkit } from "playwright";

const browserName = process.env.WEB_BROWSER ?? "chromium";
const engines = { chromium, webkit };
if (!engines[browserName]) throw new Error(`Unsupported WEB_BROWSER: ${browserName}`);

const temp = mkdtempSync(join(tmpdir(), "react-photos-"));
const session = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const larkSession = "33333333-3333-4333-8333-333333333333";
const worldFile = join(temp, "world.json");
const sentFile = join(temp, "sent.jsonl");
const projects = join(temp, ".claude", "projects", "-made-up");
const larkProjects = join(temp, ".claude", "projects", "-other");
const words = (id, dir = projects) => join(dir, id + ".jsonl");
const wrenPic = join(temp, "chorale-images", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png");
const larkPic = join(temp, "chorale-images", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png");
const imageIdOf = (path) => createHash("sha256").update(path).digest("hex").slice(0, 32);
const wrenPicId = imageIdOf(wrenPic);
const larkPicId = imageIdOf(larkPic);
const shotsDir = "/tmp/chorale-photos-check";

let proxy, browser, origin, host, port, world;
let allow = true;
const servers = [];

const set = (extra) => writeFileSync(worldFile, JSON.stringify((world = { ...world, ...extra })));
const sent = () =>
  existsSync(sentFile)
    ? readFileSync(sentFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
    : [];
const line = (type, text, sessionId = session) =>
  JSON.stringify({
    type,
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    sessionId,
    message: {
      role: type,
      content: type === "user" ? text : [{ type: "text", text }],
      ...(type === "assistant" && { stop_reason: "end_turn" }),
    },
  }) + "\n";

const procStart = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], { env: { TZ: "UTC" } }).toString().trim();
const conversation = (id, cwd = "/made-up", pid = process.pid) =>
  writeFileSync(
    join(temp, ".claude", "sessions", pid + ".json"),
    JSON.stringify({ pid, sessionId: id, cwd, procStart }),
  );

// Valid 1x1 PNG fixture encoded inline so zero external image files are needed.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const core = `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const world = JSON.parse(readFileSync(${JSON.stringify(worldFile)}, "utf8"));
const [verb, ...rest] = process.argv.slice(2);
const seat9 = { address: "t9", state: "live", created_ms: 1000, turn: world.turn, status_ms: world.since };
const seat10 = { address: "t10", state: "live", created_ms: 1000, turn: 1, status_ms: world.since };
if (verb === "ls") {
  console.log(JSON.stringify({
    terminals: [
      { ...seat9, status: world.status, agent: "claude-code", name: "Invented Wren" },
      { ...seat10, status: "idle", agent: "claude-code", name: "Invented Lark" },
    ],
  }));
} else if (verb === "get") {
  const isTen = rest[0] === "t10";
  const seat = isTen ? seat10 : seat9;
  const cwd = isTen ? "/other" : "/made-up";
  console.log(JSON.stringify({
    ...seat,
    cwd,
    foreground: { pid: ${process.pid}, cwd, argv: ["claude"] },
    status: { app: "claude-code", state: isTen ? "idle" : world.status },
  }));
} else if (verb === "send") {
  appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify(rest) + "\\n");
  appendFileSync(world.path, JSON.stringify({ type: "user", uuid: require("node:crypto").randomUUID(), timestamp: new Date().toISOString(), message: { role: "user", content: rest.at(-1) } }) + "\\n");
  console.log(JSON.stringify({ started: true, turn: world.turn, status: world.status }));
} else process.exit(1);
`;

const snapshotHelper = `#!${process.execPath}
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const out = path.join(${JSON.stringify(temp)}, "chorale-images", crypto.randomUUID() + ".png");
fs.writeFileSync(out, Buffer.from(${JSON.stringify(TINY_PNG.toString("base64"))}, "base64"));
console.log(out);
`;

before(async () => {
  mkdirSync(shotsDir, { recursive: true });
  mkdirSync(join(temp, ".config", "herdr-app", "mods", "chorale-composer"), { recursive: true });
  writeFileSync(
    join(temp, ".config", "herdr-app", "shared.json"),
    JSON.stringify({
      "chorale-dev.singers": {
        version: 1,
        seats: {
          t9: { name: "Invented Wren", app: "claude-code", face: { skin: 2, hair: 1, style: 0, glasses: false, beard: false, moustache: false } },
          t10: { name: "Invented Lark", app: "claude-code", face: { skin: 4, hair: 2, style: 1, glasses: true, beard: false, moustache: false } },
        },
      },
    }),
  );
  writeFileSync(join(temp, ".config", "herdr-app", "mods", "chorale-composer", "snapshot"), snapshotHelper, { mode: 0o755 });
  for (const folder of [join(temp, ".local", "bin"), join(temp, ".claude", "sessions"), projects, larkProjects, join(temp, "chorale-images")]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(wrenPic, TINY_PNG);
  writeFileSync(larkPic, TINY_PNG);
  writeFileSync(join(temp, ".local", "bin", "herdr-core"), core, { mode: 0o755 });
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", join(temp, "key.pem"), "-out", join(temp, "cert.pem")],
    { stdio: "ignore" },
  );
  proxy = createServer({ key: readFileSync(join(temp, "key.pem")), cert: readFileSync(join(temp, "cert.pem")) }, (req, res) => {
    const headers = {
      ...req.headers,
      "tailscale-user-login": allow ? "owner" : "someone-else",
      "tailscale-app-capabilities": JSON.stringify(allow ? { "chorale.local/cap/access": [{ access: true }] } : {}),
    };
    req.pipe(
      request({ host: "127.0.0.1", port, path: req.url.replace(/^\/chorale/, "") || "/", method: req.method, headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      }).on("error", () => res.destroy()),
    );
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner", agents: { sendEnabled: true } }));

  // Plans already read, so the server never starts a real program to ask.
  mkdirSync(join(temp, "usage"));
  for (const plan of ["codex", "antigravity"])
    writeFileSync(join(temp, "usage", plan + ".json"), JSON.stringify({ limits: [{ name: "Week", used: 10, resetsAt: null, minutes: 10080, at: Date.now() }] }));
  const env = {
    HOME: temp,
    CHORALE_USAGE: join(temp, "usage"),
    PATH: "/usr/bin:/bin",
    CHORALE_PIN: join(temp, "pin.json"),
    CHORALE_PORT: "0",
    CHORALE_REQUIRE_GRANT: "1",
    CHORALE_REACT_ENABLED: "1",
    CHORALE_REACT_SEND: "1",
    CHORALE_REACT_ROOT: fileURLToPath(new URL("../../../../dist/client", import.meta.url)),
    ...Object.fromEntries(
      ["LYRA", "LYRA_REHEARSAL", "SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"].map((name) => [`CHORALE_${name}`, join(temp, name)]),
    ),
  };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../../../../scripts/phone-server.js", import.meta.url))], {
    env,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  servers.push(child);
  port = (await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]))[0];
  browser = await engines[browserName].launch({ headless: true });
});

beforeEach(() => {
  allow = true;
  writeFileSync(sentFile, "");
  writeFileSync(
    words(session),
    line("user", `Please view the attached local image:\n${wrenPic}`) +
      line("assistant", "The invented lantern song."),
  );
  writeFileSync(words(other), line("user", "Fresh session?") + line("assistant", "Yes, new room."), );
  writeFileSync(
    words(larkSession, larkProjects),
    line("user", `Please view the attached local image:\n${larkPic}`, larkSession) +
      line("assistant", "Lark notes ready.", larkSession),
  );
  conversation(session, "/made-up", process.pid);
  world = {};
  set({ status: "idle", turn: 3, since: Date.now() - 60000, path: words(session) });
});

after(async () => {
  await browser?.close();
  servers.forEach((child) => child.kill());
  proxy?.close();
  rmSync(temp, { recursive: true, force: true });
});

/** WebKit's screenshots add an inline style the page refuses. Assert clean before, clear only after. */
async function picture(page, name) {
  assert.deepEqual(await page.evaluate(() => window.violations), []);
  await page.screenshot({ path: join(shotsDir, name) });
  await page.evaluate(() => (window.violations = []));
}

/** The way into a conversation: a button in the read-only look, and the row beside the portrait where it can be answered. */
const singerIn = (page, name = "Invented Wren") => page.getByRole("button", { name: new RegExp("^" + name) }).or(page.getByRole("link", { name: new RegExp("^" + name + "(?!’)") }));
async function open(width, path = "?talk=true", singer = "Invented Wren", waitForText = "The invented lantern song.") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 740 }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await page.goto(`${origin}/chorale/react/${path}`);
  await singerIn(page, singer).tap();
  await page.getByText(waitForText).waitFor();
  return {
    page,
    box: page.getByRole("textbox", { name: /Message / }),
    input: page.locator("[data-slot='photo-input']"),
    tray: page.locator("[data-slot='photo-tray']"),
    transcriptPhotos: page.locator("[data-slot='transcript-photos']"),
    send: page.getByRole("button", { name: /Send to / }),
    queue: page.getByRole("button", { name: /Queue for / }),
    says: (text) => page.getByRole("status").filter({ hasText: text }).waitFor(),
    async close() {
      assert.deepEqual([errors, await page.evaluate(() => window.violations)], [[], []]);
      await context.close();
    },
  };
}

/** A busy picture as large as a phone camera's, which a flat one would not be. */
const camera = (page, wide, tall) => page.evaluate(([wide, tall]) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: wide, height: tall });
  const context = canvas.getContext("2d"), picture = context.createImageData(wide, tall);
  for (let i = 0, seed = 7; i < picture.data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    picture.data[i] = i % 4 === 3 ? 255 : ((i / 4 / wide) & 255) * 0.5 + ((seed >> 16) & 127);
  }
  context.putImageData(picture, 0, 0);
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
}, [wide, tall]).then((text) => Buffer.from(text, "base64"));

test(`[${browserName}] a photo as large as a camera's opens, recovers from a dropped connection, and can be sent`, async () => {
  const { page, input, tray, transcriptPhotos, send, says, close } = await open(320);
  await page.evaluate(() => (document.documentElement.style.fontSize = "30px"));
  const large = await camera(page, 2048, 1536);
  assert.ok(large.length > 1_000_000, `${large.length} bytes`);
  let small = 0, asked = 0, down = true;
  await page.route("**/images/*/small", (route) => (small++ ? route.continue() : route.fulfill({ status: 503 })));
  await page.route(/\/images\/[a-f0-9]{32}$/, (route) => {
    asked++;
    return down ? route.fulfill({ status: 503 }) : route.fulfill({ contentType: "image/jpeg", body: large });
  });
  // The small one comes back by itself.
  await page.getByRole("button", { name: /^All singers$/i }).click();
  await singerIn(page).click();
  await transcriptPhotos.getByText("Opening image…").waitFor();
  await transcriptPhotos.locator("img").waitFor();
  assert.equal(small, 2);

  await transcriptPhotos.getByRole("button", { name: /Open it larger/ }).click();
  const dialog = page.getByRole("dialog"), again = dialog.getByRole("button", { name: "Try again" });
  await again.waitFor();
  assert.equal(asked, 2, "tried twice before asking");
  down = false;
  await again.press("Enter");
  await page.waitForFunction(() => document.querySelector("dialog[open] img")?.naturalWidth === 2048);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Close");
  assert.equal(await again.count(), 0);
  const fits = await dialog.evaluate((el) => [el, el.querySelector("img"), el.querySelector("button")].every((part) => {
    const { left, right, top, bottom, width } = part.getBoundingClientRect();
    return width > 40 && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
  }));
  assert.equal(fits, true);
  await picture(page, `lightbox-camera-${browserName}.png`);
  await dialog.getByRole("button", { name: "Close" }).click();

  await input.setInputFiles({ name: "camera.jpg", mimeType: "image/jpeg", buffer: await camera(page, 4032, 3024) });
  await tray.locator("img").waitFor({ timeout: 30000 });
  const kept = await tray.locator("img").evaluate((el) => [Math.max(el.naturalWidth, el.naturalHeight), el.src.length * 0.75]);
  assert.ok(kept[0] <= 2048 && kept[1] <= 2_500_100, String(kept));
  await send.click();
  await says("Sent");
  await tray.waitFor({ state: "detached" });
  assert.equal(sent().length, 1);
  await close();
});

const four = Array.from({ length: 4 }, (_, i) => ({ name: `${i}.png`, mimeType: "image/png", buffer: TINY_PNG }));
const phonePage = async (page) => {
  const phone = await page.context().newPage();
  await phone.goto(`${origin}/chorale/?view=live&agent=t9`);
  await phone.locator("textarea").waitFor();
  return phone;
};
/** The Mac takes what is posted, but this page never hears so, and hears nothing else until `back`. */
async function deaf(page) {
  let held = true;
  await page.route(/\/api\//, async (route) => {
    if (!held) return route.continue();
    if (route.request().method() === "POST") await route.fetch();
    await route.abort();
  });
  return () => (held = false);
}

test(`[${browserName}] an unconfirmed send is what both pages say, not a photo that didn't fit`, async () => {
  const { page, input, tray, send, says, close } = await open(320);
  const phone = await phonePage(page);
  for (const [one, files, go, status] of [[page, input, send, "[role=status]"], [phone, phone.locator("#files"), phone.locator("#send"), "#notice"]]) {
    await one.route(/\/api\//, (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await files.setInputFiles(four);
    await one.locator(status).filter({ hasText: "up to 3 photos" }).waitFor();
    await go.click();
    await one.locator(status).filter({ hasText: "Send not confirmed" }).waitFor();
  }
  assert.equal(await tray.locator("button").count(), 3);
  assert.deepEqual(sent(), []);
  await close();
});

test(`[${browserName}] closing the viewer drops the large picture, and trying a small one again keeps the keyboard's place`, async () => {
  const { page, transcriptPhotos, close } = await open(390);
  await transcriptPhotos.locator("img").waitFor();
  const large = /\/images\/[a-f0-9]{32}$/;
  let asked = 0;
  await page.route(large, async (route) => {
    // The first is never answered.
    if (++asked > 1) await route.continue();
  });
  const dialog = page.getByRole("dialog"), larger = transcriptPhotos.getByRole("button", { name: /Open it larger/ });
  for (const loaded of [false, true, true]) {
    const dropped = loaded ? null : page.waitForEvent("requestfailed", { predicate: (request) => large.test(request.url()) });
    await larger.press("Enter");
    if (loaded) await dialog.getByRole("status").filter({ hasNotText: "Opening" }).waitFor({ state: "attached" });
    else await dialog.getByText("Opening it larger…").waitFor();
    await dialog.getByRole("button", { name: "Close" }).press("Enter");
    await dialog.waitFor({ state: "detached" });
    await dropped;
    assert.equal(await larger.evaluate((el) => el === document.activeElement), true);
  }
  assert.equal(asked, 3, "nothing is kept once it closes");

  let down = true;
  await page.route("**/images/*/small", (route) => (down ? route.fulfill({ status: 503 }) : route.continue()));
  await page.getByRole("button", { name: /^All singers$/i }).click();
  await singerIn(page).click();
  const again = transcriptPhotos.getByRole("button", { name: /Try again/ });
  await again.waitFor();
  down = false;
  await again.press("Enter");
  await transcriptPhotos.locator("img").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.slot), "transcript-photos");
  await close();
});

for (const first of ["React", "phone"])
  test(`[${browserName}] photos queued from the ${first} page go once when the other page hears first`, async () => {
    set({ status: "working" });
    const { page, box, input, tray, queue, says, close } = await open(390);
    const phone = await phonePage(page);
    const [here, files, go, there, photos] = first === "React"
      ? [page, input, queue, phone, tray.locator("img")]
      : [phone, phone.locator("#files"), phone.locator("#send"), page, phone.locator("#tray img")];
    await box.fill("With a photo");
    await phone.waitForFunction(() => document.querySelector("textarea").value === "With a photo");
    await files.setInputFiles(four.slice(1, 2));
    await photos.waitFor();
    const back = await deaf(here);
    await go.click();
    // The other page clears the words they share.
    await there.waitForFunction(() => document.querySelector("textarea").value === "", null, { timeout: 15000 });
    await here.waitForFunction(() => document.querySelector("textarea").value === "");
    assert.equal(await photos.count(), 1);
    back();
    await photos.waitFor({ state: "detached", timeout: 15000 });
    await page.getByText("1 message waiting").tap();
    await page.getByRole("button", { name: /^Remove:?/ }).last().tap();
    await says("Removed.");
    await close();
  });

for (const first of ["React", "phone"])
  test(`[${browserName}] photos that never left the ${first} page stay when the other page queues the same words`, async () => {
    set({ status: "working" });
    const { page, box, input, tray, queue, says, close } = await open(390);
    const phone = await phonePage(page);
    const react = [page, input, queue, tray.locator("img"), page.getByRole("status")];
    const other = [phone, phone.locator("#files"), phone.locator("#send"), phone.locator("#tray img"), phone.locator("#notice")];
    const [[here, files, go, photos, status], [there, , goThere, , statusThere]] = first === "React" ? [react, other] : [other, react];
    await box.fill("With a photo");
    await phone.waitForFunction(() => document.querySelector("textarea").value === "With a photo");
    await files.setInputFiles(four.slice(1, 2));
    await photos.waitFor();
    let down = true;
    await here.route(/\/api\//, (route) => (down && route.request().method() === "POST" ? route.abort() : route.continue()));
    await go.click();
    await status.filter({ hasText: "Not confirmed" }).waitFor();
    await goThere.click();
    await statusThere.filter({ hasText: "Queued." }).waitFor();
    await here.waitForFunction(() => document.querySelector("textarea").value === "");
    // Two more looks, each with the other page's message in it.
    for (let i = 0; i < 2; i++) await here.waitForResponse((answer) => /\/agents\/t9$/.test(answer.url()), { timeout: 15000 });
    assert.equal(await photos.count(), 1);
    down = false;
    await go.click();
    await photos.waitFor({ state: "detached", timeout: 15000 });
    await page.getByText("2 messages waiting").tap();
    await page.getByText("Has 1 photo.").waitFor();
    for (let i = 0; i < 2; i++) {
      await page.locator("details li:not([inert])").nth(1 - i).waitFor();
      await page.getByRole("button", { name: /^Remove:?/ }).last().tap();
      await page.waitForFunction((left) => document.querySelectorAll("details li").length === left, 1 - i);
    }
    await says("Removed.");
    await close();
  });

test(`[${browserName}] with 30 pixel text and the keyboard up, photos and Send stay in sight`, async () => {
  const { page, box, input, tray, send, close } = await open(320);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "30px";
    Object.defineProperty(visualViewport, "height", { get: () => 300, configurable: true });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await input.setInputFiles(four.slice(1));
  await tray.locator("img").nth(2).waitFor();
  await box.fill("A longer draft that runs well over three lines of the box at this size of text");
  await page.waitForTimeout(300);
  await picture(page, `keyboard-${browserName}.png`);
  for (const part of [tray, box, send]) {
    const { x, y, width, height } = await part.boundingBox();
    assert.ok(x >= 0 && x + width <= 320 && y >= 0 && y + height <= 300, `${y} to ${y + height}`);
  }
  await close();
});

test(`[${browserName}] only photos on screen are asked for, and opening them moves nothing`, async () => {
  const pictures = Array.from({ length: 12 }, (_, i) => wrenPic.replace(/a\.png$/, `${i.toString(16)}.png`));
  pictures.forEach((path) => writeFileSync(path, TINY_PNG));
  writeFileSync(
    words(session),
    pictures.map((path, i) => line("user", `Please view the attached local image:\n${path}`) + line("assistant", i === 11 ? "The invented lantern song." : `Invented note ${i}.`)).join(""),
  );
  const { page, transcriptPhotos, close } = await open(390);
  await transcriptPhotos.last().locator("img").waitFor();
  assert.ok((await transcriptPhotos.count()) >= 8);
  assert.ok((await transcriptPhotos.locator("img").count()) < 6, "those further up wait");
  const first = transcriptPhotos.first(), height = async () => (await first.boundingBox()).height;
  const before = await height();
  await first.scrollIntoViewIfNeeded();
  await first.locator("img").waitFor();
  assert.equal(await height(), before);
  await close();
});

for (const width of [320, 390]) {
  test(`[${browserName}] select, preview, remove, reject bad files, send photo-only, transcript lightbox, and axe at ${width}px`, async () => {
    const { page, input, tray, transcriptPhotos, send, says, close } = await open(width);
    // Existing guarded transcript photo loads via fetch->data: under strict img-src data:.
    await transcriptPhotos.locator("img").waitFor();
    const thumbSrc = await transcriptPhotos.locator("img").first().getAttribute("src");
    assert.match(thumbSrc ?? "", /^data:image\/jpeg;base64,/);

    // Open larger dialog preview and close cleanly.
    await transcriptPhotos.getByRole("button", { name: /Open it larger/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.locator("img").waitFor();
    assert.match((await dialog.locator("img").getAttribute("src")) ?? "", /^data:image\/jpeg;base64,/);
    await picture(page, `lightbox-${browserName}-${width}.png`);
    await dialog.getByRole("button", { name: "Close" }).click();
    await dialog.waitFor({ state: "hidden" });

    // Attach two photos to composer and check layout + axe.
    await input.setInputFiles([
      { name: "one.png", mimeType: "image/png", buffer: TINY_PNG },
      { name: "two.png", mimeType: "image/png", buffer: TINY_PNG },
    ]);
    await tray.locator("img").nth(1).waitFor();
    assert.equal(await tray.locator("button").count(), 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no horizontal overflow");

    const axe = await new AxeBuilder({ page }).analyze();
    assert.deepEqual(
      axe.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
      [],
      `axe violations at ${width}px`,
    );
    await picture(page, `tray-${browserName}-${width}.png`);

    // Remove one preview and reject non-image file without losing remaining photo.
    await page.getByRole("button", { name: "Remove image 1" }).click();
    assert.equal(await tray.locator("button").count(), 1);
    await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await says("Only images can be attached.");
    assert.equal(await tray.locator("button").count(), 1);

    // Photo-only send works with empty text and clears tray on success.
    assert.equal(await send.isDisabled(), false);
    await send.click();
    await says("Sent");
    await tray.waitFor({ state: "detached" });
    assert.equal(sent().length, 1);
    assert.match(sent()[0].at(-1), /Please view the attached local image:\n.*chorale-images\/[0-9a-f-]+\.png/);
    await close();
  });

  test(`[${browserName}] queue photo message, edit back into composer, and isolate across session change at ${width}px`, async () => {
    set({ status: "working" });
    const { page, box, input, tray, queue, says, close } = await open(width);
    await page.getByRole("button", { name: /Queue for Invented Wren/ }).waitFor();
    await box.fill("Look at this");
    await input.setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: TINY_PNG });
    await tray.locator("img").waitFor();
    await queue.click();
    await says("Queued.");
    await tray.waitFor({ state: "detached" });
    assert.equal(await box.inputValue(), "");

    await page.getByText(/1 message waiting/).click();
    await page.getByRole("button", { name: "Edit: Look at this" }).click();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "Look at this");
    await tray.locator("img").waitFor();

    conversation(other);
    set({ path: words(other) });
    await says("Your earlier draft was not carried over.");
    assert.equal(await box.inputValue(), "");
    assert.equal(await tray.count(), 0);
    await close();
  });
}

test(`[${browserName}] read-only view never renders transcript images, recipient isolation holds, and revoked grant clears words and images`, async () => {
  // Read-only view keeps plain placeholder and no images array.
  const ro = await open(390, "?live=true");
  await ro.page.getByText("Pictures are hidden in read-only mode.").waitFor();
  assert.equal(await ro.transcriptPhotos.count(), 0);
  await ro.close();

  // Talk mode renders Wren's photo; requesting Lark's image under Wren returns 404.
  const tk = await open(390, "?talk=true");
  await tk.transcriptPhotos.locator("img").waitFor();
  const statuses = await tk.page.evaluate(async ({ ownId, otherId }) => {
    const owned = await fetch(`/chorale/react/api/talk/agents/t9/images/${ownId}/small`, { cache: "no-store" });
    const cross = await fetch(`/chorale/react/api/talk/agents/t9/images/${otherId}/small`, { cache: "no-store" });
    return { owned: owned.status, cross: cross.status };
  }, { ownId: wrenPicId, otherId: larkPicId });
  assert.deepEqual(statuses, { owned: 200, cross: 404 });

  // Revoke grant: image route returns 403 and UI clears both words and images.
  allow = false;
  const deniedStatus = await tk.page.evaluate(async (id) => {
    const res = await fetch(`/chorale/react/api/talk/agents/t9/images/${id}/small`, { cache: "no-store" });
    return res.status;
  }, wrenPicId);
  assert.equal(deniedStatus, 403);
  await tk.page.getByRole("alert").filter({ hasText: /isn’t allowed to read conversations/ }).waitFor();
  assert.equal(await tk.transcriptPhotos.count(), 0);
  assert.equal(await tk.page.getByText("The invented lantern song.").count(), 0);
  await tk.close();
});
