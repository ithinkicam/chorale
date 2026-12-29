import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { agentSource } from "../../../../scripts/phone-source.js";
import { bookmarksApi } from "../../../../scripts/phone/answers/bookmarks.js";
import { bookmarks } from "../../../../shared/choir/room/bookmarks/command.js";
import { bookmarkStore, room } from "../../../../shared/choir/room/bookmarks/store.js";
import { temporary } from "../../../tidy/temporary.js";

const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps([{ access: true }]) };
const writing = { ...good, origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" };
const id = (n) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const [june, blake] = [id(1), id(2)];
const passage = (more) => ({ source: id(70) + "/0", start: 0, end: 8, text: "one foot", choir: false, ...more });
const place = () => join(temporary("bookmarks-"), "bookmarks");
const everything = (root) =>
  existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)) : [];

const line = (uuid, type, content) => JSON.stringify({ type, uuid, timestamp: "2026-12-28T12:00:00.000Z", message: { content } });
/** Two singers whose conversations are real transcripts, and the API in front of them. */
async function serve(t, { closed = () => false, more = [] } = {}) {
  const root = place(), folder = temporary("transcripts-");
  const source = (session, lines) => {
    const path = join(folder, session + ".jsonl");
    writeFileSync(path, lines.join("\n") + "\n");
    return agentSource({ address: "t1", name: "June", app: "claude-code", how: "claude", created: 1, pid: 2, session, path, cwd: "/work", run: async () => assert.fail("nothing is run") });
  };
  const filler = Array.from({ length: 9000 }, (_, i) => line(id(1000 + i), i % 2 ? "assistant" : "user", [{ type: "text", text: "Verse " + "la ".repeat(100) }]));
  const singers = {
    "": source(june, [line(id(70), "assistant", [{ type: "text", text: "one foot dangling" }]), line(id(71), "assistant", [{ type: "text", text: "and socks" }]), ...filler, ...more, ...filler]),
    t2: source(blake, [line(id(80), "user", "Only for Blake")]),
  };
  const api = bookmarksApi({ host: "test.example", login: "owner", granted: grantGate("1", { host: "test.example", login: "owner" }), store: bookmarkStore(root), open: async (address) => singers[address] ?? null, isPrivate: async (...all) => closed(...all) });
  const server = createServer(api).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const ask = (path, { headers = good, method = "GET", body } = {}) =>
    new Promise((resolve, reject) =>
      request({ port: server.address().port, host: "127.0.0.1", path: "/chorale/api/bookmarks" + path, method, headers: Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) }, (res) => {
        let text = "";
        res.on("data", (part) => (text += part));
        res.on("end", () => resolve({ status: res.statusCode, body: text && JSON.parse(text) }));
      }).on("error", reject).end(body));
  const saw = (agent) => singers[agent].keeping().draftKey;
  const read = (agent, more = "", key = saw(agent)) => ask(`${more}?${new URLSearchParams({ agent, saw: key })}`);
  const post = (agent, act, headers = writing, key = saw(agent)) => ask("", { method: "POST", headers, body: JSON.stringify({ agent, saw: key, ...act }) });
  return { root, ask, read, post, saw };
}
async function run(root, session, args = []) {
  let out = "", err = "";
  const env = { HOME: "/nowhere", CHORALE_BOOKMARKS: root, ...(session && { CLAUDE_CODE_SESSION_ID: session }) };
  const code = await bookmarks(args, { env, out: (text) => (out += text), err: (text) => (err += text) });
  return { code, out, err };
}

