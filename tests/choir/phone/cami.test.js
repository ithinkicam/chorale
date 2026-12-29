import test from "node:test";
import assert from "node:assert/strict";
import { chmod, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { camiApi, camiStore } from "../../../scripts/phone/cami.js";
import { grantGate } from "../../../scripts/phone/grant.js";
import { temporary } from "../../tidy/temporary.js";

const pin = { host: "test.example", login: "owner" };
const owner = {
  host: "test.example",
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": JSON.stringify({
    "chorale.local/cap/access": [{ access: true }],
  }),
};
const writing = {
  origin: "https://test.example",
  "content-type": "application/json",
  "x-chorale": "1",
};
const story = {
  about: "A made-up person.\nTwo lines of them.",
  keepsake: "A brass button",
  memories: ["The second thing", "The first thing"],
};

async function desk() {
  const folder = join(temporary("cami"), "kept");
  const api = camiApi({
    ...pin,
    granted: grantGate("1", pin),
    store: camiStore(folder),
  });
  async function ask(data, headers = {}, method = data ? "POST" : "GET") {
    const body = typeof data === "string" ? data : JSON.stringify(data ?? {});
    const req = Readable.from([Buffer.from(body)]);
    req.method = method;
    req.headers = { ...owner, ...(data ? writing : {}), ...headers };
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) {
        this.status = status;
        return this;
      },
      end(text) {
        this.body = text && JSON.parse(text);
      },
    };
    await api(req, res);
    return res;
  }
  return { folder, file: join(folder, "profile.json"), ask };
}

