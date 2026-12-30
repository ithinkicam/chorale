import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentSource } from "../../../../scripts/phone-source.js";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { linksApi } from "../../../../scripts/phone/answers/links/api.js";
import { linkCollector } from "../../../../scripts/phone/answers/links/collect.js";
import { inPrivateFolder } from "../../../../shared/choir/room/left.js";
import { linkStore } from "../../../../shared/choir/room/records/links/store.js";
import { temporary } from "../../../tidy/temporary.js";

const host = "mac.example";
const good = { host, "tailscale-user-login": "owner", "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) };
const writing = { ...good, origin: "https://" + host, "content-type": "application/json", "x-chorale": "1" };
const newStore = () => linkStore({ root: join(temporary("links-"), "records"), closed: async () => false });
const targets = async (store) => (await store.find({ all: true })).map(({ target }) => target).sort();

/** Made-up singers and a collector over them. Each says what is in `said`. */
function choir(said, store = newStore()) {
  const world = { store, warned: [], opened: [], private: [], singers: Object.keys(said).map((address) => ({ address, name: address, app: "codex", status: "idle", turn: 1 })), said };
  world.tick = linkCollector({
    resting: async () => world.singers,
    open: async (address) => {
      world.opened.push(address);
      if (said[address] === "never") return new Promise(() => {});
      if (said[address] === "broken") throw Error("/private/words");
      return said[address] && { keeping: () => ({ session: address + "-session", folders: world.nowhere === address ? [] : ["/work"] }), wrote: async () => [{ text: said[address], at: 5 }], writes: async () => [] };
    },
    store, ours: [host], isPrivate: async (session) => world.private.includes(session), warn: (words) => world.warned.push(words), patience: 50,
  });
  return world;
}

test("A singer's links are kept when they stop, and read again only after another turn", async () => {
  const world = choir({ wren: "The [plan](docs/plan.md)", robin: "See https://birds.example/wool" });
  world.singers[1].status = "working";
  // Twice, because the last words can reach the transcript just after the singer stops.
  for (let i = 0; i < 4; i++) await world.tick();
  assert.deepEqual([await targets(world.store), world.opened], [["/work/docs/plan.md"], ["wren", "wren"]]);
  Object.assign(world.singers[1], { status: "done", turn: 2 });
  await world.tick();
  assert.deepEqual([await targets(world.store), world.opened], [["/work/docs/plan.md", "https://birds.example/wool"], ["wren", "wren", "robin"]]);
});

test("Private conversations, Lyra, and those nobody can place are left alone", async () => {
  const link = "https://birds.example/", world = choir({ wren: link + "a", robin: link + "b", owl: link + "c", lark: null });
  world.private = ["wren-session"];
  world.singers[1].app = "opencode";
  world.nowhere = "owl";
  await world.tick();
  assert.deepEqual([await targets(world.store), world.opened], [[], ["wren", "owl", "lark"]]);
});

test("Turned off, no conversation is even opened", async () => {
  const world = choir({ wren: "https://birds.example/" });
  await world.store.collect(false);
  await world.tick();
  assert.deepEqual(world.opened, []);
  await world.store.collect(true);
  await world.tick();
  assert.equal((await targets(world.store)).length, 1);
});

test("One conversation that can't be read doesn't stop the rest, is tried again, and isn't quoted", async () => {
  const world = choir({ wren: "broken", robin: "https://birds.example/" });
  await world.tick();
  await world.tick();
  assert.deepEqual([(await targets(world.store)).length, world.opened], [1, ["wren", "robin", "wren", "robin"]]);
  assert.doesNotMatch(world.warned.join(), /private|words/);
});

test("A conversation that isn't there yet is looked for again, and not for ever", async () => {
  const world = choir({ wren: null });
  await world.tick();
  await world.tick();
  await world.tick();
  world.said.wren = "https://birds.example/";
  await world.tick();
  assert.equal((await targets(world.store)).length, 1);
  const never = choir({ lark: null });
  for (let i = 0; i < 40; i++) await never.tick();
  assert.equal(never.opened.length, 10);
});

test("One that never answers holds up nobody, and is asked only once", async () => {
  const world = choir({ wren: "never", robin: "https://birds.example/" });
  await world.tick();
  await world.tick();
  assert.deepEqual([(await targets(world.store)).length, world.opened], [1, ["wren", "robin", "robin"]]);
});

test("One found late still gets a second look for late words", async () => {
  const world = choir({ wren: null });
  await world.tick();
  world.said.wren = "https://birds.example/";
  await world.tick();
  world.said.wren = "https://birds.example/ https://nests.example/";
  await world.tick();
  assert.equal((await targets(world.store)).length, 2);
});

test("One that always takes too long isn't read for ever", async () => {
  const store = newStore();
  let answer, kept;
  const slow = { ...store, add: async (...link) => (await answer, await store.add(...link), kept()) };
  const world = choir({ wren: "https://birds.example/" }, slow);
  for (let i = 0; i < 4; i++) {
    let release;
    answer = new Promise((done) => (release = done));
    const over = new Promise((done) => (kept = done)), before = world.opened.length;
    // Given up on here, and finished only afterwards.
    await world.tick();
    release();
    if (world.opened.length === before) break;
    await over;
    await new Promise(setImmediate);
  }
  assert.deepEqual([(await targets(store)).length, world.opened.length, world.warned.length], [1, 2, 2]);
});

test("Only the singer's own words are read, not Cami's or what a tool said", async () => {
  const path = join(temporary("transcript-"), "a.jsonl"), row = (type, content, second) => JSON.stringify({ type, uuid: `0000000${second}-1111-4111-8111-111111111111`, timestamp: `2026-12-28T12:00:0${second}.000Z`, message: { content } });
  writeFileSync(path, [
    row("user", "Look at https://cami.example/", 1),
    row("assistant", [{ type: "text", text: "Here is https://wren.example/" }, { type: "tool_use", id: "a", name: "Bash", input: { command: "curl https://tool.example/" } }], 2),
    row("user", [{ type: "tool_result", tool_use_id: "a", content: "https://result.example/" }], 3),
  ].join("\n") + "\n");
  const { execFile } = await import("node:child_process"), { promisify } = await import("node:util");
  const run = async (file, args) => ({ code: 0, ...(await promisify(execFile)(file, args)) });
  const wren = { address: "t1", name: "Wren", created: 1, pid: 2, session: "s", path, cwd: "/work", run };
  const claude = agentSource({ ...wren, app: "claude-code", how: "claude" });
  assert.deepEqual(await claude.wrote(), [{ text: "Here is https://wren.example/", at: Date.parse("2026-12-28T12:00:02Z") }]);
  const said = (type, message, second) => JSON.stringify({ timestamp: `2026-12-28T12:00:0${second}.000Z`, type: "event_msg", payload: { type, message } });
  writeFileSync(path, [
    said("user_message", "Look at https://cami.example/", 1), said("agent_message", "Here is https://robin.example/", 2),
    JSON.stringify({ timestamp: "2026-12-28T12:00:03.000Z", type: "response_item", payload: { type: "function_call_output", call_id: "a", output: "https://result.example/" } }),
  ].join("\n") + "\n");
  const codex = agentSource({ ...wren, app: "codex" });
  assert.deepEqual((await codex.wrote()).map(({ text }) => text), ["Here is https://robin.example/"]);
});

/** The address the page asks, in front of a store that already holds three links. */
async function serve(t, { store = newStore(), more = [], ...parts } = {}) {
  const folder = mkdtempSync(join(temporary("made-"), "a-")), path = join(folder, "plan.md");
  writeFileSync(path, "The plan");
  await store.add({ session: "s", folder, singer: "Wren", at: 5 }, [{ target: path, words: "The plan", made: true }, { target: join(folder, "gone.png"), words: "A nest", made: true }, { target: "https://birds.example/", words: "Birds", made: false }, ...more.map((name) => ({ target: join(folder, name), words: name, made: true }))]);
  const api = linksApi({ host, login: "owner", granted: grantGate("1", { host, login: "owner" }), store, isPrivate: inPrivateFolder, read: async () => "null", draw: async () => null, ...parts });
  const server = createServer(api).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { request } = await import("node:http");
  const ask = (query = "", { method = "GET", headers = good, body } = {}) => new Promise((resolve, reject) =>
    request({ port: server.address().port, host: "127.0.0.1", path: "/chorale/api/links" + query, method, headers: Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) }, (res) => {
      let text = "";
      res.on("data", (part) => (text += part)).on("end", () => resolve({ status: res.statusCode, body: res.headers["content-type"] === "image/jpeg" ? text : text && JSON.parse(text) }));
    }).on("error", reject).end(body));
  const post = (act, headers = writing, query) => ask(query, { method: "POST", headers, body: JSON.stringify(act) });
  return { store, folder, path, ask, post };
}
const names = ({ body }) => body.links.map(({ words, missing }) => (missing ? words + ", gone" : words)).sort();

