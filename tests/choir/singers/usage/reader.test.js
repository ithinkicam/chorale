import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { keep, keptLimits, statusNote } from "../../../../shared/choir/room/usage/kept.js";
import { usage } from "../../../../shared/choir/room/usage/command.js";
import { asking, readLine } from "../../../../shared/choir/room/usage/asking.js";
import { usageReader } from "../../../../shared/choir/room/usage/reader.js";
import { usageApi } from "../../../../scripts/phone/answers/usage.js";
import { grantGate } from "../../../../scripts/phone/grant.js";
import { temporary } from "../../../tidy/temporary.js";

process.env.TZ = "America/New_York";
const start = new Date(2030, 0, 7, 10).getTime(), minute = 60000;
const limit = (used, at = start) => ({ name: "5 hours", used, resetsAt: start + 120 * minute, minutes: 300, at });

function stage() {
  const folder = join(temporary("usage-"), "usage"), world = { now: start, asked: [], used: 10 };
  const ask = Object.fromEntries(["codex", "antigravity"].map((app) => [app, async () => {
    world.asked.push(app);
    if (world.broken === app) throw Error("owner@example.test is signed out");
    return [limit(world.used, world.now)];
  }]));
  return { folder, world, read: usageReader({ folder, ask, now: () => world.now }) };
}
const usedBy = (plans) => Object.fromEntries(plans.map(({ app, limits }) => [app, limits[0]?.used ?? null]));

test("Programs are asked only when someone looks, and at most every five minutes", async () => {
  const { read, world } = stage();
  assert.deepEqual(world.asked, []);
  await Promise.all([read(), read()]);
  assert.deepEqual(world.asked.toSorted(), ["antigravity", "codex"]);
  world.now += 4 * minute;
  await read();
  assert.equal(world.asked.length, 2);
  world.now += minute;
  world.used = 30;
  assert.deepEqual(usedBy(await read()), { claude: null, codex: 30, antigravity: 30 });
  assert.equal(world.asked.length, 4);
});

test("One that can't answer keeps its last reading, is left alone for a while, and doesn't stop the others", async () => {
  const { read, world } = stage();
  await read();
  Object.assign(world, { now: start + 10 * minute, broken: "codex", used: 50, asked: [] });
  const plans = await read();
  assert.deepEqual(usedBy(plans), { claude: null, codex: 10, antigravity: 50 });
  assert.equal(plans[1].limits[0].at, start);
  world.now += 29 * minute;
  await read();
  assert.deepEqual(world.asked.filter((app) => app === "codex"), ["codex"]);
  world.now += minute;
  world.broken = "";
  assert.equal(usedBy(await read()).codex, 50);
});

const running = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
test("A program that won't stop is stopped, with anything it started", async () => {
  const stubborn = "process.on('SIGTERM', () => {}); const c = require('node:child_process').spawn(process.execPath, ['-e', 'process.on(\\'SIGTERM\\', () => {}); setInterval(() => {}, 1000)']); console.log('not an answer'); setTimeout(() => console.log(JSON.stringify([process.pid, c.pid])), 300); setInterval(() => {}, 1000)";
  const take = (heard) => heard.split("\n").map(readLine).find(Array.isArray);
  const pids = await asking(process.execPath, ["-e", stubborn], { path: "", take });
  assert.equal(pids.length, 2);
  for (let looks = 0; looks < 40 && pids.some(running); looks++) await promisify(execFile)("/bin/sleep", ["0.1"]);
  assert.deepEqual(pids.filter(running), []);
  await assert.rejects(asking(process.execPath, ["-e", stubborn], { path: "", patience: 100, take }), /in time/);
  await assert.rejects(asking(process.execPath, ["-e", ""], { path: "", take }), /No answer/);
  await assert.rejects(asking("/nowhere", [], { path: "", take }), /ENOENT/);
});

test("Readings are private to this account, and a damaged one is unknown", async () => {
  const { folder, read } = stage();
  await read();
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(join(folder, "codex.json"))).mode & 0o777, 0o600);
  for (const words of ["{", "null", '{"limits":[{"used":"9"}]}']) {
    await fs.writeFile(join(folder, "claude.json"), words);
    assert.deepEqual(keptLimits(folder, "claude"), []);
  }
});

test("The status line keeps Claude's limits, and speaks only when one is near", async () => {
  const { folder } = stage();
  const say = (used, now = start) =>
    statusNote({ model: { id: "claude-opus" }, rate_limits: { five_hour: { used_percentage: used, resets_at: (start + 120 * minute) / 1000 } } }, { folder, now });
  assert.equal(say(79), "");
  assert.equal(keptLimits(folder, "claude")[0].used, 79);
  assert.equal(say(85.6), "5h 15% left · 12:00p");
  assert.equal(say(20), "5h 15% left · 12:00p", "An idle session's old report");
  assert.equal(say(85.6, start + 121 * minute), "");
  assert.equal(statusNote({ model: { id: "claude-opus" } }, { folder, now: start }), "5h 15% left · 12:00p", "A session that hasn't spoken yet");
  for (const input of [{}, null, "junk"]) assert.equal(statusNote(input, { folder, now: start }), "");
  keep(folder, "antigravity", [{ name: "Week", used: 91, resetsAt: start + 72 * 60 * minute, minutes: 10080, at: start }]);
  assert.equal(statusNote({ model: { id: "Gemini 4" } }, { folder, now: start }), "wk 9% left · Thu");
});

test("A singer can ask how much is left from a terminal", async () => {
  const { folder } = stage();
  keep(folder, "codex", [limit(60)]);
  const said = { out: "", err: "" };
  const io = { env: { CHORALE_USAGE: folder, CODEX_SANDBOX: "seatbelt" }, now: () => start, out: (s) => (said.out += s), err: (s) => (said.err += s) };
  assert.equal(await usage([], io), 0);
  assert.equal(said.out.replace(/\u202f/g, " "), "Claude: unknown\nCodex, 5 hours: 40% left, resets 12:00 PM. Read just now.\nAntigravity: unknown\n");
  assert.equal(await usage(["reset"], io), 1);
  assert.match(said.err, /Usage:/);
});

test("Only Cami's page can see it, and an error gives no reason", async () => {
  const host = "mac.example.ts.net", login = "owner@example.test";
  const good = { host, "tailscale-user-login": login, "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) };
  const ask = async (headers, { method = "GET", read = async () => [] } = {}) => {
    let status = 200, body = "";
    const res = { setHeader() {}, writeHead: (code) => ((status = code), res), end: (words = "") => void (body = words) };
    await usageApi({ host, login, granted: grantGate("1", { host, login }), read })({ headers, method }, res);
    return [status, body];
  };
  assert.deepEqual(await ask(good), [200, '{"plans":[]}']);
  for (const key of Object.keys(good)) assert.equal((await ask(Object.fromEntries(Object.entries(good).filter(([k]) => k !== key))))[0], 403, key);
  assert.equal((await ask(good, { method: "POST" }))[0], 403);
  assert.deepEqual(await ask(good, { read: async () => { throw Error(login); } }), [503, ""]);
});
