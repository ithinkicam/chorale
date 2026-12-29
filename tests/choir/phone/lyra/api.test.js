import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { lyraApi } from "../../../../scripts/phone/lyra/api.js";
import { longest, lyraHistory, room } from "../../../../scripts/phone/lyra/history.js";
import { temporary } from "../../../tidy/temporary.js";

const pin = { host: "test.example", login: "owner" };
const caps = (access) => JSON.stringify({ "chorale.local/cap/access": [{ access }] });
const owner = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps(true) };
const writing = { origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" };

/** The API with a made-up Lyra, who echoes unless told otherwise. */
function desk({ folder = join(temporary("lyra"), "kept"), says = (all) => "You said: " + all.at(-1).text, list = async () => [] } = {}) {
  const heard = [], lists = [];
  const api = lyraApi({
    ...pin,
    granted: grantGate("1", pin),
    store: lyraHistory(folder),
    memory: { list },
    reply: async (messages, remembered) => (heard.push(messages), lists.push(remembered), says(messages)),
  });
  async function ask(data, headers = {}, method = data === undefined ? "GET" : "POST") {
    const req = Readable.from([Buffer.from(typeof data === "string" ? data : JSON.stringify(data ?? null))]);
    req.method = method;
    req.headers = { ...owner, ...(data === undefined ? {} : writing), ...headers };
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) { this.status = status; return this; },
      end(text) { this.text = text; this.body = text && JSON.parse(text); },
    };
    await api(req, res);
    return res;
  }
  const say = (text, after = null, id = randomUUID()) => ask({ text, id, after });
  return { folder, file: join(folder, "history.json"), ask, say, heard, lists };
}
/** A Lyra who answers only when told to. */
function slow() {
  let go, fail, started;
  const answer = new Promise((yes, no) => ((go = yes), (fail = no)));
  const thinking = new Promise((yes) => (started = yes));
  return { says: () => (started(), answer), go, fail, thinking };
}
const words = (res) => res.body.messages.map((m) => m.role + ": " + m.text);