test("The page finds links by words or singer, and is told when a file has gone", async (t) => {
  const { ask, folder } = await serve(t);
  assert.deepEqual(names(await ask()), ["A nest, gone", "The plan"]);
  assert.deepEqual(names(await ask("?all=1")), ["A nest, gone", "Birds", "The plan"]);
  assert.deepEqual([names(await ask("?words=plan+wren&singer=Wren")), names(await ask("?singer=Wre"))], [["The plan"], []]);
  rmSync(folder, { recursive: true });
  assert.deepEqual(names(await ask()), ["A nest, gone", "The plan, gone"]);
  for (const query of ["?owner=robin", "?words=" + "a".repeat(201)]) assert.equal((await ask(query)).status, 400, query);
});

test("The page can forget one or all, and turn collecting off", async (t) => {
  const { ask, post, store } = await serve(t);
  const { id } = (await ask("?words=nest")).body.links[0];
  assert.deepEqual(names(await post({ forget: id })), ["The plan"]);
  assert.equal((await post({ collect: false })).body.collecting, false);
  assert.deepEqual((await post({ forgetAll: true })).body, { collecting: false, links: [], more: false });
  assert.deepEqual(await targets(store), []);
  for (const act of [{}, null, [], { forget: "../x" }, { forgetAll: 1 }, { collect: "no" }, { forget: id, collect: true }]) assert.equal((await post(act)).status, 400, JSON.stringify(act));
});

