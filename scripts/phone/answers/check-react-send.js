// Sending from the React app: its route, the phone's real send rules and real queue, and a pretend singer.
// Nothing here reaches Herdr.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveApis } from "../../phone-api.js";
import { grantGate } from "../grant.js";
import { phoneQueue } from "../queue.js";
import { bookmarksApi } from "./bookmarks.js";
import { reactRoute } from "./react.js";

const host = "test.example";
const own = {
  host,
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }),
};
const write = { ...own, origin: `https://${host}`, "x-chorale": "1", "content-type": "application/json" };
const talk = "/chorale/react/api/talk/agents/mini%2Ft9";
const list = "/chorale/react/api/talk/queue";
const marks = "/chorale/react/api/bookmarks";

async function stage(t, settings = { CHORALE_REACT_SEND: "1" }) {
  const temp = await mkdtemp(join(tmpdir(), "react-send-"));
  const release = join(temp, "release");
  await mkdir(join(release, "assets"), { recursive: true });
  await writeFile(join(release, "index.html"), '<script type="module" src="/chorale/react/assets/index-AbCd1234.js"></script>');
  await writeFile(join(release, "assets", "index-AbCd1234.js"), "export {}");
  const world = { status: "idle", draftKey: "aaaa1111aaaa1111", allowed: true, turn: 3, sent: [], typed: [], warned: [] };
  const source = {
    identity: () => ({ address: "mini/t9", name: "Invented Wren", app: "claude-code", created: 1, pid: 2, path: "/made-up.jsonl", draftKey: world.draftKey, allowed: world.allowed }),
    read: async () => ({
      name: "Invented Wren", address: "mini/t9", status: world.status, draftKey: world.draftKey, transcript: true, canSend: world.status === "idle",
      profile: { command: "secret" }, request: { id: "secret" }, turns: world.turns ?? [{ id: "1", by: "Cami", text: "Which song?" }],
    }),
    left: async () => ({ line: "Left at the bridge", at: 5 }),
    keeping: () => ({ session: "session-one", draftKey: world.draftKey, folders: ["/made-up"] }),
    message: async (id) => (id === "1" ? { by: "Cami", text: "Which song?" } : null),
    lastStop: async () => null,
    answer: async () => world.typed.push("answer"),
    async send(text, images, expected) {
      if (expected !== world.draftKey) throw Object.assign(Error("changed"), { status: 409 });
      await world.slow;
      world.sent.push(text);
      return { turn: ++world.turn, landed: "started" };
    },
  };
  const directory = { list: async () => [], open: async (address) => (address === "mini/t9" ? source : null) };
  const queue = phoneQueue({ folder: join(temp, "queue"), hc: async () => assert.fail("nothing is delivered here"), resolve: async () => source, photos: async (text) => text });
  const phone = liveApis({ host, login: "owner", granted: () => true, source, directory, queue });
  const kept = [];
  const store = {
    read: async () => ({ own: kept, choir: [], unread: 0 }),
    keep: async (session, passage) => void kept.push({ id: "k1", ...passage }),
    remove: async () => void kept.splice(0),
  };
  const bookmarks = bookmarksApi({ host, login: "owner", granted: () => true, store, open: async () => source, isPrivate: async () => !!world.private });
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: release, ...settings }, host,
    granted: grantGate("1", { host, login: "owner" }), singers: directory, talk: { ...phone.talk, bookmarks }, warn: (text) => world.warned.push(text),
  });
  const server = createServer((req, res) => route(req, res) || phone.agents(req, res));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(async () => {
    server.close();
    queue.close();
    await rm(temp, { recursive: true });
  });
  const ask = (path, { method = "GET", headers = method === "GET" ? own : write, body } = {}) =>
    new Promise((resolve, reject) =>
      request({ port: server.address().port, host: "127.0.0.1", path, method, agent: false, headers: JSON.parse(JSON.stringify(headers)) }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
      }).on("error", reject).end(body && JSON.stringify(body)),
    );
  const post = (body, path = talk, headers) => ask(path, { method: "POST", body, headers });
  const look = async () => (await ask(talk)).json();
  const message = async (extra) => ({ key: (await look()).key, draftKey: world.draftKey, id: randomUUID(), text: "The lantern one.", ...extra });
  return { world, ask, post, look, message };
}