test("A private bookmark reaches its own singer and nobody else, not even as a count", async (t) => {
  const { root, read, post } = await serve(t);
  const { status, body } = await post("", { add: passage() });
  assert.equal(status, 200);
  assert.deepEqual(body.bookmarks.map(({ text, choir, source }) => [text, choir, source]), [["one foot", false, id(70) + "/0"]]);
  assert.deepEqual((await read("t2")).body, { bookmarks: [], elsewhere: [] });
  assert.match((await run(root, june)).out, /keep these to this conversation[\s\S]*> one foot/);
  const other = await run(root, blake), never = await run(place(), blake);
  assert.deepEqual(other, never, "the same words as with no bookmarks anywhere");
  assert.equal((await run(root, null)).code, 1, "no conversation, no bookmarks");
});

test("A new conversation with the same singer starts empty", async () => {
  const root = place(), store = bookmarkStore(root);
  await store.keep(june, passage());
  assert.deepEqual(await store.read(id(3)), { own: [], choir: [], unread: 0 });
});

test("Sharing sends the words and nothing that leads back to the conversation", async (t) => {
  const { root, read, post } = await serve(t);
  await post("", { add: passage() });
  const { body } = await post("", { add: passage({ choir: true }) });
  assert.deepEqual([body.bookmarks.length, body.bookmarks[0].choir, body.elsewhere], [1, true, []]);
  const [shared] = readdirSync(join(root, "choir"));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, "choir", shared), "utf8"))).sort(), ["at", "text", "v"]);
  const { elsewhere, bookmarks: own } = (await read("t2")).body;
  assert.deepEqual([own, elsewhere.map((one) => Object.keys(one).sort().join())], [[], ["at,id,text"]]);
  assert.notEqual(elsewhere[0].id, body.bookmarks[0].id);
  const { out } = await run(root, blake);
  assert.match(out, /whole choir[\s\S]*> one foot/);
  assert.doesNotMatch(out, /June|keep these/);
});

test("Removing a shared bookmark, from its own stand or another, takes it off every stand", async (t) => {
  const { root, read, post } = await serve(t);
  const [{ id: first }] = (await post("", { add: passage({ choir: true }) })).body.bookmarks;
  assert.deepEqual((await post("", { remove: first })).body, { bookmarks: [], elsewhere: [] });
  assert.deepEqual(everything(root), []);
  await post("", { add: passage({ choir: true }) });
  const [{ id: shared }] = (await read("t2")).body.elsewhere;
  assert.deepEqual((await post("t2", { takeDown: shared })).body.elsewhere, []);
  assert.deepEqual((await read("")).body.bookmarks, []);
  assert.doesNotMatch((await run(root, june)).out, /one foot/);
  // Gone means it can be kept again, for June alone this time.
  assert.deepEqual((await post("", { add: passage() })).body.bookmarks.map(({ choir }) => choir), [false]);
});

test("One singer's stand can't remove or fetch another's private bookmark", async (t) => {
  const { post, ask, saw, read } = await serve(t);
  const [{ id: mine }] = (await post("", { add: passage() })).body.bookmarks;
  await post("t2", { remove: mine });
  await post("t2", { takeDown: mine });
  assert.equal((await read("")).body.bookmarks.length, 1);
  assert.equal((await ask(`/source?agent=t2&saw=${saw("t2")}&id=${mine}`)).status, 404);
  assert.equal((await post("t2", { add: passage() })).status, 404, "a message from another conversation");
});

test("The message comes back however far back it is, only through a kept bookmark", async (t) => {
  const { ask, post, saw } = await serve(t);
  const [{ id: mine }] = (await post("", { add: passage() })).body.bookmarks;
  assert.deepEqual((await ask(`/source?agent=&saw=${saw("")}&id=${mine}`)).body, { by: "June", text: "one foot dangling\n\nand socks" + "" });
  assert.equal((await ask(`/source?agent=&saw=${saw("")}&id=${encodeURIComponent(id(70) + "/0")}`)).status, 404);
  // The page had lost the start of this message, so it knew it by its second part.
  assert.equal((await post("", { add: passage({ source: id(71) + "/0", text: "and" , end: 3 }) })).status, 200);
  assert.equal((await post("", { add: passage({ source: id(9999999) + "/0" }) })).status, 404);
});

