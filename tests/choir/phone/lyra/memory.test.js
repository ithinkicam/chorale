import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isUuid } from "../../../../scripts/phone/lyra/history.js";
import { lyraMemory, memoryRoom } from "../../../../scripts/phone/lyra/memory.js";
import { temporary } from "../../../tidy/temporary.js";

function setup() {
  const folder = join(temporary("lyra-memory"), "kept");
  return { folder, file: join(folder, "memory.json"), store: lyraMemory(folder) };
}

test("memory starts empty and reading or missing forgets create nothing", async () => {
  const { folder, store } = setup();
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.forget(randomUUID()), false);
  await assert.rejects(readdir(folder), { code: "ENOENT" });
});

test("remember persists private records across instances and keeps history separate", async () => {
  const { folder, file, store } = setup();
  const historyFile = join(folder, "history.json");
  const first = await store.remember("Cami prefers short paragraphs");
  assert.ok(isUuid(first.id));
  assert.equal(first.text, "Cami prefers short paragraphs");
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(folder), ["memory.json"]);
  await assert.rejects(stat(historyFile), { code: "ENOENT" });

  const reopened = lyraMemory(folder);
  const items = await reopened.list();
  assert.deepEqual(items, [first]);
  // Mutating returned values cannot alter persisted data.
  items[0].text = "tampered";
  items.push({ id: randomUUID(), text: "injected" });
  assert.deepEqual(await reopened.list(), [first]);
});

test("remember deduplicates exact text and returns the existing record even when full", async () => {
  const { store, file } = setup();
  const records = [];
  for (let i = 0; i < memoryRoom.records; i++) {
    records.push(await store.remember(`fact ${i}`));
  }
  const dup = await store.remember("fact 5");
  assert.deepEqual(dup, records[5]);
  assert.equal((await store.list()).length, memoryRoom.records);
  assert.equal(JSON.parse(await readFile(file, "utf8")).records.length, memoryRoom.records);
});

test("remember rejects overflow without evicting existing records", async () => {
  const { store, file } = setup();
  const kept = [];
  for (let i = 0; i < memoryRoom.records; i++) {
    kept.push(await store.remember(`note ${i}`));
  }
  const before = await readFile(file, "utf8");
  await assert.rejects(() => store.remember("note overflow"), /full/i);
  assert.deepEqual(await store.list(), kept);
  assert.equal(await readFile(file, "utf8"), before);
});

test("remember validates nonblank well-formed UTF-8 text within 320 bytes", async () => {
  const { folder, store } = setup();
  for (const bad of ["", "   ", "\n\t", "a\0b", 42, null, undefined, {}, "\ud800", "a".repeat(321), "é".repeat(161)]) {
    await assert.rejects(() => store.remember(bad));
  }
  await assert.rejects(readdir(folder), { code: "ENOENT" });

  const maxAscii = await store.remember("a".repeat(320));
  const maxUtf8 = await store.remember("é".repeat(160));
  assert.equal(Buffer.byteLength(maxAscii.text), 320);
  assert.equal(Buffer.byteLength(maxUtf8.text), 320);
  assert.equal((await store.list()).length, 2);
});

test("forget removes a record by UUID, returns boolean, and rejects invalid ids", async () => {
  const { store } = setup();
  const first = await store.remember("keep me");
  const second = await store.remember("forget me");

  for (const bad of ["", "not-a-uuid", second.id + "\n", null, 123]) {
    await assert.rejects(() => store.forget(bad));
  }

  assert.equal(await store.forget(second.id), true);
  assert.equal(await store.forget(second.id), false);
  assert.deepEqual(await store.list(), [first]);
});

