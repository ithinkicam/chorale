// Runs the real phone server with a made-up built folder. No dependencies and no live settings.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { grantGate } from "../grant.js";
import { reactRoute } from "./react.js";

const host = "test.example";
const good = {
  host,
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }),
};
const ungranted = { ...good, "tailscale-app-capabilities": "{}" };
const inline = "window.lab=1";
const script = "assets/index-AbCd1234.js";
const style = "assets/style-EfGh5678.css";

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), "react-route-"));
  t.after(() => rm(temp, { recursive: true }));
  const release = join(temp, "release");
  await mkdir(join(release, "assets"), { recursive: true });
  await writeFile(join(release, "index.html"), `<!DOCTYPE html><head></head><body>lab shell<script>${inline}</script><script type="module" src="/chorale/react/${script}"></script></body>`);
  await writeFile(join(release, script), "export {}");
  await writeFile(join(release, style), "body{}");
  await writeFile(join(release, "assets", "plain.js"), "export {}");
  await writeFile(join(release, "secret.json"), "never served");
  await writeFile(join(release, "assets", ".hidden.js"), "never served");
  await mkdir(join(release, "assets", "folder.js"));
  await writeFile(join(temp, "outside.js"), "never served");
  await symlink(join(temp, "outside.js"), join(release, "assets", "escape-AbCd1234.js"));
  // The configured root is a link, as a release switch would leave it.
  await symlink(release, join(temp, "current"));
  await writeFile(join(temp, "pin.json"), JSON.stringify({ host, login: "owner" }));
  return temp;
}

async function serve(t, temp, settings) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../phone-server.js", import.meta.url))], {
    env: {
      CHORALE_PIN: join(temp, "pin.json"),
      CHORALE_PORT: "0",
      CHORALE_LYRA: join(temp, "lyra"),
      CHORALE_LYRA_REHEARSAL: join(temp, "lyra-rehearsal"),
      CHORALE_SHELF: join(temp, "shelf"),
      CHORALE_MARGINS: join(temp, "margins"),
      CHORALE_PROFILE: join(temp, "cami"),
      CHORALE_QUEUE: join(temp, "queue"),
      CHORALE_ROOM: join(temp, "room"),
      ...settings,
    },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  t.after(() => child.kill());
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const [port] = await Promise.race([
    once(child, "message"),
    once(child, "exit").then(() => assert.fail("server exited: " + errors)),
  ]);
  const get = (path, headers = good, method = "GET") =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, headers: JSON.parse(JSON.stringify(headers)), method }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
      })
        .on("error", reject)
        .end(),
    );
  return { get, errors: () => errors };
}

const on = (temp) => ({ CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: join(temp, "current") });
const paths = ["/react", "/react/", "/chorale/react", "/chorale/react/", "/chorale/react/?view=set-list", `/chorale/react/${script}`];

test("without the grant, the React route answers 403 and nothing else, even with the server-wide gate off", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, on(temp));
  for (const path of [...paths, "/chorale/react/nothing.js", "/chorale/react/../secret.json", "/chorale/react/assets/none.js", "/chorale/react/%zz", "/chorale/react/assets/folder.js", "/chorale/react/api/agents", "/chorale/react/api/agents/t9"]) {
    for (const headers of [{}, ungranted, { ...good, "tailscale-user-login": "someone" }, { ...good, host: "elsewhere.example" }]) {
      const { status, body } = await get(path, headers);
      assert.deepEqual({ status, body }, { status: 403, body: "" }, path);
    }
    assert.equal((await get(path, { ...good, "sec-fetch-site": "cross-site" })).status, 403, path);
  }
  // A typed address or Home Screen launch may open the page, not fetch a file.
  const launch = { ...good, "sec-fetch-site": "none" };
  assert.equal((await get("/chorale/react/", launch)).status, 200);
  assert.equal((await get(`/chorale/react/${script}`, launch)).status, 403);
});

