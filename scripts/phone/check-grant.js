import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const pin = { host: "test.example", login: "owner" };
const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = {
  host: "test.example",
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": caps([{ access: true }]),
};

test("the server gates static and API routes before serving them", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "grant-"));
  t.after(() => rm(temp, { recursive: true }));
  const config = join(temp, "pin.json");
  await writeFile(config, JSON.stringify(pin));
  const server = new URL("../phone-server.js", import.meta.url);
  const child = spawn(process.execPath, [fileURLToPath(server)], {
    env: {
      CHORALE_PIN: config,
      CHORALE_PORT: "0",
      CHORALE_LYRA: join(temp, "lyra"),
      CHORALE_LYRA_REHEARSAL: join(temp, "lyra-rehearsal"),
      CHORALE_SHELF: join(temp, "shelf"),
      CHORALE_MARGINS: join(temp, "margins"),
      CHORALE_PROFILE: join(temp, "cami"),
      CHORALE_QUEUE: join(temp, "queue"),
      CHORALE_REQUIRE_GRANT: "1",
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  t.after(() => child.kill());
  const [port] = await Promise.race([
    once(child, "message"),
    once(child, "exit").then(() => assert.fail("server exited")),
  ]);
  const get = (path, headers) =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, headers }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body, policy: res.headers["content-security-policy"] }));
      })
        .on("error", reject)
        .end(),
    );
  const ungranted = { ...good, "tailscale-app-capabilities": "{}" };
  const face = "/api/faces/123000-claude-idle-603995.svg";
  for (const path of [
    "/",
    "/?view=projects",
    "/chorale/?view=projects&project=chorale-green-room",
    "/sw.js",
    "/version.txt",
    "/previews/",
    "/chorale/previews/robes",
    "/chorale/previews/robes/page",
    "/manifest.webmanifest",
    "/api/june",
    "/api/agents",
    face,
    "/chorale" + face,
    "/api/room",
    "/api/home",
    "/chorale/api/home",
    "/api/cami",
    "/chorale/api/cami",
    "/api/lyra",
    "/chorale/api/lyra",
    "/api/lyra/rehearsal",
    "/chorale/api/lyra/rehearsal",
    "/api/shelf",
    "/chorale/api/shelf",
    "/api/margins?id=new-reply",
    "/chorale/api/margins?id=new-reply",
    "/api/reader?id=new-reply",
    "/chorale/api/reader?id=new-reply",
    "/api/usage",
    "/chorale/api/usage",
    "/missing",
  ]) {
    const { status, body } = await get(path, ungranted);
    assert.deepEqual({ status, body }, { status: 403, body: "" });
  }
  assert.equal((await get("/missing", good)).status, 404);
  for (const path of [face, "/chorale" + face]) {
    const drawn = await get(path, good);
    assert.equal(drawn.status, 200, path);
    assert.match(drawn.body, /^<svg/);
    assert.equal((await get(path, { ...good, "sec-fetch-site": "cross-site" })).status, 403, path);
  }
  // Chorale's own projects come inside the page, so its gate is theirs, and nothing else serves them.
  assert.match((await get("/chorale/?view=projects", { ...good, "sec-fetch-site": "none" })).body, /const projectIndex = \{"version":1/);
  for (const path of ["/projects.json", "/chorale/api/projects", "/chorale/return/selection.json"])
    assert.equal((await get(path, good)).status, 404, path);
  const list = await get("/chorale/previews/", good);
  assert.equal(list.status, 200);
  assert.match(list.body, /href="robes"/);
  for (const name of ["robes", "just-words"]) {
    const around = await get("/chorale/previews/" + name, { ...good, "sec-fetch-site": "none" });
    assert.equal(around.status, 200);
    assert.ok(around.body.includes(`href="./#${name}"`), "back goes to its own card");
    assert.match(around.body, /sandbox="allow-scripts allow-forms"/);
    const page = await get("/chorale/previews/" + name + "/page", { ...good, "sec-fetch-site": "same-origin" });
    assert.equal(page.status, 200);
    assert.match(page.policy, /^sandbox allow-scripts allow-forms; frame-ancestors 'self'; default-src 'none'/);
    assert.doesNotMatch(page.policy, /connect-src|allow-same-origin|allow-top/);
    assert.equal((await get("/previews/" + name + "/page", { ...good, "sec-fetch-site": "cross-site" })).status, 403);
  }
  // Just words writes its place into its address, and a reload asks for that.
  assert.equal((await get("/previews/just-words/page?view=live&agent=t2", good)).status, 200);
  for (const path of ["/previews/none", "/previews/../index", "/previews/..%2findex", "/previews/robes.html", "/previews/robes.page", "/previews/none/page", "/previews/page"])
    assert.equal((await get(path, good)).status, 404, path);
  const mine = await get("/chorale/api/cami", good);
  assert.deepEqual(JSON.parse(mine.body), { profile: {}, version: "new" });
  assert.equal((await get("/check-access", ungranted)).status, 403);
  assert.equal(
    (await get("/chorale/check-access", { ...good, "sec-fetch-site": "none" }))
      .status,
    200,
  );
});
