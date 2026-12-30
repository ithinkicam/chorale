// The real built app, through the real phone server, behind a stand-in for Tailscale Serve: TLS, the
// /chorale prefix removed and the identity headers added. Every name, grant and certificate is made up.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer as plainServer } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as engines from "playwright";
import { reactRoute } from "../../scripts/phone/answers/react.js";
import { grantGate } from "../../scripts/phone/grant.js";

const temp = mkdtempSync(join(tmpdir(), "react-serve-"));
let child, proxy, browser, origin, port, api, apiPort, allow = true;
// Every request for the agents routes, and anything the singers were asked to do.
const asked = [], written = [];
const singer = { address: "mini/t9", name: "Invented Wren", face: null, status: "idle" };
const source = {
  async read() {
    return { name: singer.name, app: "codex", address: singer.address, status: "idle", transcript: true, draftKey: "invented", canSend: true,
      turns: [{ id: "1", by: "Cami", text: "Which song is first?" }, { id: "2", by: singer.name, text: "The invented lantern song." }],
      left: { line: "invented private note" } };
  },
  send: async () => written.push("send"),
  answer: async () => written.push("answer"),
};

before(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-keyout", join(temp, "key.pem"), "-out", join(temp, "cert.pem")], { stdio: "ignore" });
  proxy = createServer({ key: readFileSync(join(temp, "key.pem")), cert: readFileSync(join(temp, "cert.pem")) }, (req, res) => {
    const caps = allow ? [{ access: true }] : [];
    const headers = { ...req.headers, "tailscale-user-login": "owner",
      "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": caps }) };
    const path = req.url.replace(/^\/chorale/, "") || "/";
    const agents = /^\/(react\/)?api\//.test(path);
    if (agents) asked.push({ method: req.method, url: req.url, headers: req.headers });
    req.pipe(request({ host: "127.0.0.1", port: agents && req.method === "GET" && allow ? apiPort : port, path, method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    }));
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  const host = `localhost:${proxy.address().port}`;
  origin = `https://${host}`;
  writeFileSync(join(temp, "pin.json"), JSON.stringify({ host, login: "owner" }));
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: fileURLToPath(new URL("dist/client", import.meta.url)) },
    host, granted: grantGate("1", { host, login: "owner" }),
    singers: { list: async () => [singer], open: async (address) => (address === singer.address ? source : null) },
  });
  api = plainServer((req, res) => route(req, res) || res.writeHead(404).end());
  await new Promise((done) => api.listen(0, "127.0.0.1", done));
  apiPort = api.address().port;
  child = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/phone-server.js", import.meta.url))], {
    env: {
      // Its own home, so the server can find no real Herdr, settings or conversations.
      HOME: temp, CHORALE_PIN: join(temp, "pin.json"), CHORALE_PORT: "0", CHORALE_REQUIRE_GRANT: "1", CHORALE_REACT_SEND: "1", CHORALE_WEB_PRIMARY: "1",
      CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: fileURLToPath(new URL("dist/client", import.meta.url)),
      ...Object.fromEntries(["LYRA", "LYRA_REHEARSAL", "SHELF", "MARGINS", "PROFILE", "QUEUE", "ROOM"]
        .map((name) => [`CHORALE_${name}`, join(temp, name)])),
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  [port] = await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]);
  browser = await engines[process.env.WEB_BROWSER ?? "chromium"].launch();
});
after(async () => {
  await browser?.close();
  child?.kill();
  proxy?.close();
  api?.close();
  rmSync(temp, { recursive: true, force: true });
});

async function visit(path) {
  asked.length = 0;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 740 } });
  const page = await context.newPage();
  const errors = [], refused = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("response", (response) => response.status() >= 400 && !response.url().endsWith("/favicon.ico") && refused.push(response.url()));
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  const response = await page.goto(origin + path);
  return { page, context, response, errors, refused };
}

for (const path of ["/chorale/react/preview", "/chorale/react/preview?view=set-list"]) {
  test(`with the grant, the preview runs under the server's policy at ${path}`, async () => {
    const { page, context, response, errors, refused } = await visit(path);
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-security-policy"], /chorale\/react\/assets\//);
    await page.getByText("The Mac verified your access.").waitFor();
    // On a phone an open view takes the singer's place.
    if (!path.includes("view=")) {
      await page.locator("#nook").waitFor();
      await page.getByRole("button", { name: "Set list", exact: true }).click();
    }
    await page.getByRole("complementary").getByRole("button", { name: "The march" }).click();
    assert.deepEqual(await page.evaluate(() => window.violations), []);
    assert.deepEqual(errors.filter((error) => !/favicon/.test(error)), []);
    assert.deepEqual(refused, []);
    await context.close();
  });
}

test("without the grant there is a 403 and no app", async () => {
  allow = false;
  const { page, context, response } = await visit("/chorale/react/");
  assert.equal(response.status(), 403);
  assert.equal(await page.locator("#nook").count(), 0);
  assert.equal((await page.content()).includes("<title>"), false);
  allow = true;
  await context.close();
});