test("with the grant, it serves the shell, hashed files and nothing else", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, on(temp));
  const hash = createHash("sha256").update(inline).digest("base64");
  for (const path of ["/react", "/react/", "/chorale/react", "/chorale/react/", "/chorale/react/some/page", "/chorale/react/?view=set-list"]) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.match(page.body, /lab shell/);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.equal(page.headers["content-security-policy"], [
      "default-src 'none'",
      `script-src https://${host}/chorale/react/assets/ 'sha256-${hash}'`,
      `style-src https://${host}/chorale/react/assets/`,
      "style-src-attr 'unsafe-inline'",
      `img-src data: https://${host}/chorale/icon-48.png https://${host}/chorale/icon-180.png https://${host}/chorale/icon-192.png https://${host}/chorale/icon-512.png`,
      `manifest-src https://${host}/chorale/manifest.webmanifest`,
    `worker-src https://${host}/chorale/sw.js`,
      `connect-src https://${host}/chorale/check-access https://${host}/chorale/react/api/`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join("; "));
  }
  const file = await get(`/chorale/react/${script}`);
  assert.equal(file.status, 200);
  assert.equal(file.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(file.headers["cache-control"], "private, max-age=31536000, immutable");
  assert.equal(file.headers["x-content-type-options"], "nosniff");
  assert.equal((await get(`/react/${style}`)).headers["content-type"], "text/css; charset=utf-8");
  // A name without a content hash can change, so it isn't kept.
  assert.equal((await get("/chorale/react/assets/plain.js")).headers["cache-control"], "no-store");
  const head = await get(`/chorale/react/${script}`, good, "HEAD");
  assert.deepEqual({ status: head.status, body: head.body }, { status: 200, body: "" });
  for (const method of ["POST", "PUT", "DELETE"]) {
    const sent = await get("/chorale/react/", { ...good, origin: `https://${host}`, "x-chorale": "1", "content-type": "application/json" }, method);
    assert.equal(sent.status, 405, method);
  }
});

test("nothing outside the built folder's page and assets can be reached", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, on(temp));
  for (const path of [
    "secret.json", "index.html", "assets", "assets/", "assets/missing-AbCd1234.js", "assets/../secret.json",
    "assets/..%2fsecret.json", "assets/%2e%2e/secret.json", "..%2f..%2foutside.js", "../outside.js", "../api/agents",
    "assets/sub/index.js", "assets/.hidden.js", "assets/index.map", "assets\\..\\secret.json", "assets/escape-AbCd1234.js", "%00",
    "%2e%2e%2fsecret.json", "assets%2findex-AbCd1234.js", "assets%5cindex-AbCd1234.js", "assets/%252e%252e%252fsecret.json",
    "assets/index-AbCd1234.js%00", "%", "%zz", ".env", "%2e", "assets/folder.js",
  ]) {
    const { status, body } = await get("/chorale/react/" + path);
    assert.equal(status, 404, path);
    assert.doesNotMatch(body, /never served|lab shell/, path);
  }
});

test("the routes the live look reads are refused without the grant", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, { ...on(temp), HOME: temp, CHORALE_REQUIRE_GRANT: "1" });
  for (const path of ["/chorale/api/agents", "/chorale/api/agents/t9", "/chorale/api/agents/mini%2Ft9"])
    for (const headers of [ungranted, { ...good, "sec-fetch-site": "cross-site" }, { ...good, "tailscale-user-login": "someone" }]) {
      const { status, body } = await get(path, headers);
      assert.deepEqual({ status, body }, { status: 403, body: "" }, path);
    }
});

