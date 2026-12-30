// Sending from the React app: its route, the phone's real send rules and real queue, and a pretend singer.
// Nothing here reaches Herdr.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveApis, pushApi, roomApi, roomReactApi } from "../../phone-api.js";
import { grantGate } from "../grant.js";
import { phoneQueue } from "../queue.js";
import { roomNotes, roomPost, roomReact } from "../room.js";
import { bookmarksApi } from "./bookmarks.js";
import { noteIds, writeNote } from "../../../shared/choir/room/store.js";
import { linksApi } from "./links/api.js";
import { linkStore } from "../../../shared/choir/room/records/links/store.js";
import { marginStore } from "../../../return/margins/store.js";
import { projectsApi } from "../../../return/index/api.js";
import { ownApi } from "../../../return/own/api.js";
import { homeApi } from "./home/api.js";
import { marginsApi } from "./margins.js";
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
const pushPath = "/chorale/react/api/push";
const roomPath = "/chorale/react/api/room";

async function stage(t, settings = { CHORALE_REACT_SEND: "1" }) {
  const temp = await mkdtemp(join(tmpdir(), "react-send-"));
  const release = join(temp, "release");
  await mkdir(join(release, "assets"), { recursive: true });
  await writeFile(join(release, "index.html"), '<script type="module" src="/chorale/react/assets/index-AbCd1234.js"></script>');
  await writeFile(join(release, "assets", "index-AbCd1234.js"), "export {}");
  const world = { status: "idle", draftKey: "aaaa1111aaaa1111", allowed: true, turn: 3, sent: [], typed: [], warned: [], images: new Map(), otherImages: new Map() };
  const otherSource = {
    identity: () => ({ address: "mini/t10", name: world.otherName ?? "Invented Lark", app: "claude-code", created: 1, pid: 3, path: "/other.jsonl", draftKey: "cccc3333cccc3333", allowed: true }),
    read: async () => ({ name: "Invented Lark", address: "mini/t10", status: "idle", draftKey: "cccc3333cccc3333", transcript: true, canSend: true, turns: [] }),
    image: async (id, size) => world.otherImages.get(id)?.(size) ?? null,
    send: async () => ({ turn: 1, landed: "started" }),
  };
  const source = {
    identity: () => ({ address: "mini/t9", name: "Invented Wren", app: "claude-code", created: 1, pid: 2, path: "/made-up.jsonl", draftKey: world.draftKey, allowed: world.allowed }),
    read: async () => ({
      name: "Invented Wren", address: "mini/t9", status: world.status, draftKey: world.draftKey, transcript: true, canSend: world.status === "idle",
      profile: { command: "secret" }, request: { id: "secret" }, turns: world.turns ?? [{ id: "1", by: "Cami", text: "Which song?" }],
      ...world.more,
    }),
    left: async () => ({ line: "Left at the bridge", at: 5 }),
    keeping: () => ({ session: "session-one", draftKey: world.draftKey, folders: ["/made-up"] }),
    message: async (id) => (id === "1" ? { by: "Cami", text: "Which song?" } : null),
    image: async (id, size) => world.images.get(id)?.(size) ?? null,
    lastStop: async () => null,
    answer: async () => world.typed.push("answer"),
    async send(text, images, expected) {
      if (expected !== world.draftKey) throw Object.assign(Error("changed"), { status: 409 });
      await world.slow;
      world.sent.push(text);
      return { turn: ++world.turn, landed: "started" };
    },
  };
  const directory = {
    list: async ({ words = false } = {}) => (world.agents ?? []).map(({ chosen, ...agent }) => ({ ...agent, ...(words && { chosen }) })),
    about: async (address) => world.agents?.find((agent) => agent.address === address) ?? null,
    conversation: async (address) => world.conversation?.(address) ?? null,
    open: async (address) => (address === "mini/t9" ? source : address === "mini/t10" ? otherSource : null),
  };
  const queue = phoneQueue({ folder: join(temp, "queue"), hc: async () => assert.fail("nothing is delivered here"), resolve: async () => source, photos: async (text) => text });
  const phone = liveApis({ host, login: "owner", granted: () => true, source, directory, queue });
  const kept = [];
  const store = {
    read: async () => ({ own: kept, choir: [], unread: 0 }),
    keep: async (session, passage) => void kept.push({ id: "k1", ...passage }),
    remove: async () => void kept.splice(0),
  };
  const bookmarks = bookmarksApi({ host, login: "owner", granted: () => true, store, open: async () => source, isPrivate: async () => !!world.private });
  const links = linksApi({ host, login: "owner", granted: () => true, store: linkStore({ root: join(temp, "records"), closed: async () => false }) });
  // A made-up room and key. Without these the handlers would open the real ones.
  const hall = { folder: join(temp, "room"), keyPaths: { keyPath: join(temp, "keys", "cami.key"), pubPath: join(temp, "keys", "cami.pub") } };
  const guard = { host, login: "owner", granted: grantGate("1", { host, login: "owner" }) };
  const room = roomApi({ ...guard, notes: roomNotes(hall.folder, hall.keyPaths), post: roomPost(hall) });
  const roomReaction = roomReactApi({ ...guard, react: roomReact(hall) });
  const granted = grantGate("1", { host, login: "owner" });
  const shelves = {
    projects: projectsApi({ granted, read: async () => world.chorale() }),
    shelf: ownApi({ granted, read: async () => world.elsewhere() }),
    margins: marginsApi({ host, login: "owner", granted, store: marginStore(join(temp, "margins")) }),
  };
  // The phone's own handler, given only what the page may see and do.
  const away = homeApi({ host, login: "owner", granted, home: { acts: ["call"], view: async () => world.away(), act: async (id, act) => (world.typed.push([id, act]), world.away()) } });
  const pushSubs = new Map();
  const push = settings.withPush === false ? null : pushApi({
    host,
    login: "owner",
    store: {
      publicKey: "BTestPublicKey",
      add: async (sub) => { if (!pushSubs.has(sub.endpoint)) pushSubs.set(sub.endpoint, null); },
      choose: async (endpoint, choices) => {
        if (!choices || typeof choices !== "object") throw 400;
        pushSubs.set(endpoint, choices);
      },
      chosen: (endpoint) => pushSubs.get(endpoint) ?? null,
      forget: async (endpoint) => void pushSubs.delete(endpoint),
    },
  });
  const route = reactRoute({
    env: { CHORALE_REACT_ENABLED: "1", CHORALE_REACT_ROOT: release, ...settings }, host,
    granted: grantGate("1", { host, login: "owner" }), singers: directory, talk: { ...phone.talk, bookmarks, links, push, away, isPrivate: async () => !!world.private, ...shelves, room, roomReact: roomReaction }, usage: async () => world.usage(), warn: (text) => world.warned.push(text),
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
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
      }).on("error", reject).end(body && JSON.stringify(body)),
    );
  const post = (body, path = talk, headers) => ask(path, { method: "POST", body, headers });
  const look = async () => (await ask(talk)).json();
  const message = async (extra) => ({ key: (await look()).key, draftKey: world.draftKey, id: randomUUID(), text: "The lantern one.", ...extra });
  return { world, ask, post, look, message, hall };
}