test("damaged or open-permission memory files and folders are refused and never overwritten", async () => {
  const { folder, file, store } = setup();
  const kept = await store.remember("intact");
  const good = await readFile(file, "utf8");

  const assertRefused = async (label) => {
    const before = await readFile(file, "utf8");
    await assert.rejects(() => store.list(), label);
    await assert.rejects(() => store.remember("new"), label);
    await assert.rejects(() => store.forget(kept.id), label);
    assert.equal(await readFile(file, "utf8"), before, label);
  };

  const overfull = Array.from({ length: memoryRoom.records + 1 }, (_, i) => ({
    id: randomUUID(),
    text: `too many ${i}`,
  }));
  const badContents = [
    "",
    "{",
    "null",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ records: [], extra: 1 }),
    JSON.stringify({ records: "nope" }),
    JSON.stringify({ records: [null] }),
    JSON.stringify({ records: [{ id: "bad", text: "ok" }] }),
    JSON.stringify({ records: [{ id: randomUUID(), text: "" }] }),
    JSON.stringify({ records: [{ id: randomUUID(), text: "a".repeat(321) }] }),
    JSON.stringify({ records: [{ id: randomUUID(), text: "ok", extra: 1 }] }),
    JSON.stringify({ records: [kept, kept] }),
    JSON.stringify({ records: [{ id: kept.id, text: "one" }, { id: kept.id, text: "two" }] }),
    JSON.stringify({ records: [{ id: randomUUID(), text: "dup" }, { id: randomUUID(), text: "dup" }] }),
    JSON.stringify({ records: overfull }),
  ];

  for (const content of badContents) {
    await writeFile(file, content, { mode: 0o600 });
    await assertRefused(content.slice(0, 60));
  }

  await writeFile(file, good, { mode: 0o600 });
  await chmod(file, 0o644);
  await assertRefused("world-readable file");
  await chmod(file, 0o600);
  await chmod(folder, 0o755);
  await assertRefused("world-readable folder");
  await chmod(folder, 0o700);
  assert.deepEqual(await store.list(), [kept]);
});

test("symlinks for memory folder or memory.json are never followed", async () => {
  const temp = temporary("lyra-memory-link");
  const realDir = join(temp, "real");
  await mkdir(realDir, { mode: 0o700 });
  const linkDir = join(temp, "link-dir");
  await symlink(realDir, linkDir);

  const dirStore = lyraMemory(linkDir);
  await assert.rejects(() => dirStore.list(), /private/i);
  await assert.rejects(() => dirStore.remember("blocked"), /private/i);
  await assert.rejects(() => dirStore.forget(randomUUID()), /private/i);
  assert.deepEqual(await readdir(realDir), []);

  const targetFile = join(temp, "outside.json");
  const outside = JSON.stringify({ records: [{ id: randomUUID(), text: "outside" }] });
  await writeFile(targetFile, outside, { mode: 0o600 });
  await symlink(targetFile, join(realDir, "memory.json"));

  const fileStore = lyraMemory(realDir);
  await assert.rejects(() => fileStore.list(), /private/i);
  await assert.rejects(() => fileStore.remember("blocked"), /private/i);
  await assert.rejects(() => fileStore.forget(randomUUID()), /private/i);
  assert.equal(await readFile(targetFile, "utf8"), outside);
});

test("concurrent mutations are serialized and never lose updates or exceed capacity", async () => {
  const { folder, store } = setup();
  const secondInstance = lyraMemory(folder);

  const adds = Array.from({ length: 12 }, (_, i) =>
    (i % 2 === 0 ? store : secondInstance).remember(`concurrent ${i}`),
  );
  const created = await Promise.all(adds);
  assert.equal((await store.list()).length, 12);

  // Concurrent duplicate writes return the same single record.
  const dups = await Promise.all([
    store.remember("shared"),
    secondInstance.remember("shared"),
    store.remember("shared"),
  ]);
  assert.equal(new Set(dups.map((r) => r.id)).size, 1);
  assert.equal((await store.list()).length, 13);

  // Racing past the 20-record cap accepts exactly 7 more and rejects the rest.
  const race = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) =>
      (i % 2 === 0 ? store : secondInstance).remember(`race ${i}`),
    ),
  );
  const fulfilled = race.filter((r) => r.status === "fulfilled");
  const rejected = race.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 7);
  assert.equal(rejected.length, 5);
  assert.equal((await store.list()).length, memoryRoom.records);

  // Concurrent forgets remove each targeted record cleanly and leave no temp files.
  const forgets = await Promise.all([
    store.forget(created[0].id),
    secondInstance.forget(created[0].id),
    store.forget(created[1].id),
  ]);
  assert.deepEqual(forgets.filter(Boolean).length, 2);
  assert.equal((await store.list()).length, memoryRoom.records - 2);
  assert.deepEqual(await readdir(folder), ["memory.json"]);
});

test("lyraMemory rejects blank folder arguments", () => {
  assert.throws(() => lyraMemory(""));
  assert.throws(() => lyraMemory("   "));
  assert.throws(() => lyraMemory(null));
});
