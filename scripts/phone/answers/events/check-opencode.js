import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { followConversation } from "./changes.js";

test("The open page hears of a new message as OpenCode saves it", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "chorale-opencode-"));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, "opencode"));
  const path = join(folder, "opencode", "opencode.db");
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("pragma journal_mode = wal; create table session_message (id text)");
  const res = Object.assign(new EventEmitter(), { writeHead: () => res, end: () => {} });
  const heard = new Promise((done) => (res.write = (text) => text.includes("changed") && done(true)));
  t.after(() => res.emit("close"));
  followConversation(res, { identity: () => ({ address: "t7", path }) });
  // A change made in the same moment as the watcher starts is missed. The page reads once it is told "ready".
  await new Promise((done) => setTimeout(done, 200));
  db.exec("insert into session_message values ('one')");
  assert.equal(await Promise.race([heard, new Promise((done) => setTimeout(done, 3000, false))]), true);
});
