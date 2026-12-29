import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createECDH, randomBytes } from "node:crypto";
import { join } from "node:path";
import { asBefore, isQuiet, quietFor, validChoices } from "../../../../scripts/phone/alerts/choices.js";
import { pushStore } from "../../../../scripts/phone/alerts/push.js";
import { pushApi } from "../../../../scripts/phone-api.js";
import { Readable } from "node:stream";
import { temporary } from "../../../tidy/temporary.js";

const zone = "America/New_York";
const night = { from: "22:00", to: "07:00", zone };
const at = (text) => Date.parse(text + "-05:00");
const phone = (name) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: "https://web.push.apple.com/" + name, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
};
const folder = () => temporary("chorale-choices");

test("Quiet hours can cross midnight, in the phone's own time zone", () => {
  for (const [time, quiet] of [["2026-12-23T21:59", false], ["2026-12-23T22:00", true], ["2026-12-24T03:00", true], ["2026-12-24T06:59", true], ["2026-12-24T07:00", false]])
    assert.equal(isQuiet(night, at(time)), quiet, time);
  const nap = { from: "13:00", to: "14:30", zone };
  assert.deepEqual(["12:59", "13:00", "14:29", "14:30"].map((t) => isQuiet(nap, at("2026-12-23T" + t))), [false, true, true, false]);
  assert.equal(isQuiet({ ...night, zone: "Europe/London" }, at("2026-12-23T17:30")), true);
  assert.equal(isQuiet(null, at("2026-12-24T03:00")), false);
});

test("How long it has been quiet is counted from the start of this night", () => {
  assert.equal(quietFor(night, at("2026-12-23T22:00")), 0);
  assert.equal(quietFor(night, at("2026-12-24T03:30")), 5.5 * 3600000);
  assert.equal(quietFor({ from: "13:00", to: "14:30", zone }, at("2026-12-23T14:00")), 3600000);
});

test("Only whole, sensible choices are kept", () => {
  assert.deepEqual(validChoices({ needs: false, finishes: true, quiet: { ...night, extra: 1 }, other: 2 }), { needs: false, finishes: true, quiet: night });
  assert.deepEqual(validChoices(asBefore), { needs: true, finishes: false, quiet: null });
  for (const bad of [null, [], "x", {}, { needs: 1, finishes: false, quiet: null }, { needs: true, finishes: false }, { ...asBefore, quiet: true },
    ...[{ from: "25:00" }, { from: "9:00" }, { to: "22:00" }, { zone: "Nowhere/None" }, { zone: undefined }].map((change) => ({ ...asBefore, quiet: { ...night, ...change } }))])
    assert.equal(validChoices(bad), null, JSON.stringify(bad));
});

test("A phone from before the choices keeps the alerts it had", async () => {
  const dir = folder(), old = phone("old");
  writeFileSync(join(dir, "subscriptions.json"), JSON.stringify([old]));
  const store = await pushStore(dir);
  assert.deepEqual(store.phones(), [{ endpoint: old.endpoint, choices: { needs: true, finishes: false, quiet: null }, since: 0, held: {} }]);
  assert.equal(store.chosen(old.endpoint), null);
  await store.add(old);
  assert.equal(store.phones().length, 1);
});

test("Each phone's choices are its own, private, and survive a restart and a new visit", async () => {
  const dir = folder(), [a, b] = [phone("a"), phone("b")];
  const store = await pushStore(dir);
  await store.add(a);
  await store.add(b);
  await store.choose(a.endpoint, { needs: false, finishes: true, quiet: night }, at("2026-12-23T15:00"));
  await store.add(a);
  assert.equal(statSync(join(dir, "choices.json")).mode & 0o777, 0o600);
  const again = await pushStore(dir);
  assert.deepEqual(again.chosen(a.endpoint), { needs: false, finishes: true, quiet: night });
  assert.equal(again.chosen(b.endpoint), null);
  await assert.rejects(again.choose(a.endpoint, { needs: "yes" }));
  await assert.rejects(again.choose("https://web.push.apple.com/unknown", asBefore));
  // An older server reads and rewrites this file, so it holds nothing new.
  for (const sub of JSON.parse(readFileSync(join(dir, "subscriptions.json"), "utf8"))) assert.deepEqual(Object.keys(sub).sort(), ["endpoint", "keys"]);
});

test("Turning alerts off forgets that phone and its choices, and no other", async () => {
  const dir = folder(), [a, b] = [phone("a"), phone("b")];
  const store = await pushStore(dir);
  for (const sub of [a, b]) {
    await store.add(sub);
    await store.choose(sub.endpoint, { ...asBefore, finishes: true });
  }
  await store.forget(a.endpoint);
  const sent = [];
  await store.send({ body: "x" }, { contact: "mailto:a@example.invalid", fetch: async (url) => (sent.push(url), { status: 201 }) });
  assert.deepEqual(sent, [b.endpoint]);
  assert.ok(!readFileSync(join(dir, "choices.json"), "utf8").includes("/a"));
  assert.deepEqual((await pushStore(dir)).phones().map((p) => p.endpoint), [b.endpoint]);
});

