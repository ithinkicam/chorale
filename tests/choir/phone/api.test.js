import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { agentsApi, juneApi } from "../../../scripts/phone-api.js";
test("only owner and same-origin requests can send a single plain message", async () => {
  const sent = [];
  const api = juneApi({
    host: "test.example",
    login: "owner",
    source: {
      read: async () => ({ turns: [] }),
      send: async (text) => sent.push(text),
    },
  });
  async function request(data, headers = {}) {
    const req = Readable.from([Buffer.from(JSON.stringify(data || {}))]);
    req.method = data ? "POST" : "GET";
    req.headers = {
      host: "test.example",
      "tailscale-user-login": "owner",
      origin: "https://test.example",
      "content-type": "application/json",
      "x-chorale": "1",
      ...headers,
    };
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) {
        this.status = status;
        return this;
      },
      end(body) {
        this.body = body;
      },
    };
    await api(req, res);
    return res;
  }
  assert.equal(
    (await request(null, { "tailscale-user-login": "visitor" })).status,
    403,
  );
  const { key } = JSON.parse((await request()).body);
  const data = { key, id: "a".repeat(36), text: "Hello" };
  for (const headers of [
    { origin: "https://other.example" },
    { "x-chorale": "" },
    { host: "localhost" },
    { "tailscale-user-login": "" },
  ]) {
    assert.equal((await request(data, headers)).status, 403);
  }
  assert.equal((await request({ ...data, key: "old" })).status, 409);
  for (const text of [" /quit", "\u001b", " ", "a".repeat(18000)])
    assert.ok((await request({ ...data, text })).status >= 400);
  for (const images of [
    null,
    ["file:///tmp/secret"],
    ["data:image/jpeg;base64,invalid"],
    Array(4).fill("data:image/jpeg;base64,/9j/2Q=="),
  ])
    assert.equal((await request({ ...data, images })).status, 400);
  assert.equal((await request(data)).status, 200);
  assert.equal((await request(data)).status, 409);
  assert.deepEqual(sent, ["Hello"]);
  const send = (text, n) =>
    request({ key, id: String(n).padStart(36, "0"), text });
  const refused = [
    "!ls",
    "  !ls",
    "\n\t!ls",
    "\u00a0!ls",
    "a\u0080b",
    "a\u0085b",
    "a\u009bb",
    "a\u009f",
  ];
  for (const [n, text] of refused.entries())
    assert.equal((await send(text, n)).status, 400, JSON.stringify(text));
  const plain = 'Wait! Is a/b "ok"?\n\t!not first: café\u00a0(100%)';
  assert.equal((await send(plain, refused.length)).status, 200);
  assert.deepEqual(sent, ["Hello", plain]);
});

test("Only an exact yes from the page asks to send anyway", async () => {
  const asked = [];
  const api = juneApi({
    host: "test.example",
    login: "owner",
    source: {
      read: async () => ({ turns: [] }),
      send: async (_text, _images, _expected, options) => asked.push(options),
    },
  });
  const request = async (data) => {
    const req = Readable.from([Buffer.from(JSON.stringify(data ?? {}))]);
    req.method = data ? "POST" : "GET";
    req.headers = {
      host: "test.example",
      "tailscale-user-login": "owner",
      origin: "https://test.example",
      "content-type": "application/json",
      "x-chorale": "1",
    };
    let body;
    await api(req, { setHeader() {}, writeHead: () => ({ end() {} }), end: (b) => (body = b) });
    return body;
  };
  const { key } = JSON.parse(await request());
  const values = [true, "true", 1, false, undefined];
  for (const [i, anyway] of values.entries())
    await request({ key, id: String(i).repeat(36), text: "Hello", anyway });
  assert.deepEqual(
    asked.map((o) => o.anyway),
    [true, false, false, false, false],
  );
});

