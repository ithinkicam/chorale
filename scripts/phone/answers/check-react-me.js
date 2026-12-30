// Cami's own profile from the React app: its route, the phone's real handler and a real store in a temporary folder.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { camiApi, camiStore } from "../cami.js";
import { grantGate } from "../grant.js";
import { reactRoute } from "./react.js";

const host = "test.example", me = "/chorale/react/api/cami";
const own = { host, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) };
const write = { ...own, origin: "https://" + host, "sec-fetch-site": "same-origin", "x-chorale": "1", "content-type": "application/json" };

async function stage(t, { send = "1", trusting = false } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "react-me-"));
  const build = join(folder, "build");
  await mkdir(join(build, "assets"), { recursive: true });
  await writeFile(join(build, "assets", "app.js"), "");
  await writeFile(join(build, "index.html"), '<script src="/chorale/react/assets/app.js"></script>');
  const pin = { host, login: "owner" }, granted = grantGate("1", pin);
  const cami = camiApi({ ...pin, granted, store: camiStore(join(folder, "cami")) });
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: build, CHORALE_REACT_SEND: send },
    host, granted: trusting ? () => true : granted, singers: null, talk: { cami }, warn() {},
  });
  const server = createServer((req, res) => route(req, res) || res.writeHead(418).end());
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => (server.close(), rm(folder, { recursive: true })));
  const ask = (path, { method = "GET", headers = own, body } = {}) =>
    new Promise((resolve, reject) =>
      request({ port: server.address().port, host: "127.0.0.1", path, method, agent: false, headers: JSON.parse(JSON.stringify(headers)) }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
      }).on("error", reject).end(body && JSON.stringify(body)));
  return { ask, post: (body, headers = write) => ask(me, { method: "POST", headers, body }), kept: () => readdir(join(folder, "cami")).catch(() => []) };
}
const profile = { picture: "bottle", pronouns: "she/her", story: { about: "An invented alto.", keepsake: "A brass button", memories: ["The first thing"] } };

test("her profile is read and saved by the phone's own rules, from the version it began at", async (t) => {
  const { ask, post, kept } = await stage(t);
  const empty = await ask(me);
  assert.deepEqual([empty.status, empty.headers["cache-control"], empty.json(), await kept()], [200, "no-store", { profile: {}, version: "new" }, []]);
  const saved = (await post({ version: "new", profile })).json();
  assert.deepEqual([saved.profile, (await ask(me)).json()], [profile, saved]);
  assert.equal((await post({ version: "new", profile: { story: { about: "Older" } } })).status, 409);
  assert.equal((await post({ version: saved.version, profile: { story: { keepsake: "x".repeat(121) } } })).status, 400);
  assert.deepEqual((await ask(me)).json(), saved, "nothing refused was kept");
});

test("without the grant, the login, the host or this page's own request, it is neither read nor changed", async (t) => {
  // The handler asks for the grant itself, even if the route in front of it were to let everyone through.
  for (const trusting of [false, true]) {
    const { ask, post, kept } = await stage(t, { trusting });
    for (const change of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { host: "elsewhere.example" }, { "sec-fetch-site": "cross-site" }]) {
      const read = await ask(me, { headers: { ...own, ...change } });
      assert.deepEqual([read.status, read.text], [403, ""], JSON.stringify(change));
      assert.equal((await post({ version: "new", profile }, { ...write, ...change })).status, 403, JSON.stringify(change));
    }
    for (const change of [{ origin: undefined }, { origin: "https://elsewhere.example" }, { "x-chorale": undefined }, { "content-type": "text/plain" }])
      assert.equal((await post({ version: "new", profile }, { ...write, ...change })).status, 403, JSON.stringify(change));
    assert.deepEqual(await kept(), []);
  }
});

test("it is there only where sending is on, and only at its own address", async (t) => {
  for (const send of ["0", "", "yes"]) {
    const { ask, post, kept } = await stage(t, { send });
    assert.equal((await ask(me)).status, 404);
    assert.equal((await post({ version: "new", profile })).status, 405);
    assert.deepEqual(await kept(), []);
  }
  const { ask } = await stage(t);
  for (const path of [me + "/x", me + "x"]) assert.equal((await ask(path)).status, 404, path);
});
