import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { world, write } from "./made-up.js";
import { ownApi } from "./api.js";

const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = { host: "test.example", "tailscale-user-login": "owner", "tailscale-app-capabilities": caps([{ access: true }]) };

/** The real server, with its gate off unless told otherwise. */
async function serve(t, made, env = {}) {
  const pin = join(made.root, "pin.json");
  write(pin, { host: "test.example", login: "owner" });
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../scripts/phone-server.js", import.meta.url))], {
    env: { HOME: made.root, CHORALE_PORT: "0", CHORALE_PIN: pin, CHORALE_SHELF: made.folder, CHORALE_LYRA: join(made.root, "lyra"), CHORALE_PROFILE: join(made.root, "cami"), CHORALE_QUEUE: join(made.root, "queue"), ...env },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  t.after(() => child.kill());
  const [port] = await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]);
  return (path, headers = good, method = "GET", body) =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, headers, method }, (res) => {
        let text = "";
        res.on("data", (part) => (text += part));
        res.on("end", () => resolve({ status: res.statusCode, body: text, cache: res.headers["cache-control"] }));
      }).on("error", reject).end(body));
}

test("The running server gives chosen projects only to Cami with the grant, even with its gate off", async (t) => {
  const made = world(), ask = await serve(t, made);
  for (const path of ["/api/shelf", "/chorale/api/shelf"]) {
    const { status, body, cache } = await ask(path);
    assert.deepEqual([status, cache], [200, "no-store"]);
    const { projects, unread } = JSON.parse(body);
    assert.deepEqual([projects.map((p) => p.id), unread], [["pretend-garden", "pretend-quilt"], 0]);
    assert.ok(!body.includes(made.root) && !body.includes("SECRET"));
    for (const wrong of [
      { "tailscale-app-capabilities": undefined }, { "tailscale-app-capabilities": "{}" }, { "tailscale-app-capabilities": caps([{ access: false }]) },
      { "tailscale-app-capabilities": caps([{ access: "true" }]) }, { "tailscale-app-capabilities": "{" }, { "tailscale-user-login": "someone" }, { "tailscale-user-login": undefined },
      { host: "other.example" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "none" },
    ]) {
      const headers = Object.fromEntries(Object.entries({ ...good, ...wrong }).filter(([, value]) => value !== undefined));
      const refused = await ask(path, headers);
      assert.deepEqual([refused.status, refused.body], [403, ""], JSON.stringify(wrong));
    }
  }
});

test("A request can't name a file, a home or a project, or change anything", async (t) => {
  const made = world(), ask = await serve(t, made);
  for (const path of ["/api/shelf?path=home/diary.md", "/api/shelf?folder=" + made.wiki, "/api/shelf/pretend-garden", "/api/shelf/../wiki/home/diary.md", "/chorale/api/shelf/"]) {
    const { status, body } = await ask(path);
    assert.deepEqual([status, body], [404, ""], path);
  }
  const writing = { ...good, origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" };
  for (const method of ["POST", "PUT", "DELETE", "HEAD", "OPTIONS"])
    assert.deepEqual(await ask("/api/shelf", writing, method, method === "POST" ? JSON.stringify({ homes: { wiki: "/" } }) : undefined), { status: 403, body: "", cache: "no-store" }, method);
});

test("A selection that can't be trusted gives a number and no words", async (t) => {
  const made = world(), ask = await serve(t, made);
  chmodSync(made.file, 0o644);
  assert.deepEqual(await ask("/api/shelf"), { status: 503, body: "", cache: "no-store" });
  chmodSync(made.file, 0o600);
  assert.equal((await ask("/api/shelf")).status, 200, "it is read anew each time");
});

test("A failure leaves a line on this Mac that says where to look, and no private words", async (t) => {
  const said = t.mock.method(console, "error", () => {}), sent = [];
  const api = ownApi({ granted: () => true, read: async () => { throw Error("SECRET in /private/place"); } });
  await api({ method: "GET", headers: {} }, { writeHead: (code) => (sent.push(code), { end: (words) => sent.push(words) }) });
  assert.deepEqual(sent, [503, undefined]);
  const [words] = said.mock.calls.map((call) => call.arguments.join(" "));
  assert.match(words, /node return\/own\/read\.js/);
  assert.doesNotMatch(words, /SECRET|private/);
});

test("With nothing chosen the answer is an empty list, and without the live API there is none", async (t) => {
  const made = world(), ask = await serve(t, made, { CHORALE_SHELF: join(made.root, "nowhere") });
  assert.deepEqual(JSON.parse((await ask("/api/shelf")).body), { projects: [], unread: 0 });
  const still = await serve(t, made, { CHORALE_PIN: "" });
  assert.equal((await still("/api/shelf")).status, 404);
});

test("Several phones looking at once read the notes once", async () => {
  let reads = 0, go;
  const api = ownApi({ granted: () => true, read: () => (reads++, new Promise((done) => (go = done))) });
  const look = async () => {
    const res = { setHeader() {}, writeHead(status) { this.status = status; return this; }, end(text) { this.text = text; } };
    await api({ method: "GET", headers: good }, res);
    return res.text;
  };
  const both = Promise.all([look(), look()]);
  go("{}");
  assert.deepEqual([await both, reads], [["{}", "{}"], 1]);
  const later = look();
  go("[]");
  assert.deepEqual([await later, reads], ["[]", 2]);
});