test("Cami's profile starts empty and looking at it writes nothing", async () => {
  const { folder, ask } = await desk();
  assert.deepEqual((await ask()).body, { profile: {}, version: "new" });
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("Cami's words are kept privately and read back after a restart", async () => {
  const { folder, file, ask } = await desk();
  const saved = await ask({ version: "new", profile: { pronouns: "she/her", story } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.profile, { pronouns: "she/her", story });
  assert.deepEqual(await camiStore(folder).read(), saved.body);
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(folder), ["profile.json"]);
  const cleared = await ask({ version: saved.body.version, profile: { story: { about: " " } } });
  assert.deepEqual(cleared.body.profile, {});
});

test("Only Cami, with the grant and from this page, can see or change her profile", async () => {
  const { folder, ask } = await desk();
  const change = { version: "new", profile: { story } };
  const refused = async (data, headers, method) =>
    assert.equal((await ask(data, headers, method)).status, 403, JSON.stringify(headers));
  for (const headers of [
    { "tailscale-user-login": "visitor" },
    { "tailscale-user-login": "" },
    { host: "localhost" },
    { origin: "https://other.example" },
    { "sec-fetch-site": "cross-site" },
    { "tailscale-app-capabilities": undefined },
    { "tailscale-app-capabilities": "{}" },
  ]) {
    await refused(null, headers);
    await refused(change, headers);
  }
  for (const headers of [
    { origin: undefined },
    { "x-chorale": undefined },
    { "content-type": "text/plain" },
  ])
    await refused(change, headers);
  for (const method of ["PUT", "DELETE"]) await refused(change, {}, method);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("A save from an older copy changes nothing", async () => {
  const { file, ask } = await desk();
  const first = await ask({ version: "new", profile: { story } });
  const before = await readFile(file, "utf8");
  for (const version of ["new", "0".repeat(64)])
    assert.equal((await ask({ version, profile: {} })).status, 409);
  assert.equal(await readFile(file, "utf8"), before);
  const { version } = first.body;
  const both = await Promise.all(
    ["One", "Two"].map((about) => ask({ version, profile: { story: { about } } })),
  );
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test("Words that can't be kept are refused whole, and a ninth memory is never dropped", async () => {
  const { folder, ask } = await desk();
  const bad = [
    null,
    [],
    { name: "Someone" },
    { pronouns: "x".repeat(129) },
    { pronouns: 4 },
    { story: { about: "x".repeat(401) } },
    { story: { keepsake: "x".repeat(121) } },
    { story: { memories: Array(9).fill("One") } },
    { story: { memories: ["x".repeat(201)] } },
    { story: { about: "\u202eback to front" } },
    { picture: "somebody else" },
    { picture: "toString" },
    { picture: 4 },
  ];
  for (const profile of bad)
    assert.equal((await ask({ version: "new", profile })).status, 400, JSON.stringify(profile));
  assert.equal((await ask({ profile: {} })).status, 400);
  assert.equal((await ask("{")).status, 400);
  assert.equal((await ask("x".repeat(20001))).status, 413);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
  const full = { memories: Array(8).fill("\u{1f3b5}".repeat(200)), about: "\u{1f3b5}".repeat(400) };
  assert.deepEqual((await ask({ version: "new", profile: { story: full } })).body.profile.story, full);
});

test("A damaged profile is never written over", async () => {
  const { file, ask } = await desk();
  const { version } = (await ask({ version: "new", profile: { story } })).body;
  for (const text of ["{", '{"story":{"about":4}}', '{"other":1}']) {
    await writeFile(file, text);
    assert.equal((await ask()).status, 503);
    for (const v of [version, "new"])
      assert.equal((await ask({ version: v, profile: {} })).status, 503);
    assert.equal(await readFile(file, "utf8"), text);
  }
});

test("A profile that can't be opened is never taken for an empty one", async () => {
  const { file, ask } = await desk();
  await ask({ version: "new", profile: { story } });
  const before = await readFile(file, "utf8");
  await chmod(file, 0);
  assert.equal((await ask()).status, 503);
  assert.equal((await ask({ version: "new", profile: {} })).status, 503);
  await chmod(file, 0o600);
  assert.equal(await readFile(file, "utf8"), before);
});

test("Cami's picture has a private file of its own, so an older version still reads her words", async () => {
  const { folder, file, ask } = await desk();
  const words = await ask({ version: "new", profile: { story } });
  assert.deepEqual(await readdir(folder), ["profile.json"], "the usual picture leaves no file");
  const before = await readFile(file, "utf8");
  const first = await ask({ version: words.body.version, profile: { story, picture: "bottle" } });
  assert.deepEqual(first.body.profile, { story, picture: "bottle" });
  assert.equal(await readFile(file, "utf8"), before);
  assert.deepEqual((await readdir(folder)).sort(), ["picture.json", "profile.json"]);
  assert.equal((await stat(join(folder, "picture.json"))).mode & 0o777, 0o600);
  assert.deepEqual(await camiStore(folder).read(), first.body);
  assert.equal((await ask({ version: words.body.version, profile: { picture: "plain" } })).status, 409);
  const back = await ask({ version: first.body.version, profile: { story, picture: "usual" } });
  assert.deepEqual(back.body.profile, { story });
});

test("A picture this version doesn't know shows as the usual one and is left alone", async () => {
  const { folder, ask } = await desk();
  const chosen = await ask({ version: "new", profile: { story, picture: "plain" } });
  assert.equal(chosen.status, 200);
  for (const text of ['{"picture":"from later on"}', "{", "null"]) {
    await writeFile(join(folder, "picture.json"), text);
    const { status, body } = await ask();
    assert.equal(status, 200);
    assert.deepEqual(body.profile.picture, undefined);
    const about = { about: "Changed beside " + text };
    const saved = await ask({ version: body.version, profile: { story: about, picture: "usual" } });
    assert.deepEqual(saved.body.profile, { story: about });
    assert.equal(await readFile(join(folder, "picture.json"), "utf8"), text);
  }
});

test("A page that doesn't know about pictures never changes hers", async () => {
  const { ask } = await desk();
  const { version } = (await ask({ version: "new", profile: { picture: "espresso" } })).body;
  const saved = await ask({ version, profile: { story } });
  assert.deepEqual(saved.body.profile, { story, picture: "espresso" });
});