test("the live look reads through its own route and passes on only what is shown", async (t) => {
  const temp = await fixture(t);
  const wrote = [];
  const conversation = {
    name: "Invented Wren", status: "idle", transcript: true, draftKey: "secret", canSend: true, request: { id: "secret" },
    left: { line: "secret" }, turns: [{ id: "1", by: "Cami", text: "Which song?", images: ["a".repeat(32)], extra: "secret" }],
  };
  const route = reactRoute({
    env: on(temp), host, granted: grantGate("1", { host, login: "owner" }),
    singers: {
      list: async () => [{ address: "mini/t9", name: "Invented Wren", face: null, status: "idle", where: "secret" }],
      open: async (address) => (address === "mini/t9" ? { read: async () => conversation, send: async () => wrote.push(1) } : null),
    },
  });
  const server = createServer((req, res) => route(req, res) || res.writeHead(404).end());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const ask = async (path, method = "GET", headers = good) =>
    new Promise((resolve) =>
      request({ port: server.address().port, host: "127.0.0.1", path, method, headers }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }).end(),
    );
  const list = await ask("/chorale/react/api/agents");
  assert.deepEqual(JSON.parse(list.body), { agents: [{ address: "mini/t9", name: "Invented Wren", face: null, status: "idle" }] });
  const one = await ask("/react/api/agents/mini%2Ft9");
  assert.deepEqual(JSON.parse(one.body), {
    name: "Invented Wren", status: "idle", transcript: true, face: null, turns: [{ id: "1", by: "Cami", text: "Which song?", pictures: 1 }],
  });
  assert.equal((await ask("/chorale/react/api/agents/t1")).status, 404);
  assert.equal((await ask("/chorale/react/api/agents/%zz")).status, 503);
  for (const method of ["POST", "PUT", "DELETE", "HEAD"])
    for (const path of ["/chorale/react/api/agents", "/chorale/react/api/agents/mini%2Ft9"])
      assert.equal((await ask(path, method)).status, 405, method + path);
  for (const path of ["/chorale/react/api/agents/mini/t9", "/chorale/react/api/agents/queue/x", "/chorale/react/api/room"])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal((await ask("/chorale/react/api/agents", "GET", ungranted)).status, 403);
  assert.equal((await ask("/chorale/react/api/agents", "GET", { ...good, "sec-fetch-site": "none" })).status, 403);
  assert.deepEqual(wrote, []);
});

test("the server hands the route its own singers, and a Lyra or remote one is terminal only", async (t) => {
  const temp = await fixture(t);
  const bin = join(temp, ".local", "bin");
  await mkdir(bin, { recursive: true });
  const terminals = [
    { address: "t9", state: "live", status: "idle", agent: "lyra", name: "Invented Lyra" },
    { address: "far/t2", state: "live", status: "idle", agent: "codex", name: "Invented Far" },
  ];
  await writeFile(join(bin, "herdr-core"), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify({ terminals }))});\n`, { mode: 0o755 });
  const { get } = await serve(t, temp, { ...on(temp), HOME: temp });
  const list = await get("/chorale/react/api/agents");
  assert.equal(list.status, 200, list.body);
  assert.deepEqual(JSON.parse(list.body).agents.map((agent) => agent.name), ["Lyra", "Invented Far"]);
  for (const address of ["t9", "far%2Ft2"]) {
    const one = JSON.parse((await get("/chorale/react/api/agents/" + address)).body);
    assert.deepEqual([one.transcript, one.turns], [false, []], address);
  }
});

test("the running server gives projects and margins to the page only with sending on, and only with the grant", async (t) => {
  const temp = await fixture(t);
  const at = ["projects", "shelf", "margins?id=chorale-green-room"].map((path) => "/chorale/react/api/" + path);
  const { get } = await serve(t, temp, { ...on(temp), HOME: temp, CHORALE_REACT_SEND: "1" });
  const [ours, elsewhere, margin] = await Promise.all(at.map((path) => get(path)));
  assert.deepEqual([ours.status, elsewhere.status, margin.status], [200, 200, 200]);
  const { projects, sketches } = JSON.parse(ours.body);
  assert.ok(projects.some(({ id }) => id === "chorale-green-room") && sketches.wall);
  assert.deepEqual([JSON.parse(elsewhere.body), JSON.parse(margin.body)], [{ projects: [], unread: 0 }, { notes: [] }]);
  for (const path of at) assert.deepEqual([(await get(path, ungranted)).status, (await get(path, ungranted)).body], [403, ""], path);
  const off = await serve(t, temp, { ...on(temp), HOME: temp });
  for (const path of at) assert.equal((await off.get(path)).status, 404, path);
});

test("the running server says who has gone home only with sending on, and only with the grant", async (t) => {
  const temp = await fixture(t), bin = join(temp, ".local", "bin"), at = "/chorale/react/api/away";
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "herdr-core"), `#!${process.execPath}\nconsole.log('{"terminals":[]}');\n`, { mode: 0o755 });
  await writeFile(join(temp, "shared.json"), JSON.stringify({ "chorale-dev.people": { people: {}, seats: {} } }));
  const settings = { ...on(temp), HOME: temp, HERDR_APP_HOME: temp };
  const { get } = await serve(t, temp, { ...settings, CHORALE_REACT_SEND: "1" });
  const { status, body } = await get(at);
  assert.equal(status, 200, body);
  assert.deepEqual(JSON.parse(body).singers, []);
  assert.deepEqual([(await get(at, ungranted)).status, (await get(at, ungranted)).body], [403, ""]);
  assert.equal((await (await serve(t, temp, settings)).get(at)).status, 404);
});

