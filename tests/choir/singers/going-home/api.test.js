import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { homeApi } from "../../../../scripts/phone/answers/home/api.js";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { changes, stage } from "./stage.js";

const host = "mac.example.ts.net", login = "owner@example.test";
const good = {
  host,
  "tailscale-user-login": login,
  "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }),
};
const writes = { ...good, origin: "https://" + host, "x-chorale": "1", "content-type": "application/json" };

async function site(t) {
  const all = await stage(t);
  await all.ready();
  await all.release();
  const api = homeApi({ host, login, granted: grantGate("1", { host, login }), home: all.home });
  const ask = async (method, headers, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [typeof body === "string" ? body : JSON.stringify(body)]), { method, headers });
    let status = 200, text = "";
    const res = { writeHead: (code) => ((status = code), res), end: (words = "") => void (text = words) };
    await api(req, res);
    return { status, body: text && JSON.parse(text) };
  };
  return { ...all, ask };
}

test("The page can see who is going home, and send them", async (t) => {
  const { ask } = await site(t);
  const { status, body } = await ask("GET", good);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body.singers[0]).sort(), ["address", "face", "id", "lead", "name", "state"]);
  const after = await ask("POST", writes, { id: body.singers[0].id, act: "home" });
  assert.equal(after.body.singers[0].state, "home");
});

test("Nobody without the grant can look or act", async (t) => {
  const { ask, wren } = await site(t);
  const body = { id: (await wren()).id, act: "home" };
  const without = (headers, key) => Object.fromEntries(Object.entries(headers).filter(([k]) => k !== key));
  for (const key of Object.keys(good)) {
    assert.equal((await ask("GET", without(good, key))).status, 403, key);
    assert.equal((await ask("POST", without(writes, key), body)).status, 403, key);
  }
  for (const key of ["origin", "x-chorale", "content-type"])
    assert.equal((await ask("POST", without(writes, key), body)).status, 403, key);
  assert.equal((await ask("POST", { ...writes, origin: "https://elsewhere.test" }, body)).status, 403);
  assert.equal((await ask("POST", { ...writes, "sec-fetch-site": "cross-site" }, body)).status, 403);
  assert.equal((await ask("DELETE", writes, body)).status, 403);
  assert.equal((await wren()).state, "ready");
});

test("A request can't name a terminal, a path or a command", async (t) => {
  const { ask, wren, world } = await site(t);
  const { id } = await wren();
  for (const body of [
    { id, act: "home", address: "t1" },
    { id, act: "call", command: "claude" },
    { id, act: "call", folder: "/" },
    { id, act: "kill" },
    { id, act: "constructor" },
    { id, act: ["home"] },
    { id: "t2", act: "home" },
    { id: "../" + id, act: "home" },
    { act: "home" },
    null,
    "{",
  ])
    assert.equal((await ask("POST", writes, body)).status, 400, JSON.stringify(body));
  assert.equal((await ask("POST", writes, "x".repeat(2000))).status, 413);
  assert.equal((await wren()).state, "ready");
  assert.deepEqual(changes(world), []);
});

test("A refusal says why, and Herdr not answering is an error", async (t) => {
  const { ask, wren, world } = await site(t);
  const body = { id: (await wren()).id, act: "home" };
  world.queued.add("t2");
  const { status, body: said } = await ask("POST", writes, body);
  assert.equal(status, 409);
  assert.match(said.why, /message is waiting/);
  world.meddle = () => ({ code: 1, stdout: "" });
  assert.equal((await ask("POST", writes, body)).status, 503);
  assert.equal((await ask("GET", good)).status, 503);
});