test("Only Cami's own device with the grant can read or change links", async (t) => {
  const { ask, post, store } = await serve(t);
  for (const wrong of [{ "tailscale-app-capabilities": undefined }, { "tailscale-user-login": "someone" }, { host: "other.example" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }]) {
    assert.deepEqual(await ask("", { headers: { ...good, ...wrong } }), { status: 403, body: "" });
    assert.equal((await post({ forgetAll: true }, { ...writing, ...wrong })).status, 403);
  }
  for (const wrong of [{ origin: undefined }, { "x-chorale": undefined }, { "content-type": "text/plain" }]) assert.equal((await post({ forgetAll: true }, { ...writing, ...wrong })).status, 403);
  assert.equal((await ask("", { method: "DELETE", headers: writing })).status, 403);
  assert.equal((await post({ forgetAll: true }, writing, "?all=1")).status, 400);
  assert.equal((await targets(store)).length, 3);
});

test("A note opens only when the project reader offers it, and is asked for by its real place", async (t) => {
  const asked = [], offered = { value: true };
  const read = async (args) => {
    asked.push(args);
    if (args[0] === "--meant") return offered.value ? JSON.stringify({ id: "nest", key: "k", same: false }) : "null";
    return JSON.stringify({ name: "Plan", place: "plan.md", text: "# Plan", updated: 1 });
  };
  const { ask, folder, path } = await serve(t, { read, more: ["page.html"] });
  const { links } = (await ask()).body, idOf = (words) => links.find((one) => one.words === words).id;
  assert.deepEqual(links.map(({ words, opens }) => [words, opens]).sort(), [["A nest", null], ["The plan", "text"], ["page.html", null]]);
  assert.deepEqual(await ask("/text?id=" + idOf("The plan")), { status: 200, body: { name: "Plan", place: "plan.md", text: "# Plan", same: false } });
  assert.deepEqual(asked, [["--meant", path, folder], ["nest", "k"]]);
  offered.value = false;
  for (const query of ["/text?id=" + idOf("The plan"), "/text?id=" + idOf("page.html"), "/picture?id=" + idOf("The plan"), "/text?id=" + "a".repeat(64), "/text?id=../x", "/text"]) assert.equal((await ask(query)).status, 404, query);
  assert.equal((await ask(`/text?id=${idOf("The plan")}&path=/etc/hosts`)).status, 400);
  assert.ok(!links.some((one) => "folder" in one));
});