test("Damaged choices fall back to the alerts a phone had before", async () => {
  const dir = folder(), a = phone("a"), b = phone("b");
  const store = await pushStore(dir);
  await store.add(a);
  await store.add(b);
  for (const text of ["not json", "[]", JSON.stringify({ [a.endpoint]: { needs: "no" }, [b.endpoint]: { ...asBefore, needs: false } })]) {
    writeFileSync(join(dir, "choices.json"), text);
    const { phones } = await pushStore(dir);
    assert.deepEqual(phones().find((p) => p.endpoint === a.endpoint).choices, { needs: true, finishes: false, quiet: null });
  }
  assert.equal((await pushStore(dir)).chosen(b.endpoint).needs, false);
});

test("The phone saves choices and turns alerts off through the server, with the same checks as before", async () => {
  const store = await pushStore(folder()), sub = phone("a");
  const api = pushApi({ host: "test.example", login: "owner", store });
  const headers = { host: "test.example", "tailscale-user-login": "owner", origin: "https://test.example", "x-chorale": "1", "content-type": "application/json" };
  const ask = async (body, extra = {}) => {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: "POST", headers: { ...headers, ...extra } });
    const out = { code: 200, body: "" };
    await api(req, { setHeader() {}, writeHead(code) { out.code = code; return this; }, end(text = "") { out.body = text; } });
    return { code: out.code, body: out.body ? JSON.parse(out.body) : null };
  };
  assert.deepEqual(await ask(sub), { code: 200, body: { ok: true, choices: null, usual: asBefore } });
  const wanted = { needs: true, finishes: true, quiet: night };
  assert.deepEqual((await ask({ ...sub, choices: wanted })).body.choices, wanted);
  assert.deepEqual((await ask(sub)).body.choices, wanted);
  assert.equal((await ask({ ...sub, choices: { needs: 1 } })).code, 400);
  assert.deepEqual(store.chosen(sub.endpoint), wanted);
  assert.equal((await ask({ endpoint: sub.endpoint, off: true }, { "tailscale-user-login": "someone" })).code, 403);
  assert.equal((await ask({ endpoint: sub.endpoint, off: true }, { origin: "https://elsewhere.example" })).code, 403);
  assert.equal(store.count, 1);
  assert.deepEqual(await ask({ endpoint: sub.endpoint, off: true }), { code: 200, body: { ok: true } });
  assert.equal(store.count, 0);
  assert.equal((await ask({ endpoint: sub.endpoint, off: true })).code, 200);
  assert.equal((await ask({ endpoint: 5, off: true })).code, 400);
});

test("Setting quiet hours in the night brings back nothing already sent", async () => {
  const store = await pushStore(folder()), a = phone("a"), when = at("2026-12-24T01:00");
  await store.add(a);
  await store.choose(a.endpoint, { ...asBefore, quiet: night }, when);
  const [{ since, held }] = store.phones();
  assert.deepEqual([since, held], [when, {}]);
  const record = { state: "live", status: { app: "codex", state: "blocked" }, status_ms: at("2026-12-24T00:30") };
  const { alerting } = await import("../../../../scripts/phone/alerts/alerting.js");
  let now = at("2026-12-24T01:05");
  const alerts = alerting({ store, words: async () => assert.fail("Nothing to say"), get: async () => record, began() {}, contact: "mailto:a@example.invalid", now: () => now });
  for (const time of ["2026-12-24T01:05", "2026-12-24T07:00"]) {
    now = at(time);
    await alerts.tick({ waiting: () => [{ terminal: "t1", at: record.status_ms, latest: record.status_ms }] });
  }
  assert.deepEqual(store.phones()[0].held, {});
});

test("Requests held for a phone survive a restart, and damaged ones are dropped", async () => {
  const dir = folder(), a = phone("a"), store = await pushStore(dir);
  await store.add(a);
  await store.choose(a.endpoint, { ...asBefore, quiet: night }, 5);
  await store.hold(a.endpoint, "t1", 20);
  await store.hold(a.endpoint, "t1", 10);
  assert.deepEqual((await pushStore(dir)).phones()[0].held, { t1: 20 });
  const file = join(dir, "choices.json"), kept = JSON.parse(readFileSync(file, "utf8"));
  kept[a.endpoint].held = { t1: "soon", t2: 7 };
  writeFileSync(file, JSON.stringify(kept));
  const again = await pushStore(dir);
  assert.deepEqual(again.phones()[0].held, { t2: 7 });
  await again.release(a.endpoint);
  assert.deepEqual((await pushStore(dir)).phones()[0].held, {});
});