test("sending is off unless its own switch is on, and reading is unchanged either way", async (t) => {
  for (const settings of [{}, { CHORALE_REACT_SEND: "0" }, { CHORALE_REACT_SEND: "yes" }]) {
    const { world, ask, post } = await stage(t, settings);
    assert.equal((await ask(talk)).status, 404);
    for (const path of [talk, list]) assert.equal((await post({ text: "x" }, path)).status, 405);
    assert.deepEqual(world.sent, []);
    assert.equal((await ask("/chorale/react/api/agents/mini%2Ft9")).status, 200);
    assert.equal(world.warned.length, settings.CHORALE_REACT_SEND === "yes" ? 1 : 0);
  }
  const { ask, post } = await stage(t);
  assert.equal((await post({ text: "x" }, "/chorale/react/api/agents/mini%2Ft9")).status, 405, "the read-only address never writes");
  assert.deepEqual(Object.keys((await ask("/chorale/react/api/agents/mini%2Ft9")).json()), ["name", "status", "transcript", "face", "turns"]);
});

test("without the grant, the login, the host or this page's own request, nothing is read or sent", async (t) => {
  const { world, ask, post, message } = await stage(t);
  const body = await message();
  const refused = [
    { "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { host: "elsewhere.example" },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" },
  ];
  for (const change of refused) {
    assert.deepEqual([(await ask(talk, { headers: { ...own, ...change } })).status], [403], JSON.stringify(change));
    for (const path of [talk, list]) assert.equal((await post(body, path, { ...write, ...change })).status, 403, path + JSON.stringify(change));
  }
  for (const change of [{ origin: undefined }, { origin: "https://elsewhere.example" }, { "x-chorale": undefined }, { "content-type": "text/plain" }])
    for (const path of [talk, list]) assert.equal((await post(body, path, { ...write, ...change })).status, 403, path + JSON.stringify(change));
  for (const method of ["PUT", "DELETE", "PATCH"]) assert.equal((await ask(talk, { method, body })).status, 405);
  assert.equal((await ask(list)).status, 405);
  assert.deepEqual(world.sent, []);
});

test("a conversation passes on what the page shows, and no request or profile", async (t) => {
  const { ask, look } = await stage(t);
  const seen = await look();
  assert.deepEqual(Object.keys(seen).sort(), ["canQueue", "canSend", "draftKey", "face", "key", "left", "name", "queue", "readOnly", "status", "stopped", "terminalOnly", "transcript", "turns"]);
  assert.doesNotMatch(JSON.stringify(seen), /secret/);
  assert.equal(seen.left.line, "Left at the bridge");
  assert.doesNotMatch((await ask("/chorale/react/api/agents/mini%2Ft9")).text, /bridge/, "the read-only look never has the note");
  assert.equal((await ask("/chorale/react/api/talk/agents/t1")).status, 404);
  assert.equal((await ask("/chorale/react/api/talk/agents/%zz")).status, 503);
});

test("a message goes once, to the session that was on the page", async (t) => {
  const { world, post, message } = await stage(t);
  const body = await message();
  const first = await post(body);
  assert.deepEqual([first.status, first.json()], [200, { ok: true, landed: "started" }]);
  assert.equal((await post(body)).status, 409, "the same message again");
  world.draftKey = "bbbb2222bbbb2222";
  assert.equal((await post({ ...body, id: randomUUID() })).status, 409, "somebody new is at the address");
  assert.equal((await post({ ...body, id: randomUUID(), draftKey: undefined })).status, 400, "no session named");
  assert.equal((await post({ ...body, id: randomUUID(), key: "old" })).status, 409, "a page from before a restart");
  assert.deepEqual(world.sent, ["The lantern one."]);
});

test("the phone page and the React page share one guard", async (t) => {
  const { world, ask, post, message } = await stage(t);
  const phone = "/chorale/api/agents/mini%2Ft9";
  const body = await message();
  assert.equal((await ask(phone)).json().key, body.key);
  let free;
  world.slow = new Promise((done) => (free = done));
  const first = post(body);
  while (!(await ask(phone)).status) await null;
  await new Promise((done) => setTimeout(done, 50));
  assert.equal((await post({ ...body, id: randomUUID() }, phone)).status, 409, "one at a time across both");
  free();
  assert.equal((await first).status, 200);
  assert.equal((await post(body, phone)).status, 409, "and never the same one twice");
  assert.equal(world.sent.length, 1);
});

