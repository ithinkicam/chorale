import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { showings } from "../../../../scripts/phone/alerts/showing.js";
import { agentsApi, juneApi, liveApis } from "../../../../scripts/phone-api.js";

const nameOf = (endpoint) => createHash("sha256").update(endpoint).digest("hex");
const [mine, other] = ["https://web.push.apple.com/one", "https://web.push.apple.com/two"];

/** Looks as an open page does, each once the last was answered. */
const look = (screens, terminal, ...times) => times.forEach((at) => screens.note(nameOf(mine), terminal, at));

test("A phone shows a conversation only while it keeps asking about it", () => {
  let now = 14000;
  const screens = showings({ now: () => now });
  look(screens, "t1", 6000, 10000, 14000);
  assert.deepEqual([screens.shows(mine, "t1"), screens.shows(mine, "t2"), screens.shows(other, "t1")], [true, false, false]);
  now = 19500;
  assert.equal(screens.shows(mine, "t1"), true);
  now = 19501;
  assert.equal(screens.shows(mine, "t1"), false);
  look(screens, "t1", 20000, 24000);
  look(screens, "t2", 25000);
  now = 25000;
  assert.deepEqual([screens.shows(mine, "t1"), screens.shows(mine, "t2")], [false, false], "she has only just opened the other");
});

test("One look isn't enough, as she may have locked the phone before its answer came", () => {
  let now = 10000;
  const screens = showings({ now: () => now });
  // The singer rests at 0, so its alert is due at 10000.
  look(screens, "t1", -2000, 2000);
  assert.equal(screens.shows(mine, "t1"), false, "only one look came after the rest");
  look(screens, "t1", 6000);
  assert.equal(screens.shows(mine, "t1"), true, "asking again means the finished turn was drawn");
});

test("Looks count from when the page asked, however slowly they were answered", async () => {
  let now = 0;
  const screens = showings({ now: () => now });
  const read = async () => ((now += 3000), { address: "t1", status: "working", turns: [] });
  const quick = async () => ({ address: "t1", status: "working", turns: [] });
  const slow = async () => ((now += 3000), { identity: () => ({ address: "t1" }), read: quick });
  const who = { host: "test.example", login: "owner", screens };
  const live = liveApis({ ...who, directory: { open: slow }, source: { current: slow } });
  // Reading can be the slow part, or finding the singer.
  for (const [route, url] of [
    [juneApi({ ...who, source: { identity: () => ({ address: "t1" }), read } }), "/api/june"],
    [live.agents, "/api/agents/t1"],
    [live.june, "/api/june"],
  ]) {
    const start = (now += 60000);
    for (let i = 0; i < 2; i++)
      await route({ method: "GET", url, headers: { host: "test.example", "tailscale-user-login": "owner", "x-chorale-showing": nameOf(mine) } }, { setHeader() {}, writeHead() { return this; }, end() {} });
    now = start + 9500;
    assert.equal(screens.shows(mine, "t1"), true, url);
    now = start + 9501;
    assert.equal(screens.shows(mine, "t1"), false, url);
  }
  // A slower answer to an older question doesn't bring back what she left.
  now = 900000;
  look(screens, "t2", 892000, 896000);
  look(screens, "t1", 890000, 894000);
  assert.deepEqual([screens.shows(mine, "t2"), screens.shows(mine, "t1")], [true, false]);
});

test("Only a well-formed name from the page counts as a phone, and old ones are dropped", () => {
  let now = 0;
  const screens = showings({ now: () => now });
  for (const bad of [undefined, "", "x", mine, "g".repeat(64), nameOf(mine) + "0", [nameOf(mine)]]) screens.note(bad, "t1");
  screens.note(nameOf(mine), undefined);
  assert.equal(screens.size, 0);
  for (let i = 0; i < 50; i++) {
    screens.note(nameOf("phone " + i), "t1");
    now += 1000;
  }
  assert.ok(screens.size <= 11, String(screens.size));
});

test("The page's word counts only once the conversation was read, and only from Cami's own devices", async () => {
  const noted = [];
  const screens = { asked: () => 5, note: (...args) => noted.push(args) };
  const who = { host: "test.example", login: "owner" };
  let broken = false;
  const source = (address) => ({
    identity: () => ({ address }),
    read: async () => {
      if (broken) throw Error("away");
      return { address, status: "idle", turns: [] };
    },
  });
  const get = async (api, url, headers = {}) => {
    const res = { setHeader() {}, writeHead(status) { this.status = status; return this; }, end() {} };
    await api({ method: "GET", url, headers: { host: "test.example", "tailscale-user-login": "owner", ...headers } }, res);
    return res.status ?? 200;
  };
  const agents = agentsApi({ ...who, screens, directory: { open: async (address) => source(address) } });
  const june = juneApi({ ...who, screens, source: source("t9") });
  const header = { "x-chorale-showing": nameOf(mine) };
  assert.equal(await get(agents, "/api/agents/t2"), 200);
  assert.equal(await get(agents, "/api/agents/t2", { ...header, "tailscale-user-login": "visitor" }), 403);
  broken = true;
  assert.equal(await get(agents, "/api/agents/t2", header), 503);
  broken = false;
  assert.deepEqual(noted.filter(([phone]) => phone), []);
  await get(agents, "/api/agents/t2", header);
  await get(june, "/api/june", header);
  assert.deepEqual(noted.filter(([phone]) => phone), [[nameOf(mine), "t2", 5], [nameOf(mine), "t9", 5]]);
});