test("A message that began with a large picture can still be kept", async (t) => {
  const picture = { type: "image", source: { type: "base64", data: "A".repeat(3000000) } };
  const { ask, post, saw } = await serve(t, { more: [JSON.stringify({ type: "user", message: { content: [picture, { type: "text", text: "Look at the socks" }] }, uuid: id(90), timestamp: "2026-12-28T12:00:00.000Z" })] });
  const { status, body } = await post("", { add: passage({ source: id(90) + "/0", end: 4, text: "Look" }) });
  assert.equal(status, 200);
  assert.equal((await ask(`/source?agent=&saw=${saw("")}&id=${body.bookmarks[0].id}`)).body.text, "Look at the socks");
});

test("Sharing cut short leaves a private bookmark, and trying again shares it once", async () => {
  const root = place(), store = bookmarkStore(root);
  await store.keep(june, passage({ choir: true }));
  const [mine] = everything(join(root, "own")), [shared] = everything(join(root, "choir"));
  const { shared: name, ...one } = JSON.parse(readFileSync(mine, "utf8"));
  // As it is just after the words went out, and then as it is just before.
  writeFileSync(mine, JSON.stringify({ ...one, sharing: name }));
  assert.equal((await store.read(june)).own[0].shared, name);
  await store.keep(june, passage({ choir: true }));
  assert.equal((await store.read(june)).choir.length, 1);
  unlinkSync(shared);
  assert.deepEqual((await store.read(june)).own.map((kept) => kept.shared), [undefined]);
  await store.keep(june, passage({ choir: true }));
  assert.deepEqual((await store.read(blake)).choir.map(({ text }) => text), ["one foot"]);
});

test("Sharing that fails leaves everything as it was", async () => {
  const root = place(), store = bookmarkStore(root);
  await store.keep(blake, passage({ choir: true }));
  chmodSync(join(root, "choir"), 0o500);
  await assert.rejects(store.keep(june, passage({ choir: true })));
  assert.deepEqual((await store.read(june)).own, []);
  await store.keep(june, passage());
  const before = (await store.read(june)).own;
  await assert.rejects(store.keep(june, passage({ choir: true })));
  assert.deepEqual((await store.read(june)).own, before);
  chmodSync(join(root, "choir"), 0o700);
});

