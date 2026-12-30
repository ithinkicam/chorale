import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { peopleKey } from "../../shared/choir/people.js";
import { temporary } from "../../tests/tidy/temporary.js";
import { world, write } from "../own/made-up.js";
import { margins } from "./command.js";
import { marginsFolder, marginStore, room, wordsOf } from "./store.js";

const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps([{ access: true }]) };
const writing = { ...good, origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" };
const place = () => join(temporary("margins-"), "margins");
const from = (path) => fileURLToPath(new URL(path, import.meta.url));

/** The real server with invented private projects, and its general gate off. */
async function serve(t, prepare) {
  const made = world(), pin = join(made.root, "pin.json"), folder = join(made.root, "margins");
  write(pin, { host: "test.example", login: "owner" });
  prepare?.(made.root);
  const child = spawn(process.execPath, [from("../../scripts/phone-server.js")], {
    env: { HOME: made.root, CHORALE_PORT: "0", CHORALE_PIN: pin, CHORALE_SHELF: made.folder, CHORALE_LYRA: join(made.root, "lyra"), CHORALE_PROFILE: join(made.root, "cami"), CHORALE_QUEUE: join(made.root, "queue"), CHORALE_MARGINS: folder, NODE_OPTIONS: "--import=" + new URL("record-launches.mjs", import.meta.url).href },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  t.after(() => child.kill());
  const [port] = await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]);
  const ask = (path, { headers = good, method = "GET", body } = {}) =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, method, headers: Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined)) }, (res) => {
        let text = "";
        res.on("data", (part) => (text += part));
        res.on("end", () => resolve({ status: res.statusCode, body: text }));
      }).on("error", reject).end(body));
  const post = (value, headers = writing) => ask("/chorale/api/margins", { method: "POST", headers, body: typeof value === "string" ? value : JSON.stringify(value) });
  return { ask, post, folder, made };
}

test("Cami's note on a project she keeps elsewhere, or on Chorale's shelf, comes back as hers", async (t) => {
  const { ask, post, folder } = await serve(t);
  for (const id of ["pretend-garden", "new-reply"]) {
    assert.deepEqual(await ask("/api/margins?id=" + id), { status: 200, body: '{"notes":[]}' });
    const { status, body } = await post({ id, text: " Beans by the wall.\n\nAsk about string. " });
    assert.equal(status, 200);
    const { notes } = JSON.parse(body);
    assert.deepEqual(notes.map(({ author, text }) => [author, text]), [["Cami", "Beans by the wall.\n\nAsk about string."]]);
    assert.deepEqual(Object.keys(notes[0]).sort(), ["at", "author", "id", "text"]);
    assert.equal(notes[0].at, Number(notes[0].id.slice(0, 13)));
    assert.deepEqual(await ask("/chorale/api/margins?id=" + id), { status: 200, body });
  }
  assert.deepEqual(readdirSync(folder).sort(), ["new-reply", "pretend-garden"]);
});

test("Only Cami's own device with the grant can read or leave a note, even with the server's gate off", async (t) => {
  const { ask, post, folder } = await serve(t), note = { id: "pretend-garden", text: "Hello" };
  const wrongs = [
    { "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": caps([{ access: false }]) }, { "tailscale-app-capabilities": "{" },
    { "tailscale-user-login": "someone" }, { "tailscale-user-login": undefined }, { host: "other.example" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" },
  ];
  for (const wrong of wrongs) {
    assert.deepEqual(await ask("/api/margins?id=pretend-garden", { headers: { ...good, ...wrong } }), { status: 403, body: "" }, JSON.stringify(wrong));
    assert.deepEqual(await post(note, { ...writing, ...wrong }), { status: 403, body: "" }, JSON.stringify(wrong));
  }
  for (const wrong of [{ origin: undefined }, { "x-chorale": undefined }, { "content-type": "text/plain" }])
    assert.equal((await post(note, { ...writing, ...wrong })).status, 403, JSON.stringify(wrong));
  for (const method of ["PUT", "DELETE", "PATCH"]) assert.equal((await ask("/api/margins?id=pretend-garden", { method, headers: writing })).status, 403);
  assert.ok(!existsSync(folder));
});

test("A request can't name a path, an author or a project the server doesn't know", async (t) => {
  const { ask, post, folder, made } = await serve(t);
  for (const id of ["../wiki", "..", "%2e%2e", "a/b", "a%2Fb", "/etc", "", "New-Reply", "new-reply&path=x", "new-reply&id=other"])
    assert.deepEqual(await ask("/api/margins?id=" + id), { status: 400, body: "" }, id);
  assert.equal((await ask("/api/margins")).status, 400);
  assert.equal((await ask("/api/margins/new-reply")).status, 404);
  assert.deepEqual(await ask("/api/margins?id=no-such-project"), { status: 404, body: "" });
  assert.equal((await post({ id: "no-such-project", text: "Hello" })).status, 404);
  for (const bad of [
    { id: "../wiki", text: "Hello" }, { id: ["new-reply"], text: "Hello" }, { id: "new-reply" }, { id: "new-reply", text: "" }, { id: "new-reply", text: " \u200b\n" }, { id: "new-reply", text: 3 },
    { id: "new-reply", text: "Hello", author: "June" }, { id: "new-reply", text: "Hello", path: "/tmp" }, null, [], "{",
  ]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await post({ id: "new-reply", text: "a".repeat(room.text + 1) })).status, 413);
  assert.equal((await post({ id: "new-reply", text: "a".repeat(room.text * 20) })).status, 413);
  assert.ok(!existsSync(folder));
  chmodSync(made.file, 0o644);
  assert.deepEqual(await ask("/api/margins?id=pretend-garden"), { status: 503, body: "" });
  assert.equal((await ask("/api/margins?id=new-reply")).status, 200, "Chorale's own don't need the private list");
});