test("only plain words are taken: no pictures, answers, commands or sending past a usage limit", async (t) => {
  const { world, post, message } = await stage(t);
  for (const extra of [
    { images: ["data:image/jpeg;base64,/9j/2Q=="] }, { images: [] }, { anyway: true }, { answer: { request: "a".repeat(32), choice: 0 } }, { extra: 1 },
    { text: "/clear" }, { text: " !ls" }, { text: "  " }, { text: "a\u001b" }, { text: 7 }, { text: "a".repeat(16001) }, { id: "short" },
  ])
    assert.equal((await post(await message(extra))).status, 400, JSON.stringify(extra).slice(0, 80));
  // The server may hang up on something this long before it has all arrived.
  assert.equal(await post(await message({ text: "a".repeat(200000) })).then((r) => r.status, () => 413), 413);
  assert.deepEqual([world.sent, world.typed], [[], []]);
  assert.equal((await post(await message({ text: "é".repeat(16000) }))).status, 200, "a long message still fits");
});

test("a message for a busy singer waits, survives a lost answer, and can be taken back or removed", async (t) => {
  const { world, post, look, message } = await stage(t);
  world.status = "working";
  assert.equal((await look()).canQueue, true);
  const body = await message({ queue: true });
  assert.deepEqual((await post(body)).json(), { ok: true, queued: true });
  assert.equal((await post(body)).status, 200, "tried again after no answer");
  const { queue } = await look();
  assert.deepEqual([queue.waiting.map((item) => item.text), queue.received], [["The lantern one."], [body.id]]);
  const [{ id }] = queue.waiting;
  assert.deepEqual((await post({ edit: id }, list)).json(), { text: "The lantern one.", images: [] });
  assert.equal((await look()).queue.aside[0].why, "Taken back to edit");
  assert.deepEqual((await post({ remove: id }, list)).json(), { ok: true });
  assert.deepEqual([(await look()).queue.waiting, (await look()).queue.aside], [[], []]);
  assert.equal((await post({ edit: id }, list)).status, 409);
  assert.equal((await post({ remove: "../x" }, list)).status, 400);
  world.draftKey = "bbbb2222bbbb2222";
  assert.equal((await post({ ...body, id: randomUUID() })).status, 409, "never queued for somebody new");
  world.allowed = false;
  assert.equal((await post({ ...body, id: randomUUID(), draftKey: world.draftKey })).status, 403);
  assert.deepEqual(world.sent, []);
});

test("a stop or a gap has no ID to bookmark", async (t) => {
  const { world, ask } = await stage(t);
  world.turns = [{ id: "1", by: "Cami", text: "Which song?" }, { id: "2", by: "Wren", text: "Stopped", stop: true }, { id: "3", by: "Wren", text: "Missing", gap: true }];
  assert.deepEqual((await ask(talk)).json().turns.map(({ id }) => id), ["1", undefined, undefined]);
});

test("bookmarks go through the phone's own rules, and only where sending is on", async (t) => {
  const { world, ask, post } = await stage(t);
  const query = `?agent=t9&saw=${world.draftKey}`;
  const passage = { source: "1", start: 0, end: 5, text: "Which", choir: false };
  const body = { agent: "t9", saw: world.draftKey, add: passage };
  assert.deepEqual((await ask(marks + query)).json().bookmarks, []);
  assert.deepEqual((await post(body, marks)).json().bookmarks.map(({ text }) => text), ["Which"]);
  assert.deepEqual((await ask(`${marks}/source${query}&id=k1`)).json(), { by: "Cami", text: "Which song?" });
  assert.equal((await ask(`${marks}?agent=t9&saw=somebody-else`)).status, 409);
  world.private = true;
  assert.equal((await post(body, marks)).status, 423);
  for (const change of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { "sec-fetch-site": "cross-site" }, { origin: "https://elsewhere.example" }, { origin: undefined }, { "x-chorale": undefined }])
    assert.equal((await post(body, marks, { ...write, ...change })).status, 403, JSON.stringify(change));
  assert.equal((await ask(marks + "/other")).status, 404);
  assert.equal((await ask(marks, { method: "DELETE" })).status, 403);
  const off = await stage(t, {});
  assert.deepEqual([(await off.ask(marks + query)).status, (await off.post(body, marks)).status], [404, 405]);
});