test("Lyra's conversation starts empty, and looking at it writes nothing", async () => {
  const { folder, ask } = desk();
  assert.deepEqual((await ask()).body, { messages: [], busy: false });
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("A message and Lyra's answer are kept privately and are there after a restart", async () => {
  const one = desk(), id = randomUUID();
  const first = await one.say("Hello ❤️", null, id);
  assert.equal(first.status, 200);
  assert.equal(first.body.busy, false);
  assert.deepEqual(words(first), ["user: Hello ❤️", "assistant: You said: Hello ❤️"]);
  assert.equal(first.body.messages[0].id, id);
  assert.equal((await stat(one.folder)).mode & 0o777, 0o700);
  assert.equal((await stat(one.file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(one.folder), ["history.json"]);
  const later = desk({ folder: one.folder });
  assert.deepEqual((await later.ask()).body, first.body);
  await later.say("Still there?", first.body.messages[1].id);
  assert.deepEqual(later.heard, [[
    { role: "user", text: "Hello ❤️" },
    { role: "assistant", text: "You said: Hello ❤️" },
    { role: "user", text: "Still there?" },
  ]]);
});

test("Only Cami, with the grant and from this page, can reach Lyra", async () => {
  const { folder, ask, heard } = desk();
  const message = { text: "Hello", id: randomUUID(), after: null };
  const refused = async (...args) => {
    const { status, text } = await ask(...args);
    assert.deepEqual({ status, text }, { status: 403, text: undefined }, JSON.stringify(args));
  };
  for (const headers of [
    { "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": caps(false) }, { "tailscale-app-capabilities": "{" },
    { "tailscale-user-login": "someone" }, { host: "other.example" }, { "sec-fetch-site": "cross-site" }, { origin: "https://other.example" },
  ]) {
    await refused(undefined, headers);
    await refused(message, headers);
  }
  for (const headers of [{ origin: undefined }, { "x-chorale": undefined }, { "content-type": "text/plain" }]) await refused(message, headers);
  for (const method of ["PUT", "DELETE", "HEAD", "OPTIONS"]) await refused(undefined, {}, method);
  assert.equal(heard.length, 0);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("A message that is too long or misshapen never reaches Lyra", async () => {
  const { ask, heard } = desk();
  const good = { text: "Hello", id: randomUUID(), after: null };
  const bad = [
    "{", null, [], "\"words\"", {}, { ...good, extra: 1 }, { text: "Hello", id: good.id }, { ...good, text: 5 }, { ...good, text: " \n" },
    { ...good, text: "a\0b" }, { ...good, id: "one" }, { ...good, id: good.id + "\n" }, { ...good, after: "" }, { ...good, after: 0 },
    JSON.stringify(good).replace("Hello", "\\ud800"),
  ];
  for (const data of bad) assert.equal((await ask(data)).status, 400, JSON.stringify(data));
  for (const text of ["é".repeat(601), "a".repeat(1201), "a".repeat(20000)]) assert.equal((await ask({ ...good, text })).status, 413);
  assert.equal(heard.length, 0);
  assert.equal((await ask({ ...good, text: "é".repeat(600) })).status, 200);
  // Escaped as fully as JSON allows, the longest message still fits.
  assert.equal((await desk().ask(`{"text":"${"\\u0061".repeat(1200)}","id":"${good.id}","after":null}`)).status, 200);
});

test("Her list is read afresh for every answer, and one that can't be read doesn't stop her", async () => {
  let list = async () => [{ id: "a", text: "Tea, not coffee" }];
  const { say, lists, file } = desk({ list: () => list() });
  const { body } = await say("Hello");
  list = async () => [];
  const next = await say("Again", body.messages.at(-1).id);
  list = async () => { throw Error("damaged"); };
  assert.equal((await say("And now?", next.body.messages.at(-1).id)).status, 200);
  assert.deepEqual(lists, [["Tea, not coffee"], [], null]);
  assert.doesNotMatch(await readFile(file, "utf8"), /coffee/, "the list stays out of the conversation");
});

test("One message at a time, and the page can see that Lyra is thinking", async () => {
  const lyra = slow(), { ask, say, heard } = desk(lyra), id = randomUUID();
  const waiting = say("First", null, id);
  await lyra.thinking;
  assert.deepEqual((await ask()).body, { messages: [], busy: true });
  assert.equal((await say("Second")).status, 409);
  assert.equal((await say("First", null, id)).status, 409);
  lyra.go("Hello");
  assert.deepEqual(words(await waiting), ["user: First", "assistant: Hello"]);
  assert.equal((await ask()).body.busy, false);
  assert.equal(heard.length, 1);
});

test("Two messages sent at the same moment reach Lyra once", async () => {
  const { say, ask, heard } = desk();
  assert.deepEqual((await Promise.all([say("One"), say("Two")])).map((r) => r.status).sort(), [200, 409]);
  assert.equal(heard.length, 1);
  assert.equal((await ask()).body.messages.length, 2);
});

test("Sending the same message again gives the answer that was kept", async () => {
  const { say, heard } = desk(), id = randomUUID();
  const first = await say("Hello", null, id);
  const next = await say("And again", first.body.messages[1].id);
  const again = await say("Hello", null, id);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, next.body);
  assert.equal((await say("Something else", null, id)).status, 409);
  assert.equal((await say("Hello", next.body.messages.at(-1).id, first.body.messages[1].id)).status, 409);
  assert.equal(heard.length, 2);
});

test("A message written before the latest one was seen changes nothing", async () => {
  const { say, ask, heard } = desk();
  const { body } = await say("Hello");
  for (const after of [null, body.messages[0].id, randomUUID()]) assert.equal((await say("Late", after)).status, 409);
  assert.deepEqual((await ask()).body, body);
  assert.equal(heard.length, 1);
});

test("An answer is not kept if the conversation moved on while Lyra thought", async () => {
  const lyra = slow(), mine = desk(lyra), other = desk({ folder: mine.folder });
  const waiting = mine.say("Mine");
  await lyra.thinking;
  const { body } = await other.say("Theirs");
  lyra.go("Too late");
  assert.equal((await waiting).status, 409);
  assert.deepEqual((await mine.ask()).body, body);
});

test("When Lyra can't answer, nothing is kept and nothing is said about why", async () => {
  const log = console.error, logged = [];
  console.error = (...all) => logged.push(all);
  try {
    let says = () => { throw Error("secret words in /private/place"); };
    const { folder, say, ask } = desk({ says: (all) => says(all) }), id = randomUUID();
    const answers = [says, () => "", () => " \n", () => undefined, () => ({ text: "x" }), () => "a\0b", () => "a".repeat(longest.assistant + 1), () => { throw 200; }];
    for (says of answers) {
      const { status, text } = await say("Hello", null, id);
      assert.deepEqual({ status, text }, { status: 503, text: undefined }, String(says));
      assert.deepEqual((await ask()).body, { messages: [], busy: false });
    }
    await assert.rejects(readdir(folder), { code: "ENOENT" });
    says = () => "Here now";
    assert.equal((await say("Hello", null, id)).status, 200);
    assert.deepEqual(logged, []);
  } finally {
    console.error = log;
  }
});

test("A damaged or open history is refused and never written over", async () => {
  const { folder, file, say, ask, heard } = desk();
  const { body } = await say("Hello");
  const good = await readFile(file, "utf8"), [mine, hers] = body.messages;
  const stopped = async (why) => {
    const before = await readFile(file, "utf8");
    assert.equal((await ask()).status, 503, why);
    assert.equal((await say("More", hers.id)).status, 503, why);
    assert.equal(await readFile(file, "utf8"), before, why);
  };
  for (const messages of [undefined, {}, [mine], [hers, mine], [mine, mine], [mine, { ...hers, id: "x" }], [mine, { ...hers, text: "" }], [null, null]]) {
    await writeFile(file, JSON.stringify({ messages }));
    await stopped(JSON.stringify(messages));
  }
  for (const text of ["", "{", "null"]) { await writeFile(file, text); await stopped(text); }
  await writeFile(file, good);
  await chmod(file, 0o644);
  await stopped("others can read the file");
  await chmod(file, 0o600);
  await chmod(folder, 0o755);
  await stopped("others can open the folder");
  await chmod(folder, 0o700);
  assert.deepEqual((await ask()).body, body);
  assert.equal(heard.length, 1);
});

test("A link in place of the history is never followed", async () => {
  const temp = temporary("lyra-link"), real = join(temp, "real");
  await mkdir(real, { mode: 0o700 });
  await symlink(real, join(temp, "kept"));
  const { ask, say, heard } = desk({ folder: join(temp, "kept") });
  assert.equal((await ask()).status, 503);
  assert.equal((await say("Hello")).status, 503);
  assert.deepEqual(await readdir(real), []);
  assert.equal(heard.length, 0);
});

test("The oldest messages make room in whole pairs", async () => {
  const { folder, file, say } = desk();
  const pairs = (count, size) => Array.from({ length: count }, (_, i) => [
    { role: "user", text: "Question " + i, id: randomUUID() }, { role: "assistant", text: "a".repeat(size), id: randomUUID() },
  ]).flat();
  await mkdir(folder, { mode: 0o700 });
  for (const [count, size] of [[room.messages / 2, 5], [Math.ceil(room.bytes / 15300), 15000]]) {
    const full = pairs(count, size);
    await writeFile(file, JSON.stringify({ messages: full }), { mode: 0o600 });
    const { body, status } = await say("One more", full.at(-1).id);
    assert.equal(status, 200);
    assert.equal(body.messages[0].role, "user");
    assert.notEqual(body.messages[0].id, full[0].id);
    assert.equal(body.messages.at(-2).text, "One more");
    assert.ok(body.messages.length <= room.messages && (await stat(file)).size <= room.bytes);
    assert.ok(body.messages.length >= full.length - 4);
  }
});

test("An answer never stays without its question, even when dropping the question would be enough", async () => {
  const { folder, file, say } = desk();
  const pair = (question, answer) => [{ role: "user", text: question, id: randomUUID() }, { role: "assistant", text: answer, id: randomUUID() }];
  const size = (messages) => Buffer.byteLength(JSON.stringify({ messages }, null, 1) + "\n");
  const full = [...pair("q".repeat(1200), "short"), ...Array.from({ length: 32 }, () => pair("Question", "a".repeat(15000))).flat(), ...pair("Question", "a")];
  const after = () => size([...full, ...pair("One more", "You said: One more")]);
  full.at(-1).text = "a".repeat(room.bytes + 500 - after() + 1);
  assert.equal(after(), room.bytes + 500);
  await mkdir(folder, { mode: 0o700 });
  await writeFile(file, JSON.stringify({ messages: full }), { mode: 0o600 });
  const { body } = await say("One more", full.at(-1).id);
  assert.equal(body.messages[0].id, full[2].id);
  assert.equal(body.messages.length, full.length);
});