test("A picture opens from where it really is, and never from a private folder", async (t) => {
  let hidden = false;
  const store = linkStore({ root: join(temporary("links-"), "records"), closed: async (_, path) => hidden || inPrivateFolder(path) }), drawn = [];
  const { ask, folder } = await serve(t, { store, more: ["nest.png", "later.png"], draw: async (path) => (drawn.push(path), "a picture") });
  writeFileSync(join(folder, "nest.png"), "");
  writeFileSync(join(folder, "later.png"), "");
  const { links } = (await ask()).body, picture = (words) => ask("/picture?id=" + links.find((one) => one.words === words).id);
  assert.deepEqual(await picture("nest.png"), { status: 200, body: "a picture" });
  assert.deepEqual(drawn, [join(realpathSync(folder), "nest.png")]);
  // Moved somewhere private since, with a link left in its place.
  mkdirSync(join(folder, "medical"));
  writeFileSync(join(folder, "medical/later.png"), "");
  rmSync(join(folder, "later.png"));
  symlinkSync("medical/later.png", join(folder, "later.png"));
  assert.equal((await picture("later.png")).status, 404);
  hidden = true;
  assert.equal((await picture("nest.png")).status, 404, "its conversation is private now");
  assert.equal(drawn.length, 1);
});

test("What becomes private while it is being read isn't sent", async (t) => {
  let hidden = false;
  const store = linkStore({ root: join(temporary("links-"), "records"), closed: async () => hidden });
  const { ask, folder } = await serve(t, {
    store, more: ["nest.png"],
    draw: async () => ((hidden = true), "a picture"),
    read: async ([id]) => (id === "--meant" ? JSON.stringify({ id: "nest", key: "k", same: true }) : ((hidden = true), JSON.stringify({ name: "Plan", text: "# Plan" }))),
  });
  writeFileSync(join(folder, "nest.png"), "");
  const { links } = (await ask()).body, idOf = (words) => links.find((one) => one.words === words).id;
  for (const path of ["/picture?id=" + idOf("nest.png"), "/text?id=" + idOf("The plan")]) {
    hidden = false;
    assert.deepEqual(await ask(path), { status: 404, body: "" });
  }
});

test("A picture too large or damaged says which, and any other trouble says nothing", async (t) => {
  let error;
  const { ask, folder } = await serve(t, { more: ["nest.png"], draw: async () => { throw error; } });
  writeFileSync(join(folder, "nest.png"), "");
  const { id } = (await ask("?words=nest.png")).body.links[0];
  for (const [thrown, status] of [[Object.assign(Error(), { status: 413 }), 413], [Object.assign(Error(), { status: 422 }), 422], [Error("/private/words"), 503]]) {
    error = thrown;
    assert.deepEqual(await ask("/picture?id=" + id), { status, body: "" });
  }
});