test("the running server gives a singer's resume details, and none once the conversation is private", async (t) => {
  const temp = await fixture(t), bin = join(temp, ".local", "bin"), session = "00000000-0000-4000-8000-000000000007";
  const day = join(temp, ".codex", "sessions", "2026", "01", "02"), left = join(temp, "room", "left");
  for (const folder of [bin, day, left]) await mkdir(folder, { recursive: true });
  await writeFile(join(day, `rollout-2026-01-02T03-04-05-${session}.jsonl`), "{}\n");
  const answers = {
    ls: { terminals: [{ address: "t9", state: "live", status: "idle", agent: "codex", name: "x", where: "Songs / 9" }] },
    get: { state: "live", created_ms: 1, cwd: temp, foreground: { pid: process.pid, argv: ["codex", "resume", session], cwd: temp }, status: { app: "codex", state: "idle" } },
  };
  await writeFile(join(bin, "herdr-core"), `#!${process.execPath}\nconsole.log(JSON.stringify(${JSON.stringify(answers)}[process.argv[2]]));\n`, { mode: 0o755 });
  const face = { skin: 1, hair: 2, style: 3, glasses: false, beard: false, moustache: false };
  await writeFile(join(temp, "shared.json"), JSON.stringify({ "chorale-dev.people": { people: { p: { name: "Wren", face, app: "codex", sessions: [session] } }, seats: { t9: { person: "p", session, pid: process.pid, since: 1 } } } }));
  const { get } = await serve(t, temp, { ...on(temp), HOME: temp, HERDR_APP_HOME: temp, CHORALE_REACT_SEND: "1" });
  const at = "/chorale/react/api/talk/agents/t9/profile";
  const { status, body } = await get(at);
  assert.equal(status, 200, body);
  assert.deepEqual([JSON.parse(body).where, JSON.parse(body).resume], ["Songs / 9", { command: "codex resume " + session, session, earlier: [] }]);
  assert.deepEqual([(await get(at, ungranted)).status, (await get(at, ungranted)).body], [403, ""]);
  await writeFile(join(left, createHash("sha256").update(session).digest("hex") + ".private"), "");
  const closed = await get(at);
  assert.equal(JSON.parse(closed.body).kept, "private");
  assert.ok(!closed.body.includes(session) && !closed.body.includes("Songs"));
});

test("the phone's own routes answer as before", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, on(temp));
  assert.equal((await get("/chorale/check-access")).status, 200);
  assert.equal((await get("/chorale/missing")).status, 404);
  // Names that only look like the route fall through to the phone server.
  for (const path of ["/chorale/reaction", "/chorale/reactive/", "/chorale/api/react", "/chorale/previews/react"])
    assert.doesNotMatch((await get(path)).body, /lab shell/, path);
  // The room's reaction route ends in /react and stays the room's, with its own rules for a write.
  const room = "/chorale/api/room/react";
  const write = { ...good, origin: `https://${host}`, "x-chorale": "1", "content-type": "application/json" };
  assert.equal((await get(room)).status, 403);
  for (const name of ["origin", "x-chorale", "content-type"])
    assert.equal((await get(room, { ...write, [name]: undefined }, "POST")).status, 403, name);
  // Allowed through to the reaction itself, which refuses the empty body and writes nothing.
  assert.equal((await get(room, write, "POST")).status, 400);
  for (const path of ["/chorale/reactor", "/chorale/react.js", "/chorale/reactor/assets/index-AbCd1234.js"])
    assert.equal((await get(path)).status, 404, path);
  const face = await get("/chorale/api/faces/123000-claude-idle-603995.svg");
  assert.match(face.body, /^<svg/);
});

test("off by default, and a bad setting leaves it off with the phone still running", async (t) => {
  const temp = await fixture(t);
  for (const [settings, warning] of [
    [{}, ""],
    [{ CHORALE_REACT_ROOT: join(temp, "current") }, ""],
    [{ ...on(temp), CHORALE_REACT_ENABLED: "0" }, ""],
    [{ ...on(temp), CHORALE_REACT_ENABLED: "yes" }, "CHORALE_REACT_ENABLED"],
    [{ CHORALE_REACT_ENABLED: "1" }, "CHORALE_REACT_ROOT"],
    [{ CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: "release" }, "CHORALE_REACT_ROOT"],
  ]) {
    const server = await serve(t, temp, settings);
    assert.equal((await server.get("/chorale/react/")).status, 404, JSON.stringify(settings));
    assert.equal((await server.get("/chorale/check-access")).status, 200);
    if (warning) assert.match(server.errors(), new RegExp(warning));
    else assert.doesNotMatch(server.errors(), /React route/);
  }
});