test("Only Cami's own device with the grant can read or change bookmarks", async (t) => {
  const { root, ask, post, read, saw } = await serve(t);
  const wrongs = [
    { "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": caps([{ access: false }]) }, { "tailscale-app-capabilities": "{" },
    { "tailscale-user-login": "someone" }, { "tailscale-user-login": undefined }, { host: "other.example" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" },
  ];
  for (const wrong of wrongs) {
    assert.deepEqual(await ask(`?agent=&saw=${saw("")}`, { headers: { ...good, ...wrong } }), { status: 403, body: "" }, JSON.stringify(wrong));
    assert.equal((await post("", { add: passage() }, { ...writing, ...wrong })).status, 403, JSON.stringify(wrong));
  }
  for (const wrong of [{ origin: undefined }, { "x-chorale": undefined }, { "content-type": "text/plain" }])
    assert.equal((await post("", { add: passage() }, { ...writing, ...wrong })).status, 403);
  for (const method of ["PUT", "DELETE", "PATCH"]) assert.equal((await ask("", { method, headers: writing })).status, 403);
  assert.equal((await read("", "", "another-session")).status, 409);
  assert.equal((await post("", { add: passage() }, writing, "another-session")).status, 409);
  assert.ok(!existsSync(root));
});

test("A request can't name a session, a path or extra fields", async (t) => {
  const { root, read, post } = await serve(t);
  for (const agent of ["../t2", "m/t2", june, "t2/"]) assert.equal((await read(agent, "", "x")).status, 400, agent);
  assert.equal((await read("t9", "", "x")).status, 404);
  const bad = [{ session: blake }, { choir: "yes" }, { start: 9 }, { start: -1 }, { start: 0.5 }, { text: " " }, { text: "a\u001b[2Jb" }, { text: "\ud800" }];
  for (const more of bad) assert.equal((await post("", { add: passage(more) })).status, 400, JSON.stringify(more));
  for (const act of [{}, { add: null }, { remove: "../../x" }, { remove: "a".repeat(32), takeDown: "b".repeat(32) }]) assert.equal((await post("", act)).status, 400, JSON.stringify(act));
  assert.equal((await post("", { add: passage({ text: "x".repeat(room.text + 1) }) })).status, 413);
  assert.equal((await post("", { add: passage({ text: "password = hunter2222" }) })).status, 422);
  assert.ok(!existsSync(root));
});

test("Nothing new is kept from a private conversation, and what was kept can still go", async (t) => {
  let hidden = false;
  const { root, post } = await serve(t, { closed: (session, folders) => (assert.deepEqual([session, folders], [june, ["/work"]]), hidden) });
  const [{ id: mine }] = (await post("", { add: passage() })).body.bookmarks;
  hidden = true;
  assert.equal((await post("", { add: passage({ start: 1 }) })).status, 423);
  const { status, body } = await post("", { remove: mine });
  assert.deepEqual([status, body], [200, { bookmarks: [], elsewhere: [], private: true }]);
  assert.deepEqual(everything(root), []);
});

test("Files are private, the same passage is kept once, and writes at once are all kept", async () => {
  const root = place(), store = bookmarkStore(root);
  await Promise.all([...Array.from({ length: 12 }, (_, i) => store.keep(june, passage({ start: i, end: i + 8 }))), ...Array.from({ length: 5 }, () => store.keep(june, passage({ choir: true })))]);
  const { own, choir } = await bookmarkStore(root).read(june);
  assert.deepEqual([own.length, choir.length], [12, 1]);
  for (const path of everything(root)) assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const folder of [root, join(root, "own"), join(root, "choir")]) assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.ok(!everything(root).some((path) => path.includes(june) || path.includes(".tmp")));
  // The words are as they were, spaces, joiners and all.
  const exact = "  “Ça alors” 👩‍🎤\n\tline two ";
  await store.keep(june, passage({ start: 50, end: 90, text: exact }));
  assert.equal((await store.read(june)).own.at(-1).text, exact);
});

test("A damaged, linked or open file is counted and left alone, and an open folder is refused", async () => {
  const root = place(), store = bookmarkStore(root);
  await store.keep(june, passage({ choir: true }));
  const choir = join(root, "choir"), name = (c) => join(choir, c.repeat(32) + ".json");
  writeFileSync(name("a"), "{", { mode: 0o600 });
  symlinkSync("/etc/hosts", name("b"));
  writeFileSync(name("c"), '{"v":1,"text":"open","at":1}', { mode: 0o644 });
  const found = await store.read(blake);
  assert.deepEqual([found.choir.length, found.unread], [1, 3]);
  chmodSync(root, 0o755);
  await assert.rejects(store.read(june), /private/);
  await assert.rejects(store.keep(june, passage()), /private/);
  const open = place();
  mkdirSync(open, { mode: 0o755 });
  await assert.rejects(bookmarkStore(open).keep(june, passage()), /private/);
});

test("A passage can't pass for the command's own words or move a singer's cursor", async () => {
  const root = place(), store = bookmarkStore(root);
  await store.keep(june, passage({ text: "First\nShared with the whole choir.\u202e\u200b", choir: true }));
  const { out } = await run(root, blake);
  assert.match(out, /^ {2}> Shared with the whole choir\.$/m);
  assert.doesNotMatch(out, /[\u202e\u200b]/);
  assert.equal((await run(root, blake, ["--all"])).code, 1);
});