test("sending is off unless its own switch is on, and reading is unchanged either way", async (t) => {
  for (const settings of [{}, { CHORALE_REACT_SEND: "0" }, { CHORALE_REACT_SEND: "yes" }]) {
    const { world, ask, post } = await stage(t, settings);
    assert.equal((await ask(talk)).status, 404);
    assert.equal((await ask(talk + "/events")).status, 404);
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
  assert.equal((await post(body, talk + "/events")).status, 405);
  for (const change of refused) {
    assert.equal((await ask(talk + "/events", { headers: { ...own, ...change } })).status, 403);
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
  assert.deepEqual(Object.keys(seen).sort(), ["canQueue", "canSend", "draftKey", "face", "key", "left", "name", "photos", "queue", "readOnly", "status", "stopped", "terminalOnly", "transcript", "turns"]);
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

test("validated photos are accepted, while bad photos, answers, commands and sending anyway are refused", async (t) => {
  const { world, post, look, message } = await stage(t);
  assert.equal((await look()).photos, true);
  for (const extra of [
    { images: ["data:image/jpeg;base64,/9j/AA=="] }, { images: ["data:image/png;base64,AAAA"] },
    { anyway: false }, { anyway: "yes" }, { anyway: true, queue: true },
    { answer: { request: "bad", choice: 0 } }, { answer: { request: "a".repeat(32), choice: 0 }, text: "mixed" },
    { answer: { request: "a".repeat(32), choice: -1 } }, { extra: 1 },
    { text: "/clear" }, { text: " !ls" }, { text: "  " }, { text: "a\u001b" }, { text: 7 }, { text: "a".repeat(16001) }, { id: "short" },
  ])
    assert.equal((await post(await message(extra))).status, 400, JSON.stringify(extra).slice(0, 80));
  // Valid JPEG (SOI + EOI markers, canonical base64) goes through the same send guard.
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]).toString("base64");
  assert.equal((await post(await message({ images: [jpeg, jpeg, jpeg, jpeg] }))).status, 400, "at most 3 photos");
  assert.equal((await post(await message({ text: "", images: [jpeg] }))).status, 200, "photo-only send allowed");
  assert.equal(world.sent.length, 1);
  // The server may hang up on something this long before it has all arrived.
  assert.equal(await post(await message({ text: "a".repeat(11_000_000) })).then((r) => r.status, () => 413), 413);
  assert.equal(world.sent.length, 1);
  assert.deepEqual(world.typed, []);
  assert.equal((await post(await message({ text: "é".repeat(16000) }))).status, 200, "a long message still fits");
});

test("requests and usage stops pass through safely only when talk mode allows them", async (t) => {
  const { world, ask, look, post, message } = await stage(t);
  const reqId = "a".repeat(32);
  world.status = "blocked";
  world.more = {
    request: { id: reqId, heading: "Run check", text: "Run the test?", cut: false, choices: ["Yes", "No"], secret: "nope" },
  };
  let seen = await look();
  assert.deepEqual(seen.request, { id: reqId, heading: "Run check", text: "Run the test?", cut: false, choices: ["Yes", "No"] });
  assert.doesNotMatch(JSON.stringify(seen), /secret|nope/);
  assert.doesNotMatch((await ask("/chorale/react/api/agents/mini%2Ft9")).text, /Run check|nope/, "read-only look omits request");

  // Answer goes through shared guard with key, id and answer only.
  const key = seen.key;
  const answerBody = { key, id: randomUUID(), answer: { request: reqId, choice: 0 } };
  const answered = await post(answerBody);
  assert.equal(answered.status, 200);
  assert.deepEqual(world.typed, ["answer"]);
  assert.equal((await post(answerBody)).status, 409, "same answer UUID refused");

  // Read-only (Antigravity) and no-transcript (folder trust) local agents still expose requests; remote terminalOnly never does.
  world.more = { readOnly: true, request: { id: reqId, heading: "Run check", text: "Ok?", cut: false, choices: ["Yes"] } };
  assert.deepEqual((await look()).request, { id: reqId, heading: "Run check", text: "Ok?", cut: false, choices: ["Yes"] });
  world.more = { transcript: false, draftKey: null, request: { id: reqId, heading: "Trust folder", text: "Trust?", cut: false, choices: ["Yes", "No"] } };
  assert.deepEqual((await look()).request, { id: reqId, heading: "Trust folder", text: "Trust?", cut: false, choices: ["Yes", "No"] });
  world.more = { terminalOnly: true, request: { id: reqId, heading: "Hidden", text: "No", cut: false, choices: ["Yes"] } };
  assert.equal((await look()).request, undefined);

  // Known Mac-only reasons pass through; unknown reason strings are stripped.
  world.more = { request: { id: reqId, heading: "Question", text: "Pick?", cut: false, choices: [], reason: "question" } };
  assert.equal((await look()).request.reason, "question");
  world.more = { request: { id: reqId, heading: "Question", text: "Pick?", cut: false, choices: [], reason: "arbitrary-text" } };
  assert.equal((await look()).request.reason, undefined);

  // Usage stop forwards stop.until and canSendAnyway only when open and stopped.
  world.status = "error";
  world.more = { stop: { until: Date.now() + 60000 }, canSendAnyway: true };
  seen = await look();
  assert.equal(seen.stopped, true);
  assert.equal(seen.canSendAnyway, true);
  assert.equal(typeof seen.stop.until, "number");
  assert.doesNotMatch((await ask("/chorale/react/api/agents/mini%2Ft9")).text, /canSendAnyway|until/, "read-only look omits stop");

  const anyway = await post(await message({ anyway: true }));
  assert.equal(anyway.status, 200);
  assert.deepEqual(world.sent, ["The lantern one."]);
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

test("links are read and changed only where sending is on, and never without the grant", async (t) => {
  const { ask, post } = await stage(t), at = "/chorale/react/api/links";
  assert.deepEqual((await ask(at + "?all=1")).json(), { collecting: true, links: [], more: false });
  assert.equal((await post({ collect: false }, at)).json().collecting, false);
  for (const change of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { origin: undefined }]) assert.equal((await post({ collect: true }, at, { ...write, ...change })).status, 403);
  assert.equal((await ask(at)).json().collecting, false);
  const off = await stage(t, {});
  assert.deepEqual([(await off.ask(at)).status, (await off.post({ collect: false }, at)).status], [404, 405]);
});

test("a stop or a gap has no ID to bookmark, and note/stop/gap are marked only in talk mode", async (t) => {
  const { world, ask } = await stage(t);
  world.turns = [
    { id: "1", by: "Cami", text: "Which song?" },
    { id: "2", by: "Wren", text: "Stopped", stop: true },
    { id: "3", by: "Wren", text: "Missing", gap: true },
    { id: "4", by: "Kit", text: "From another agent", note: true },
  ];
  const talkTurns = (await ask(talk)).json().turns;
  assert.deepEqual(talkTurns.map(({ id }) => id), ["1", undefined, undefined, "4"]);
  assert.deepEqual(talkTurns.map(({ note, stop, gap }) => ({ note: !!note, stop: !!stop, gap: !!gap })), [
    { note: false, stop: false, gap: false },
    { note: false, stop: true, gap: false },
    { note: false, stop: false, gap: true },
    { note: true, stop: false, gap: false },
  ]);
  const liveTurns = (await ask("/chorale/react/api/agents/mini%2Ft9")).json().turns;
  assert.ok(liveTurns.every((turn) => !("note" in turn) && !("stop" in turn) && !("gap" in turn)));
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

test("guarded transcript images stay in talk mode, enforce grant and recipient isolation, and pass error codes", async (t) => {
  const wrenId = "a".repeat(32);
  const larkId = "b".repeat(32);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const { world, ask, look } = await stage(t);
  world.turns = [{ id: "1", by: "Cami", text: "Here", images: [wrenId, "../secret", wrenId.toUpperCase(), "short"] }];
  world.images.set(wrenId, () => jpeg);
  world.otherImages.set(larkId, () => jpeg);

  // Read-only route exposes count only, never image IDs.
  const readonlyTurn = (await ask("/chorale/react/api/agents/mini%2Ft9")).json().turns[0];
  assert.equal(readonlyTurn.pictures, 4);
  assert.equal("images" in readonlyTurn, false);

  // Talk route filters to validated 32-hex IDs only.
  const talkTurn = (await look()).turns[0];
  assert.deepEqual(talkTurn.images, [wrenId]);

  // Valid owned image serves JPEG for both small and large.
  assert.equal((await ask(`${talk}/images/${wrenId}`)).status, 200);
  assert.equal((await ask(`${talk}/images/${wrenId}/small`)).status, 200);

  // Recipient isolation: Lark's image cannot be read under Wren, and vice versa.
  assert.equal((await ask(`${talk}/images/${larkId}`)).status, 404);
  assert.equal((await ask(`/chorale/react/api/talk/agents/mini%2Ft10/images/${wrenId}`)).status, 404);
  assert.equal((await ask(`/chorale/react/api/talk/agents/mini%2Ft10/images/${larkId}`)).status, 200);

  // Denied access / wrong login / wrong host / cross-site always 403.
  for (const change of [
    { "tailscale-app-capabilities": "{}" },
    { "tailscale-user-login": "someone" },
    { host: "elsewhere.example" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal((await ask(`${talk}/images/${wrenId}`, { headers: { ...own, ...change } })).status, 403);
  }

  // Non-GET refused; invalid IDs and arbitrary paths rejected.
  assert.equal((await ask(`${talk}/images/${wrenId}`, { method: "POST" })).status, 405);
  for (const bad of ["../secret", "not-hex", wrenId.toUpperCase(), `${wrenId}/extra`]) {
    assert.equal((await ask(`${talk}/images/${bad}`)).status, 404, bad);
  }
  assert.equal((await ask(`/chorale/react/api/talk/agents/nobody/images/${wrenId}`)).status, 404);

  // Error statuses pass through cleanly.
  for (const code of [413, 415, 422]) {
    world.images.set(wrenId, () => { throw Object.assign(Error("refused"), { status: code }); });
    assert.equal((await ask(`${talk}/images/${wrenId}/small`)).status, code);
  }

  // Off when CHORALE_REACT_SEND is off.
  const off = await stage(t, { CHORALE_REACT_SEND: "0" });
  off.world.images.set(wrenId, () => jpeg);
  assert.equal((await off.ask(`${talk}/images/${wrenId}`)).status, 404);
  assert.equal((await off.ask(`${talk}/images/${wrenId}`, { method: "POST" })).status, 405);
});

const invented = [
  { address: "mini/t9", name: "Invented Wren", face: null, app: "codex", status: "done", stopped: true, where: "secret folder", pinned: false, remote: false,
    chosen: { terms: { gender: "Neutral", pronouns: "ze/zir" }, story: { about: "Hums the alto line." } } },
  { address: "far/t2", name: "Invented Far", face: null, app: "codex", status: "idle", where: "secret folder", pinned: false, remote: true, chosen: null },
];
const about = "/chorale/react/api/talk/agents/mini%2Ft9/profile";
const everyone = "/chorale/react/api/talk/agents";
const left = "/chorale/react/api/talk/usage";

test("the list for sending has pronouns and what waits, in one answer, and the read-only list never does", async (t) => {
  const { world, ask, post, message } = await stage(t);
  world.agents = invented;
  world.status = "working";
  assert.equal((await post(await message({ queue: true }))).status, 200);
  assert.deepEqual((await ask(everyone)).json(), {
    agents: [
      { address: "mini/t9", name: "Invented Wren", face: null, status: "done", pronouns: "ze/zir", stopped: true, queued: { waiting: 1, aside: 0 } },
      { address: "far/t2", name: "Invented Far", face: null, status: "idle", pronouns: null, remote: true },
    ],
  });
  assert.deepEqual((await ask("/chorale/react/api/agents")).json().agents.map(Object.keys), Array(2).fill(["address", "name", "face", "status"]));
});

test("a profile has the singer's own words, and says where the details are when it can't give them", async (t) => {
  const { world, ask } = await stage(t);
  world.agents = invented;
  assert.deepEqual((await ask(about)).json(), {
    address: "mini/t9", name: "Invented Wren", face: null, status: "done", app: "codex", stopped: true,
    gender: "Neutral", pronouns: "ze/zir", story: { about: "Hums the alto line.", keepsake: null, memories: [] }, kept: "unsure",
  });
  assert.deepEqual((await ask(about.replace("mini%2Ft9", "far%2Ft2"))).json(), {
    address: "far/t2", name: "Invented Far", face: null, status: "idle", app: "codex", remote: true, gender: null, pronouns: null, story: null, kept: "elsewhere",
  });
  const known = { command: "codex resume made-up", session: "made-up", earlier: ["older"], folders: ["/made-up/SECRET"] };
  world.conversation = async (address) => (address === "mini/t9" ? known : null);
  const { folders, ...resume } = known;
  const said = (await ask(about)).json();
  assert.deepEqual([said.where, said.resume, "kept" in said], ["secret folder", resume, false]);
  world.private = true;
  const closed = await ask(about);
  assert.equal(closed.json().kept, "private");
  assert.doesNotMatch(closed.text, /made-up|older|secret folder/i);
  // The list, the conversation and the read-only look still have none of it.
  world.private = false;
  for (const path of [everyone, talk, "/chorale/react/api/agents"]) assert.doesNotMatch((await ask(path)).text, /codex resume|secret folder/, path);
  assert.equal((await ask(about.replace("t9", "t8"))).status, 404);
  assert.equal((await ask(about.replace("mini%2Ft9", "%zz"))).status, 503);
});

test("usage passes on each plan's limits and nothing else a program reported", async (t) => {
  const { world, ask } = await stage(t);
  const limit = { name: "5 hours", used: 40, resetsAt: 9, minutes: 300, at: 5 };
  world.usage = () => [{ app: "codex", name: "Codex", email: "secret", limits: [{ ...limit, account: "secret" }] }];
  assert.deepEqual((await ask(left)).json(), { plans: [{ name: "Codex", limits: [limit] }] });
  world.usage = () => { throw Error("asleep"); };
  assert.equal((await ask(left)).status, 503);
});

test("the list, profiles and usage need the switch and the grant, and only read", async (t) => {
  const on = await stage(t), off = await stage(t, { CHORALE_REACT_SEND: "0" });
  on.world.agents = off.world.agents = invented;
  on.world.usage = off.world.usage = () => [];
  for (const path of [everyone, about, left]) {
    assert.equal((await on.ask(path)).status, 200, path);
    assert.equal((await off.ask(path)).status, 404, path);
    assert.equal((await on.post({}, path)).status, 405, path);
    for (const wrong of [{ "tailscale-user-login": "someone" }, { "tailscale-app-capabilities": undefined }, { host: "other.example" }])
      assert.equal((await on.ask(path, { headers: { ...own, ...wrong } })).status, 403, path);
  }
});

test("messages for singers who have gone come with the list for sending, apart by recipient, and go only one at a time", async (t) => {
  const { world, ask, post, message } = await stage(t);
  const lark = talk.replace("t9", "t10");
  Object.assign(world, { status: "working", otherName: "Invented Wren", agents: invented });
  assert.equal((await post(await message({ queue: true }))).status, 200);
  const other = (await ask(lark)).json();
  assert.equal((await post({ key: other.key, draftKey: other.draftKey, id: randomUUID(), text: "The lantern one.", queue: true }, lark)).status, 200);
  // One of the two is still here, and the other left with the same name and the same words.
  const here = (await ask(everyone)).json();
  assert.deepEqual(here.agents[0].queued, { waiting: 1, aside: 0 });
  assert.equal(here.unsent.length, 1);
  world.agents = [];
  const { agents, unsent } = (await ask(everyone)).json();
  assert.deepEqual(agents, []);
  assert.deepEqual(unsent.map(({ name, items }) => [name, items.map(({ id, ...item }) => item)]), Array(2).fill(["Invented Wren", [{ text: "The lantern one.", photos: 0 }]]));
  const [one, two] = unsent.map(({ items }) => items[0].id);
  assert.notEqual(one, two);
  for (const path of ["/chorale/react/api/agents", "/chorale/react/api/agents/mini%2Ft9"])
    assert.doesNotMatch((await ask(path)).text, /lantern one|unsent/, "the read-only look never has them");
  assert.equal((await ask(everyone, { headers: { ...own, "tailscale-app-capabilities": undefined } })).text, "");
  assert.equal((await post({ remove: one }, list, { ...write, "x-chorale": undefined })).status, 403);
  assert.equal((await post({ remove: one }, list, { ...write, "tailscale-user-login": "someone" })).status, 403);
  assert.equal((await post({ remove: one }, list)).status, 200);
  assert.deepEqual((await ask(everyone)).json().unsent.map(({ items }) => items.map(({ id }) => id)), [[two]]);
  // Said twice, it takes nothing else.
  await post({ remove: one }, list);
  assert.equal((await ask(everyone)).json().unsent.length, 1);
  assert.equal((await post({ remove: two }, list)).status, 200);
  assert.equal("unsent" in (await ask(everyone)).json(), false);
  assert.deepEqual(world.sent, []);
});

test("push alerts go through the sending switch, grant gate, and write guards", async (t) => {
  const { ask, post } = await stage(t);
  const sub = { endpoint: "https://push.example/device-1", keys: { p256dh: "k", auth: "a" } };
  const choices = { needs: true, finishes: true, quiet: { from: "22:00", to: "07:00", zone: "America/New_York" } };

  // Denied without grant, wrong login, wrong host, or cross-site fetch.
  for (const bad of [
    { "tailscale-app-capabilities": "{}" },
    { "tailscale-user-login": "someone" },
    { host: "elsewhere.example" },
    { "sec-fetch-site": "cross-site" },
  ]) {
    assert.equal((await ask(pushPath, { headers: { ...own, ...bad } })).status, 403);
    assert.equal((await post({ ...sub, choices }, pushPath, { ...write, ...bad })).status, 403);
  }
  for (const bad of [{ origin: undefined }, { origin: "https://elsewhere.example" }, { "x-chorale": undefined }, { "content-type": "text/plain" }]) {
    assert.equal((await post({ ...sub, choices }, pushPath, { ...write, ...bad })).status, 403);
  }

  // Valid GET returns public key; POST saves choices and supports off: true.
  assert.deepEqual((await ask(pushPath)).json(), { publicKey: "BTestPublicKey" });
  const saved = await post({ ...sub, choices }, pushPath);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json().choices, choices);
  assert.equal((await post({ endpoint: sub.endpoint, off: true }, pushPath)).status, 200);

  // Off when CHORALE_REACT_SEND is off or push is not configured.
  const sendOff = await stage(t, { CHORALE_REACT_SEND: "0" });
  assert.equal((await sendOff.ask(pushPath)).status, 404);
  assert.equal((await sendOff.post(sub, pushPath)).status, 405);
  const noPush = await stage(t, { CHORALE_REACT_SEND: "1", withPush: false });
  assert.equal((await noPush.ask(pushPath)).status, 404);
});

test("the Green Room is read, answered and reacted to by the phone's own rules, and only with sending on", async (t) => {
  const { world, ask, post, hall } = await stage(t);
  const id = "1766000000001-0123456789ab", session = "session-made-up-one";
  await writeNote(hall.folder, {
    v: 1, id, at: 1766000000001, text: "The lantern song is ready.", to: "Cami", project: "songs", links: [],
    author: { name: "Invented Wren", face: null, app: "codex", session, verified: true },
  });
  const first = await ask(roomPath);
  assert.equal(first.status, 200);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.deepEqual(first.json().notes.map(({ id, text, author }) => [id, text, author.name]), [[id, "The lantern song is ready.", "Invented Wren"]]);

  const clientId = randomUUID(), note = { text: "Lovely.", re: id, clientId };
  const both = await Promise.all([post(note, roomPath), post(note, roomPath)]);
  assert.deepEqual(both.map(({ status }) => status), [200, 200]);
  const mine = both[0].json().note;
  assert.deepEqual([mine.author.cami, mine.answering], [true, { id, name: "Invented Wren" }]);
  // Both went to the made-up room, under the made-up key.
  assert.equal((await noteIds(hall.folder)).length, 2);
  await access(hall.keyPaths.keyPath);
  assert.equal((await post({ id, mark: "thanks" }, roomPath + "/react")).json().reactions[0].mark, "thanks");
  const after = await ask(roomPath);
  assert.deepEqual(after.json().notes.map((n) => [n.text, n.reactions?.map((r) => r.mark)]), [["The lantern song is ready.", ["thanks"]], ["Lovely.", undefined]]);
  assert.deepEqual((await ask(`${roomPath}?before=${mine.id}`)).json().notes.map((n) => n.id), [id]);
  // Nothing says which conversation wrote a note, or how hers are signed.
  for (const { text } of [first, after, ...both]) assert.doesNotMatch(text, /session|"sig"/);

  for (const path of [roomPath, roomPath + "/react"]) {
    const body = path === roomPath ? { text: "No.", clientId: randomUUID() } : { id, mark: "smile" };
    for (const bad of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { host: "elsewhere.example" }, { "sec-fetch-site": "cross-site" }]) {
      assert.equal((await ask(path, { headers: { ...own, ...bad } })).status, 403);
      assert.equal((await post(body, path, { ...write, ...bad })).status, 403);
    }
    for (const bad of [{ origin: undefined }, { origin: "https://elsewhere.example" }, { "x-chorale": undefined }, { "content-type": "text/plain" }])
      assert.equal((await post(body, path, { ...write, ...bad })).status, 403);
  }
  assert.deepEqual((await ask(roomPath)).json(), after.json());
  assert.deepEqual([world.sent, world.typed], [[], []]);

  const off = await stage(t, { CHORALE_REACT_SEND: "0" });
  for (const path of [roomPath, roomPath + "/react"]) {
    assert.equal((await off.ask(path)).status, 404);
    assert.equal((await off.post({ text: "No.", clientId }, path)).status, 405);
  }
});

const react = "/chorale/react/api/";
test("projects, the ones kept elsewhere and their margins go through the phone's own rules, and only where sending is on", async (t) => {
  // A project nobody knows is looked for in the private selection too, so the check is given an empty one.
  const before = process.env.CHORALE_SHELF, none = join(tmpdir(), "no-such-shelf-" + randomUUID());
  process.env.CHORALE_SHELF = none;
  t.after(() => (before === undefined ? delete process.env.CHORALE_SHELF : (process.env.CHORALE_SHELF = before)));
  t.mock.method(console, "error", () => {});
  const { world, ask, post } = await stage(t);
  world.chorale = () => '{"version":1,"projects":[{"id":"chorale-green-room"}]}';
  world.elsewhere = () => '{"projects":[{"id":"kettle"}],"unread":1}';
  assert.deepEqual((await ask(react + "projects")).json().projects, [{ id: "chorale-green-room" }]);
  assert.deepEqual((await ask(react + "shelf")).json(), { projects: [{ id: "kettle" }], unread: 1 });
  const note = { id: "chorale-green-room", text: "The invented lantern goes here." };
  assert.deepEqual((await post(note, react + "margins")).json().notes.map(({ author, text }) => [author, text]), [["Cami", note.text]]);
  assert.equal((await ask(react + "margins?id=chorale-green-room")).json().notes.length, 1);
  assert.deepEqual([(await ask(react + "margins?id=nobody-knows")).status, (await ask(react + "margins?id=..%2Fx")).status], [404, 400]);
  assert.equal((await post({ ...note, author: "Kit" }, react + "margins")).status, 400);

  for (const change of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { host: "elsewhere.example" }, { "sec-fetch-site": "cross-site" }]) {
    for (const path of ["projects", "shelf", "margins?id=chorale-green-room"])
      assert.deepEqual([(await ask(react + path, { headers: { ...own, ...change } })).status, path], [403, path]);
    assert.equal((await post(note, react + "margins", { ...write, ...change })).status, 403);
  }
  for (const change of [{ origin: "https://elsewhere.example" }, { origin: undefined }, { "x-chorale": undefined }])
    assert.equal((await post(note, react + "margins", { ...write, ...change })).status, 403);
  for (const path of ["projects", "shelf"]) assert.equal((await post({}, react + path)).status, 403);
  assert.equal((await ask(react + "margins?id=chorale-green-room")).json().notes.length, 1, "nothing refused was kept");
  assert.equal((await ask(react + "projects/x")).status, 404);

  // Trouble with one shelf never hides the other, and a reason stays on the Mac.
  world.elsewhere = () => { throw Error("SECRET place"); };
  assert.deepEqual([(await ask(react + "shelf")).status, (await ask(react + "shelf")).text, (await ask(react + "projects")).status], [503, "", 200]);
  // A note being edited can't be vouched for. The last shelf that could is still true enough to show.
  world.chorale = () => { throw Error("SECRET place"); };
  assert.deepEqual((await ask(react + "projects")).json().projects, [{ id: "chorale-green-room" }]);

  const off = await stage(t, {});
  for (const path of ["projects", "shelf", "margins?id=chorale-green-room"]) assert.equal((await off.ask(react + path)).status, 404);
  assert.equal((await off.post(note, react + "margins")).status, 405);
});

test("the list says which singer is June, and says it of nobody else", async (t) => {
  const { world, ask } = await stage(t);
  world.agents = [{ address: "t1", name: "June", status: "idle", pinned: true }, { address: "t2", name: "June", status: "idle", pinned: false }];
  assert.deepEqual((await ask(react + "talk/agents")).json().agents.map(({ address, june }) => [address, june]), [["t1", true], ["t2", undefined]]);
  assert.equal("june" in (await ask(react + "agents")).json().agents[0], false, "the read-only look has no use for it");
});

test("the way back to someone who has gone needs the switch and the grant, and takes one act on one ID", async (t) => {
  const { world, ask, post } = await stage(t);
  const id = "1893456000000-0123456789ab";
  world.away = () => ({ singers: [{ id: "made-up", name: "Invented Wren", canCall: true }], june: { running: true } });
  assert.deepEqual((await ask(react + "away")).json(), world.away());
  for (const change of [{ "tailscale-app-capabilities": "{}" }, { "tailscale-user-login": "someone" }, { host: "elsewhere.example" }, { "sec-fetch-site": "cross-site" }]) {
    assert.deepEqual([(await ask(react + "away", { headers: { ...own, ...change } })).status, (await post({ id, act: "call" }, react + "away", { ...write, ...change })).status], [403, 403]);
  }
  for (const change of [{ origin: "https://elsewhere.example" }, { origin: undefined }, { "x-chorale": undefined }])
    assert.equal((await post({ id, act: "call" }, react + "away", { ...write, ...change })).status, 403);
  for (const body of [{ id, act: "home" }, { id, act: "stay" }, { id: "../t9", act: "call" }, { act: "call" }, { id, act: "call", command: "x" }])
    assert.equal((await post(body, react + "away")).status, 400);
  assert.deepEqual(world.typed, []);
  assert.equal((await post({ id, act: "call" }, react + "away")).status, 200);
  assert.deepEqual(world.typed, [[id, "call"]]);
  assert.equal((await ask(react + "home")).status, 404, "the phone's wider address isn't here");
  world.away = () => { throw Error("SECRET place"); };
  assert.deepEqual([(await ask(react + "away")).status, (await ask(react + "away")).text], [503, ""]);
  const off = await stage(t, {});
  assert.deepEqual([(await off.ask(react + "away")).status, (await off.post({ id, act: "call" }, react + "away")).status], [404, 405]);
});