test("a missing or broken build leaves the phone running", async (t) => {
  const temp = await fixture(t);
  const release = join(temp, "release");
  const cases = [
    ["nowhere", () => {}],
    ["release", () => rm(join(release, script))],
    ["release", () => symlink(join(temp, "outside.js"), join(release, script))],
    // Built for another public path, so the page would load nothing.
    ["release", async () => {
      await rm(join(release, script), { force: true });
      await writeFile(join(release, script), "export {}");
      await writeFile(join(release, "index.html"), '<script type="module" src="/assets/index-AbCd1234.js"></script>');
    }],
    // An assets folder that is a link to somewhere else.
    ["linked", async () => {
      await mkdir(join(temp, "linked"));
      await writeFile(join(temp, "linked", "index.html"), `<script type="module" src="/chorale/react/${script}"></script>`);
      await mkdir(join(temp, "elsewhere"));
      await writeFile(join(temp, "elsewhere", "index-AbCd1234.js"), "never served");
      await symlink(join(temp, "elsewhere"), join(temp, "linked", "assets"));
    }],
    ["release", () => rm(join(release, "index.html"))],
  ];
  for (const [folder, spoil] of cases) {
    await spoil();
    const server = await serve(t, temp, { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: join(temp, folder) });
    assert.equal((await server.get("/chorale/react/")).status, 503);
    assert.equal((await server.get("/chorale/react/", ungranted)).status, 403);
    assert.equal((await server.get("/chorale/check-access")).status, 200);
    assert.match(server.errors(), /React route has nothing to serve/);
  }
});

test("a running server keeps one whole build until it is restarted", async (t) => {
  const temp = await fixture(t);
  const before = await serve(t, temp, on(temp));
  await writeFile(join(temp, "release", "index.html"), `<!DOCTYPE html>newer shell<link href="/chorale/react/${style}">`);
  await rm(join(temp, "release", script));
  assert.match((await before.get("/chorale/react/")).body, /lab shell/);
  assert.equal((await before.get(`/chorale/react/${script}`)).status, 200);
  const after = await serve(t, temp, on(temp));
  assert.match((await after.get("/chorale/react/")).body, /newer shell/);
  assert.equal((await after.get(`/chorale/react/${script}`)).status, 404);
});

test("without a pin nobody is let in", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, { ...on(temp), CHORALE_PIN: "" });
  assert.equal((await get("/chorale/react/")).status, 403);
});

test("the installed app keeps the grant, old links and a way back", async (t) => {
  const temp = await fixture(t);
  const { get } = await serve(t, temp, { ...on(temp), HOME: temp, CHORALE_REACT_SEND: "1", CHORALE_WEB_PRIMARY: "1" });
  for (const [path, tail] of [
    ["/", ""], ["/chorale/", ""], ["/chorale?view=room", "room"],
    ["/?view=projects&project=one", "projects?project=one"],
    ["/?view=cami", "me"], ["/?view=profile", "?view=profile"],
    ["/?view=live", "?view=live"], ["/?view=live&agent=far%2Ft9", "?view=live&agent=far%2Ft9"],
    ["/?view=profile&agent=t11", "?view=profile&agent=t11&profile=true"],
    ["/?next=https://elsewhere.example", ""],
  ]) {
    assert.equal((await get(path, ungranted)).status, 403);
    const { status, headers } = await get(path);
    assert.equal(status, 302, path);
    assert.equal(headers.location, "/chorale/react/" + tail);
    assert.equal(headers["cache-control"], "no-store");
  }
  for (const path of ["/?classic=1", "/?view=live&agent=", "/?view=live&agent=bad!", "/chorale/sw.js", "/react/"])
    assert.equal((await get(path)).headers.location, undefined);
  assert.equal((await get("/react/api/version", ungranted)).status, 403);
  assert.equal((await get("/react/api/version")).status, 200);
});