test("Notes sent together are all kept, in order, and one sent twice is kept once", async (t) => {
  const store = marginStore(place()), at = 1700000000000;
  const add = (text, now = at) => store.addOnce("quilt", "Cami", text, now);
  const texts = async () => (await store.read("quilt")).notes.map((note) => note.text);
  await Promise.all(["one", "two", "three"].map((text) => add(text)));
  assert.deepEqual(await texts(), ["one", "two", "three"]);
  await Promise.all([add("four"), add(" four "), add("four", at + 60000)]);
  assert.deepEqual(await texts(), ["one", "two", "three", "four"]);
  await add("two", at + 60000);
  assert.equal((await texts()).length, 4, "Another note in between makes no difference");
  await assert.rejects(add("  "));
  await add("four", at + 200000);
  assert.equal((await texts()).length, 5, "Said again later, it is a new note");

  const { ask, post } = await serve(t), id = "pretend-garden";
  await Promise.all(["a", "b", "b", "c"].map((text) => post({ id, text })));
  assert.deepEqual(JSON.parse((await ask("/api/margins?id=" + id)).body).notes.map((note) => note.text).sort(), ["a", "b", "c"]);
});

test("Several programs writing at once lose nothing", async () => {
  const folder = place(), script = `import { marginStore } from ${JSON.stringify(from("store.js"))};
    for (let i = 0; i < 15; i++) await marginStore(process.argv[1]).add("quilt", process.argv[2], "Note " + i);`;
  await Promise.all(["Wren", "Rowan", "Cami"].map((name) => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, folder, name])));
  const { notes, unread } = await marginStore(folder).read("quilt");
  assert.deepEqual([notes.length, new Set(notes.map((note) => note.id)).size, unread], [45, 45, 0]);
  for (const name of ["Wren", "Rowan", "Cami"]) assert.deepEqual(notes.filter((n) => n.author === name).map((n) => n.text), Array.from({ length: 15 }, (_, i) => "Note " + i));
  assert.ok(readdirSync(join(folder, "quilt")).every((name) => name.endsWith(".json")));
});