test("the preview asks for no conversation", async () => {
  const { page, context } = await visit("/chorale/react/preview");
  await page.locator("#nook").waitFor();
  assert.equal(asked.length, 0);
  await context.close();
});

for (const path of ["/chorale/react/", "/chorale/react", "/chorale/react/?view=set-list"])
  test(`the front page is the real choir and loads nothing invented, at ${path}`, async () => {
    const { page, context } = await visit(path);
    await page.getByText("Answering from here is switched off on the Mac.").waitFor();
    assert.deepEqual([await page.title(), await page.locator("#nook").count(), new Set(asked.map(({ url }) => url)).has("/chorale/react/api/talk/agents")], ["Chorale", 0, true]);
    const scripts = await page.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => name.endsWith(".js")));
    assert.ok(scripts.length > 1);
    for (const script of scripts) assert.doesNotMatch(readFileSync(new URL("dist/client/assets/" + script.split("/").at(-1), import.meta.url), "utf8"), /Lullaby|chorale-preview/, script);
    await page.getByRole("link", { name: "Read only" }).click();
    await page.getByRole("button", { name: /Invented Wren/ }).waitFor();
    await context.close();
  });

test("live read only lists singers and reads one, with plain GETs and nothing kept", async () => {
  const { page, context, errors, refused } = await visit("/chorale/react/?live=true");
  await page.getByRole("button", { name: /Invented Wren/ }).click();
  await page.getByText("The invented lantern song.").waitFor();
  assert.equal(await page.locator("textarea, input, form").count(), 0);
  assert.equal(await page.getByRole("button", { name: /send|bookmark|queue|repl/i }).count(), 0);
  assert.equal((await page.content()).includes("invented private note"), false);
  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  assert.doesNotMatch(stored, /lantern song|Wren/);
  assert.deepEqual([...new Set(asked.map(({ method, url }) => `${method} ${url}`))], ["GET /chorale/react/api/agents", "GET /chorale/react/api/agents/mini%2Ft9"]);
  for (const { headers } of asked) {
    assert.equal(headers["sec-fetch-site"], "same-origin");
    assert.equal(headers["x-chorale"], undefined);
    assert.equal(headers["x-chorale-showing"], undefined);
  }
  assert.deepEqual(written, []);
  assert.deepEqual(await page.evaluate(() => window.violations), []);
  assert.deepEqual([errors.filter((error) => !/favicon/.test(error)), refused], [[], []]);
  // The page can't reach the phone's sending route, and its own has no way to write.
  const tried = await page.evaluate(async () => {
    const write = { method: "POST", headers: { "x-chorale": "1", "content-type": "application/json" }, body: "{}" };
    const phone = await fetch("/chorale/api/agents/mini%2Ft9", write).then((r) => r.status, () => "blocked");
    const own = (await fetch("/chorale/react/api/agents/mini%2Ft9", write)).status;
    return [phone, own];
  });
  assert.deepEqual(tried, ["blocked", 405]);
  // After the checks: taking a picture injects a style, which WebKit reports as refused.
  await page.screenshot({ path: fileURLToPath(new URL("dist/live-390.png", import.meta.url)) });
  await page.getByRole("button", { name: "All singers" }).click();
  await page.getByRole("button", { name: "Chorale" }).click();
  await page.getByText("Answering from here is switched off on the Mac.").waitFor();
  assert.equal(await page.getByText("The invented lantern song.").count(), 0);
  await context.close();
});

test("when the grant goes, live shows the refusal and drops the words", async () => {
  const { page, context } = await visit("/chorale/react/?live=true");
  await page.getByRole("button", { name: /Invented Wren/ }).click();
  await page.getByText("The invented lantern song.").waitFor();
  // The phone server itself answers 403 from here.
  allow = false;
  await page.getByText("This device isn’t allowed to read conversations.").waitFor();
  assert.equal(await page.getByText("The invented lantern song.").count(), 0);
  allow = true;
  await context.close();
});

test("a Home Screen launch stays in scope and the old rehearsal link survives", async () => {
  const { page, context, response } = await visit("/chorale/");
  try {
    assert.equal(response.url(), origin + "/chorale/react/");
    await page.locator('link[rel="manifest"]').waitFor({ state: "attached" });
    const manifest = await context.request.get(origin + "/chorale/manifest.webmanifest");
    assert.equal(manifest.status(), 200);
    const { scope, start_url } = await manifest.json();
    assert.equal(new URL(scope, manifest.url()).href, origin + "/chorale/");
    assert.equal(new URL(start_url, manifest.url()).href, origin + "/chorale/");
    await page.goto(origin + "/chorale/#lyra");
    await page.waitForURL(origin + "/chorale/?classic=1#lyra", { timeout: 4500 });
  } finally {
    await context.close();
  }
});