test("A page that goes away is known to the picture it asked for", async () => {
  let signal, close;
  const source = { read: async () => ({}), image: async (_id, _size, given) => ((signal = given), new Promise(() => {})) };
  const res = { once: (name, heard) => name === "close" && (close = heard), writeHead: () => res, end() {} };
  juneApi({ host: "test.example", login: "owner", source })(
    { url: "/api/june/images/" + "a".repeat(32), method: "GET", headers: { host: "test.example", "tailscale-user-login": "owner" } }, res);
  await new Promise(setImmediate);
  assert.equal(signal.aborted, false);
  close();
  assert.equal(signal.aborted, true);
  // It may have gone already, while the singer was being found.
  signal = null;
  juneApi({ host: "test.example", login: "owner", source })(
    { url: "/api/june/images/" + "a".repeat(32), method: "GET", headers: { host: "test.example", "tailscale-user-login": "owner" } }, { ...res, closed: true });
  await new Promise(setImmediate);
  assert.equal(signal.aborted, true);
});

test("A picture is served to the owner alone, from the conversation it is in", async () => {
  const id = "a".repeat(32);
  const source = { read: async () => ({ turns: [] }), image: async (each, size) => {
    const status = { ["c".repeat(32)]: 413, ["d".repeat(32)]: 422, ["f".repeat(32)]: 415, ["e".repeat(32)]: 409 }[each];
    if (status) throw Object.assign(Error(), { status });
    return each === id ? Buffer.from(size === "small" ? "small" : "jpg") : null;
  } };
  const opened = [];
  const directory = { open: async (address) => (opened.push(address), address === "mini/t5" ? source : null) };
  const owner = { host: "test.example", login: "owner" };
  const ask = async (api, url, headers = {}, method = "GET") => {
    const res = { status: 200, once() {}, setHeader() {}, writeHead(status, h) { Object.assign(this, { status, h }); return this; }, end(body) { this.body = body; } };
    await api({ url, method, headers: { host: "test.example", "tailscale-user-login": "owner", ...headers } }, res);
    return res;
  };
  for (const [api, base] of [
    [juneApi({ ...owner, source }), "/chorale/api/june"],
    [agentsApi({ ...owner, directory }), "/api/agents/mini%2Ft5"],
  ]) {
    const good = await ask(api, base + "/images/" + id);
    assert.deepEqual([good.status, String(good.body), good.h["Content-Type"]], [200, "jpg", "image/jpeg"]);
    assert.match(good.h["Cache-Control"], /^private/);
    assert.equal((await ask(api, base + "/images/" + "b".repeat(32))).status, 404);
    assert.equal(String((await ask(api, base + "/images/" + id + "/small")).body), "small");
    for (const [each, status] of [["c", 413], ["d", 422], ["f", 415], ["e", 503]])
      assert.equal((await ask(api, base + "/images/" + each.repeat(32) + "/small")).status, status);
    assert.equal((await ask(api, base + "/images/" + id + "/small", { "tailscale-user-login": "visitor" })).status, 403);
    assert.equal((await ask(api, base + "/images/" + id, {}, "POST")).status, 403);
    assert.equal((await ask(api, base + "/images/" + id, { "tailscale-user-login": "visitor" })).status, 403);
    assert.equal((await ask(api, base + "/images/" + id, { "sec-fetch-site": "cross-site" })).status, 403);
  }
  assert.deepEqual(new Set(opened), new Set(["mini/t5"]));
});

test("A send response includes only a proven landed status", async () => {
  const replies = [
    { turn: 7, landed: "started" },
    { turn: 7, landed: "joined" },
    { landed: "none" },
    { landed: "maybe" },
    {},
    undefined,
  ];
  let i = 0;
  const api = juneApi({
    host: "test.example",
    login: "owner",
    source: {
      read: async () => ({ turns: [] }),
      send: async () => replies[i++],
    },
  });
  const request = async (data) => {
    const req = Readable.from([Buffer.from(JSON.stringify(data ?? {}))]);
    req.method = data ? "POST" : "GET";
    req.headers = {
      host: "test.example",
      "tailscale-user-login": "owner",
      origin: "https://test.example",
      "content-type": "application/json",
      "x-chorale": "1",
    };
    let body;
    await api(req, { setHeader() {}, writeHead: () => ({ end() {} }), end: (b) => (body = b) });
    return JSON.parse(body);
  };
  const { key } = await request();
  const got = [];
  for (let n = 0; n < replies.length; n++)
    got.push(await request({ key, id: String(n).padStart(36, "0"), text: "Hello" }));
  assert.deepEqual(got, [
    { ok: true, landed: "started" },
    { ok: true, landed: "joined" },
    { ok: true, landed: "none" },
    { ok: true },
    { ok: true },
    { ok: true },
  ]);
});