test("Notes are private files in one place for every checkout, and nothing is made by looking", async () => {
  const home = temporary("margins-home-"), folder = marginsFolder({ HOME: home }), store = marginStore(folder);
  assert.equal(folder, join(home, ".local/share/chorale/margins"));
  assert.throws(() => marginsFolder({ CHORALE_MARGINS: "near/here" }), /whole path/);
  assert.deepEqual(await store.read("quilt"), { notes: [], unread: 0 });
  assert.ok(!existsSync(folder));
  const { id } = await store.add("quilt", "Wren", "Blue");
  assert.deepEqual([folder, join(folder, "quilt"), join(folder, "quilt", id + ".json")].map((path) => statSync(path).mode & 0o777), [0o700, 0o700, 0o600]);
  for (const bad of ["../quilt", "", ".", "a/b", null]) await assert.rejects(store.read(bad));
  await assert.rejects(store.add("quilt", "Cami’s friend", "Hello"), /can't be kept/);
});

test("A damaged or linked note is counted and left alone, and an open folder is refused", async () => {
  const folder = place(), store = marginStore(folder), kept = await store.add("quilt", "Wren", "Blue");
  const at = (n) => join(folder, "quilt", `170000000000${n}-aaaaaaaaaaaa.json`);
  writeFileSync(at(1), "{");
  symlinkSync(join(folder, "quilt", kept.id + ".json"), at(2));
  writeFileSync(at(3), JSON.stringify({ v: 1, id: "1700000000003-aaaaaaaaaaaa", author: "Wren", text: "Unseen\u202e words" }));
  assert.deepEqual(await store.read("quilt"), { notes: [kept], unread: 3 });
  assert.equal(readFileSync(at(1), "utf8"), "{");
  chmodSync(folder, 0o755);
  await assert.rejects(store.read("quilt"), /isn't private/);
  await assert.rejects(store.add("quilt", "Wren", "Red"), /isn't private/);
  const elsewhere = temporary("margins-else-"), linked = place();
  mkdirSync(linked, { mode: 0o700 });
  symlinkSync(elsewhere, join(linked, "quilt"));
  await assert.rejects(marginStore(linked).add("quilt", "Wren", "Red"));
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("Words are kept as written, without anything unseen", () => {
  assert.equal(wordsOf("One\r\ntwo\n\n\n\nthree \u001b[31m"), "One\ntwo\n\nthree");
  assert.equal(wordsOf("a\u200b\u0301"), "\u00e1");
  assert.equal(wordsOf(wordsOf("e\u2060\u0301 👩‍🌾")), wordsOf("e\u2060\u0301 👩‍🌾"));
  assert.deepEqual([wordsOf(null), wordsOf(" \u200b "), wordsOf("a" + "\u0301".repeat(40))], ["", "", ""]);
});

/** What the command says, for a made-up singer. */
async function say(args, env = {}) {
  let out = "", err = "";
  const code = await margins(args, { env, now: () => 1700000000000, out: (t) => (out += t), err: (t) => (err += t) });
  return { code, out, err };
}
function singer() {
  const made = world(), app = join(made.root, "app");
  const face = { skin: 0, hair: 0, style: 0, glasses: false, beard: false, moustache: false };
  write(join(app, "shared.json"), { [peopleKey]: { people: { a: { name: "Wren", face, sessions: ["s-1"] } } } });
  return { HOME: made.root, HERDR_APP_HOME: app, CHORALE_SHELF: made.folder, CHORALE_MARGINS: join(made.root, "margins"), CLAUDE_CODE_SESSION_ID: "s-1" };
}

test("The next singer reads where a project stands, the way back and its notes, by its id", async () => {
  const env = singer();
  await marginStore(env.CHORALE_MARGINS).add("pretend-garden", "Cami", "Try peas\nnext year.", 1700000000000);
  const { code, out } = await say(["pretend-garden"], env);
  assert.equal(code, 0);
  for (const words of ["The pretend garden, under way", "Where it stands: The beans are up", "You moved the trellis to the sunny wall.", "Look at the bean bed first.", "- Then the kettle", "not jobs anyone has given out", "  Try peas\n  next year."])
    assert.ok(out.includes(words), words);
  assert.match(out, /\nCami, \d{4}-\d\d-\d\d \d\d:\d\d\n/);
  assert.doesNotMatch(out, /SECRET/);
  const own = await say(["new-reply"], env);
  assert.match(own.out, /Its record: return\/projects\/new-reply\.json in \/[\s\S]*Nothing in the margin yet/);
  const all = await say([], env);
  assert.match(all.out, /^new-reply: /m);
  assert.doesNotMatch(all.out, /pretend/);
});

test("A singer's note carries their own name, and only a known singer can leave one", async () => {
  const env = singer(), store = marginStore(env.CHORALE_MARGINS);
  assert.match((await say(["pretend-garden", "--add", "The string is in the shed."], env)).out, /^Kept beside pretend-garden as Wren/);
  assert.deepEqual((await store.read("pretend-garden")).notes.map(({ author, text }) => [author, text]), [["Wren", "The string is in the shed."]]);
  for (const [args, more] of [[["pretend-garden", "--add", "Hi"], { CLAUDE_CODE_SESSION_ID: "s-2" }], [["pretend-garden", "--add", "Hi"], { CLAUDE_CODE_SESSION_ID: "" }], [["pretend-garden", "--add", " "]], [["nobody", "--add", "Hi"]], [["../wiki"]], [["--add", "Hi"]], [["pretend-garden", "--author", "Cami"]], [["a", "b"]]]) {
    const { code, err } = await say(args, { ...env, ...more });
    assert.equal(code, 1, args.join(" "));
    assert.notEqual(err, "");
  }
  assert.equal((await store.read("pretend-garden")).notes.length, 1);
});

test("Leaving a note starts nothing and tells no singer", async (t) => {
  const { ask, post, made } = await serve(t, (root) => {
    mkdirSync(join(root, ".local/bin"), { recursive: true });
    writeFileSync(join(root, ".local/bin/herdr-core"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  });
  const posted = await post({ id: "pretend-garden", text: "@Kit please build a shed. /run" });
  assert.equal(posted.status, 200);
  assert.equal(JSON.parse(posted.body).notes.length, 1);
  // Asking for the singers opens the queue and lists terminals, forcing a deterministic check of everything launched so far.
  const listed = await ask("/chorale/api/agents");
  assert.equal(listed.status, 200);
  assert.deepEqual(JSON.parse(listed.body).queue.unsent, []);
  const launches = readFileSync(join(made.root, "launched.log"), "utf8").trimEnd().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(launches, [
    [process.execPath, from("../own/read.js"), "--json"],
    [join(made.root, ".local/bin/herdr-core"), "ls", "--json"],
  ]);
  assert.deepEqual(readdirSync(join(made.root, "queue")), ["lock"]);
  assert.ok(!existsSync(join(made.root, ".local/share/chorale")));
  assert.ok(!existsSync(join(made.root, "lyra")) && !existsSync(join(made.root, "cami")));
});
