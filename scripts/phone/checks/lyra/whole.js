// The built page and the real server together. A stand-in program answers in place of
// Lyra's model, so nothing here loads it or opens the real conversation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { temporary } from "../../../../tests/tidy/temporary.js";

const host = "chorale.test", home = temporary("lyra-whole"), pin = join(home, "pin.json");
const python = join(home, "Dev/neutrino-audition/env/bin/python"), heard = join(home, "heard.json");
const say = (script) => writeFile(python, "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
await mkdir(dirname(python), { recursive: true });
const wordsAt = join(home, "Library/Application Support/Chorale/understudy");
await mkdir(wordsAt, { recursive: true });
await writeFile(join(wordsAt, "context.txt"), "You are Lyra.");
await writeFile(join(wordsAt, "play-context.txt"), "Play.");
await writeFile(pin, JSON.stringify({ host, login: "owner" }));

let server, port;
async function serve() {
  server = spawn(process.execPath, [fileURLToPath(new URL("../../../phone-server.js", import.meta.url))], {
    env: { HOME: home, CHORALE_PIN: pin, CHORALE_PORT: "0", CHORALE_REQUIRE_GRANT: "1", CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami"), CHORALE_QUEUE: join(home, "queue") },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  [port] = await once(server, "message");
}
await serve();
const browser = await chromium.launch({ channel: "chrome" });
after(async () => {
  await browser.close();
  server.kill();
});

/** What Tailscale Serve does: passes a request on, with who is asking added to it. */
const pass = (asked, granted) =>
  new Promise((done, fail) => {
    const { pathname, search } = new URL(asked.url());
    const headers = { ...asked.headers(), host, "tailscale-user-login": "owner", ...(granted && { "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) }) };
    if (asked.method() === "POST") headers.origin = "https://" + host;
    request({ port, host: "127.0.0.1", path: pathname + search, method: asked.method(), headers }, (res) => {
      const parts = [];
      res.on("data", (part) => parts.push(part));
      res.on("end", () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on("error", fail).end(asked.postData() ?? undefined);
  });

async function open() {
  const context = await browser.newContext({ viewport: { width: 390, height: 693 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const answer = await pass(route.request(), true).catch(() => null);
    await (answer ? route.fulfill(answer) : route.abort()).catch(() => {});
  });
  await page.goto(`https://${host}/chorale/#lyra`);
  return { page, box: page.locator("textarea"), send: page.locator("#send"), close: () => context.close() };
}
const kept = async () => JSON.parse(await readFile(join(home, "lyra/history.json"), "utf8")).messages.map((m) => m.text);

test("Words go from the page to the singer and back, and are there the next time", async () => {
  await say(`cat > '${heard}'; echo 'The lamp is lit.'`);
  const { page, box, send, close } = await open();
  await box.fill("Is the lamp lit?");
  await send.tap();
  await page.getByText("The lamp is lit.").waitFor();
  assert.equal(await box.inputValue(), "");
  assert.deepEqual(JSON.parse(await readFile(heard, "utf8")).turns, [{ role: "user", content: "Is the lamp lit?" }]);
  assert.deepEqual(await kept(), ["Is the lamp lit?", "The lamp is lit."]);
  assert.equal((await stat(join(home, "lyra"))).mode & 0o777, 0o700);
  assert.equal((await stat(join(home, "lyra/history.json"))).mode & 0o777, 0o600);
  await close();

  server.kill();
  await once(server, "exit");
  await serve();
  const again = await open();
  await again.page.getByText("The lamp is lit.").waitFor();
  await again.box.fill("And the kettle?");
  await again.send.tap();
  await again.page.getByText("And the kettle?").first().waitFor();
  await again.page.waitForFunction(() => !document.querySelector("textarea").value);
  assert.equal(JSON.parse(await readFile(heard, "utf8")).turns.length, 3, "she is given what was said before");
  await again.close();
});

test("What Cami puts on her list reaches the singer once the talk about it is gone, until it is forgotten", async () => {
  await say(`cat > '${heard}'; echo 'Noted.'`);
  const { page, box, send, close } = await open();
  const sent = async (words) => {
    await box.fill(words);
    await send.tap();
    await page.waitForFunction(() => !document.querySelector("textarea").value);
    return JSON.parse(await readFile(heard, "utf8"));
  };
  await page.locator("a.me").tap();
  await page.getByLabel("Something for her to remember").fill("The kettle is Bartholomew.");
  await page.getByRole("button", { name: "Remember this" }).tap();
  await page.locator(".memories").getByText("Bartholomew").waitFor();
  assert.equal((await stat(join(home, "lyra/memory.json"))).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(join(home, "lyra/history.json"), "utf8"), /Bartholomew/);
  await page.locator(".back").tap();
  let given;
  for (let i = 0; i < 9; i++) given = await sent("Message " + i);
  assert.equal(given.turns.length, 15);
  assert.doesNotMatch(JSON.stringify(given.turns), /Bartholomew|Message 0"/);
  assert.match(given.system, /^You are Lyra\.[\s\S]*The kettle is Bartholomew\./);
  await page.locator("a.me").tap();
  await page.getByRole("button", { name: "Forget: The kettle is Bartholomew." }).tap();
  await page.getByText("Nothing yet.").waitFor();
  await page.locator(".back").tap();
  assert.doesNotMatch(JSON.stringify(await sent("What is the kettle called?")), /Bartholomew/);
  await close();
});

test("When the singer fails, nothing is kept and the words stay in the box", async () => {
  const before = await kept();
  await say("cat > /dev/null; echo 'half an ans'; exit 1");
  const { page, box, send, close } = await open();
  await page.getByText("The lamp is lit.").first().waitFor();
  await box.fill("Are you there?");
  await send.tap();
  await page.getByText("Lyra couldn’t answer.").waitFor();
  assert.equal(await box.inputValue(), "Are you there?");
  assert.equal(await page.getByText("half an ans").count(), 0);
  assert.deepEqual(await kept(), before);
  await close();
});

test("Without the grant there is no page, and no conversation behind it", async () => {
  const ask = async (path, granted) => {
    const { status, body } = await pass({ url: () => `https://${host}/chorale/${path}`, headers: () => ({}), method: () => "GET", postData: () => null }, granted);
    return { status, body: body.toString() };
  };
  assert.match((await ask("api/lyra", true)).body, /The lamp is lit/);
  for (const path of ["", "api/lyra", "api/lyra/memory"]) assert.deepEqual(await ask(path, false), { status: 403, body: "" });
});
