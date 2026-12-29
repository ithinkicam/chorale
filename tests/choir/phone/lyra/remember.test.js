import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { lyraMemory, memoryRoom } from "../../../../scripts/phone/lyra/memory.js";
import { mostBytes, rememberApi } from "../../../../scripts/phone/lyra/remember.js";
import { temporary } from "../../../tidy/temporary.js";

const pin = { host: "test.example", login: "owner" };
const caps = (access) => JSON.stringify({ "chorale.local/cap/access": [{ access }] });
const owner = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps(true) };
const writing = { origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" };

function desk() {
  const folder = join(temporary("lyra-list"), "kept");
  const api = rememberApi({ ...pin, granted: grantGate("1", pin), store: lyraMemory(folder) });
  async function ask(data, headers = {}, method = data === undefined ? "GET" : "POST") {
    const req = Readable.from([Buffer.from(typeof data === "string" ? data : JSON.stringify(data ?? null))]);
    Object.assign(req, { method, headers: { ...owner, ...(data === undefined ? {} : writing), ...headers } });
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) { this.status = status; return this; },
      end(text) { this.text = text; this.list = text && JSON.parse(text).remembered; },
    };
    await api(req, res);
    return res;
  }
  return { folder, ask, add: (remember) => ask({ remember }) };
}
const texts = ({ list }) => list.map((one) => one.text);

test("Something is remembered, seen, forgotten and put back", async () => {
  const { folder, ask, add } = desk();
  assert.deepEqual((await ask()).list, []);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
  await add("Tea, not coffee");
  const both = await add("  The kettle\n is Bartholomew ");
  assert.deepEqual(texts(both), ["Tea, not coffee", "The kettle is Bartholomew"]);
  assert.deepEqual((await add("The kettle is  Bartholomew")).list, both.list, "the same thing is kept once");
  const forgotten = await ask({ forget: both.list[0].id });
  assert.deepEqual(texts(forgotten), ["The kettle is Bartholomew"]);
  assert.doesNotMatch(await readFile(join(folder, "memory.json"), "utf8"), /coffee/, "it is gone from the Mac");
  assert.deepEqual((await ask({ forget: both.list[0].id })).list, forgotten.list, "asking twice does no harm");
  assert.deepEqual(texts(await add("Tea, not coffee")), ["The kettle is Bartholomew", "Tea, not coffee"]);
});

test("Only Cami, with the grant and from this page, can see or change the list", async () => {
  const { folder, ask } = desk();
  const refused = async (...args) => {
    const { status, text } = await ask(...args);
    assert.deepEqual({ status, text }, { status: 403, text: undefined }, JSON.stringify(args));
  };
  for (const headers of [{ "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": caps(false) }, { "tailscale-user-login": "someone" }, { host: "other.example" }, { "sec-fetch-site": "cross-site" }, { origin: "https://other.example" }]) {
    await refused(undefined, headers);
    await refused({ remember: "Tea" }, headers);
  }
  for (const headers of [{ origin: undefined }, { "x-chorale": undefined }, { "content-type": "text/plain" }]) await refused({ remember: "Tea" }, headers);
  for (const method of ["PUT", "DELETE", "HEAD"]) await refused(undefined, {}, method);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("Anything misshapen or too long changes nothing", async () => {
  const { folder, ask, add } = desk();
  for (const data of ["{", null, [], {}, "\"x\"", { remember: 5 }, { remember: " \n" }, { remember: "a\0b" }, { remember: "a\u001bb" }, { forget: "one" }, { remember: "Tea", forget: randomUUID() }, { other: "Tea" }, '{"remember":"\\ud800"}'])
    assert.equal((await ask(data)).status, 400, JSON.stringify(data));
  for (const text of ["é".repeat(161), "a".repeat(5000)]) assert.equal((await add(text)).status, 413);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
  assert.equal((await add("é".repeat(160))).status, 200);
});

test("A full list says so and drops nothing, even when two arrive at once", async () => {
  const many = desk();
  for (let i = 0; i < memoryRoom.records - 1; i++) await many.add("Thing " + i);
  assert.deepEqual((await Promise.all([many.add("One"), many.add("Two")])).map((r) => r.status).sort(), [200, 409]);
  assert.equal((await many.add("Thing 3")).status, 200, "what is there already still fits");
  assert.equal((await many.ask()).list.length, memoryRoom.records);
  const big = desk(), whole = mostBytes / 300;
  const answers = await Promise.all(Array.from({ length: whole + 1 }, (_, i) => big.add(String(i).padEnd(300, "x"))));
  assert.deepEqual(answers.map((r) => r.status), [...Array(whole).fill(200), 409]);
});

test("A damaged list is refused and never written over", async () => {
  const { folder, ask, add } = desk(), file = join(folder, "memory.json");
  await add("Tea");
  await writeFile(file, "{");
  for (const answer of [await ask(), await add("More"), await ask({ forget: randomUUID() })]) assert.deepEqual([answer.status, answer.text], [503, undefined]);
  assert.equal(await readFile(file, "utf8"), "{");
});
