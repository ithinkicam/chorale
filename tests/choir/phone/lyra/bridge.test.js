import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, chmod, lstat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { once } from "node:events";
import { request } from "node:http";
import { temporary } from "../../../tidy/temporary.js";
import { connectSeat, openSeat } from "../../../../scripts/phone/lyra/terminal/bridge.js";

function rawRequest(socketPath, method, path, body) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, path, agent: false }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (part) => { data += part; });
      res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("The phone and Herdr share one Lyra rehearsal without duplicate turns", async () => {
  const dir = temporary("seat", "/tmp"), heard = [];
  const seat = await openSeat(dir, async (text) => { heard.push(text); return "Lyra · " + text; });
  try {
    const phone = connectSeat(dir);
    await seat.type("First");
    const last = (await phone()).messages.at(-1);
    assert.equal(last.text, "First");
    const msg = { text: "Next", id: randomUUID(), after: last.id };
    await phone(msg);
    assert.equal((await phone(msg)).messages.length, 4);
    assert.deepEqual(heard, ["First", "Next"]);
    await assert.rejects(phone({ ...msg, id: randomUUID() }), (err) => err === 409);
    const tail = (await phone()).messages.at(-1).id;
    await assert.rejects(phone({ ...msg, after: tail, id: randomUUID(), text: "/bye" }), (err) => err === 400);
    await assert.rejects(phone({ ...msg, after: tail, id: randomUUID(), text: "/fresh" }), (err) => err === 400);
    await assert.rejects(phone({ ...msg, after: tail, id: randomUUID(), text: "\x1b[2J/fresh" }), (err) => err === 400);
    await assert.rejects(phone({ ...msg, after: tail, id: randomUUID(), text: "\x08/bye" }), (err) => err === 400);
    assert.equal(heard.length, 2);
    const keepAfter = (await phone()).messages.at(-1).id;
    await phone({ text: "/keep", id: randomUUID(), after: keepAfter });
    assert.deepEqual(heard, ["First", "Next", "/keep"]);
    await seat.type("/fresh");
    assert.deepEqual((await phone()).messages, []);
    // Retrying a message answered before /fresh must not ask Lyra twice.
    assert.deepEqual((await phone(msg)).messages, []);
    assert.deepEqual(heard, ["First", "Next", "/keep", "/fresh"]);
    await assert.rejects(phone({ ...msg, text: "Different words" }), (err) => err === 409);
    assert.equal(heard.length, 4);
  } finally {
    await seat.close();
  }
  await assert.rejects(access(join(dir, "seat.sock")), { code: "ENOENT" });
});

test("openSeat caps the shared live list at 40 messages and drops oldest pairs first", async () => {
  const dir = temporary("seat-cap", "/tmp");
  const seat = await openSeat(dir, async (text) => "Lyra · reply " + text);
  try {
    const phone = connectSeat(dir);
    for (let i = 1; i <= 22; i++) await seat.type("line " + i);
    const { messages } = await phone();
    assert.equal(messages.length, 40);
    assert.equal(messages[0].text, "line 3");
    assert.equal(messages.at(-1).text, "reply line 22");
  } finally {
    await seat.close();
  }
});

test("openSeat recovers a stale socket left behind after a crash or power outage", async () => {
  const dir = temporary("seat-stale", "/tmp");
  const sock = join(dir, "seat.sock");
  // Bind a real Unix socket, close without letting Node remove it by using a helper listener we unlink?
  // Instead, create a live listener, copy? Better: bind on a separate path, or create via raw net.Server
  // and unlink inside a simulated crash: close(cb) removes it in Node, so spawn a child killed with SIGKILL.
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [
    "-e",
    `import('node:net').then(async ({createServer})=>{const s=createServer();s.listen(${JSON.stringify(sock)},()=>{process.send('ready');});});`,
  ], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await once(child, "message");
  child.kill("SIGKILL");
  await once(child, "exit");
  await chmod(sock, 0o600);
  const before = await lstat(sock);
  assert.equal(before.isSocket(), true);

  const seat = await openSeat(dir, async (text) => "Lyra · " + text);
  try {
    const info = await lstat(sock);
    assert.equal(info.isSocket(), true);
    assert.equal(info.mode & 0o077, 0);
    const phone = connectSeat(dir);
    await seat.type("After outage");
    assert.equal((await phone()).messages.at(-1).text, "After outage");
  } finally {
    await seat.close();
  }
});

test("openSeat refuses a second live seat and leaves the first writer intact", async () => {
  const dir = temporary("seat-live", "/tmp");
  const seat = await openSeat(dir, async (text) => "Lyra · " + text);
  try {
    await assert.rejects(openSeat(dir, async () => "Other"), /already running/);
    const phone = connectSeat(dir);
    await seat.type("Still here");
    assert.equal((await phone()).messages.at(-1).text, "Still here");
  } finally {
    await seat.close();
  }
});

test("openSeat and connectSeat refuse symlinks, regular files, and unsafe socket permissions", async () => {
  const dir = temporary("seat-unsafe", "/tmp");
  const sock = join(dir, "seat.sock");
  const target = join(dir, "target");
  await writeFile(target, "keep", { mode: 0o600 });
  await symlink(target, sock);
  await assert.rejects(openSeat(dir, async () => "no"), /Unsafe rehearsal socket/);
  await assert.rejects(connectSeat(dir)(), (err) => err === 503);
  assert.equal((await lstat(sock)).isSymbolicLink(), true);

  const openDir = temporary("seat-mode", "/tmp");
  await chmod(openDir, 0o755);
  await assert.rejects(openSeat(openDir, async () => "no"), /Unsafe rehearsal folder/);
  await assert.rejects(connectSeat(openDir)(), (err) => err === 503);

  const sockModeDir = temporary("seat-sock-mode", "/tmp");
  const sockModeFile = join(sockModeDir, "seat.sock");
  const dummy = createServer();
  dummy.listen(sockModeFile);
  await once(dummy, "listening");
  await chmod(sockModeFile, 0o644);
  try {
    await assert.rejects(openSeat(sockModeDir, async () => "no"), /Unsafe rehearsal socket/);
    await assert.rejects(connectSeat(sockModeDir)(), (err) => err === 503);
  } finally {
    await new Promise((resolve) => dummy.close(resolve));
  }
});

test("openSeat validates HTTP method, path, payload shape, byte limit, and serializes busy turns", async () => {
  const dir = temporary("seat-valid", "/tmp");
  let release;
  const seat = await openSeat(dir, async (text) => {
    if (text === "slow") await new Promise((resolve) => { release = resolve; });
    return "Lyra · " + text;
  });
  const sock = join(dir, "seat.sock");
  try {
    assert.equal((await rawRequest(sock, "GET", "/other")).status, 404);
    assert.equal((await rawRequest(sock, "DELETE", "/")).status, 405);
    assert.equal((await rawRequest(sock, "POST", "/", JSON.stringify({ text: "hi", id: randomUUID(), after: null, extra: 1 }))).status, 400);
    assert.equal((await rawRequest(sock, "POST", "/", JSON.stringify({ text: "x".repeat(1201), id: randomUUID(), after: null }))).status, 413);
    assert.equal((await rawRequest(sock, "POST", "/", JSON.stringify({ text: "hi", id: "not-a-uuid", after: null }))).status, 400);

    const slow = seat.type("slow");
    const phone = connectSeat(dir);
    assert.equal((await phone()).busy, true);
    await assert.rejects(phone({ text: "second", id: randomUUID(), after: null }), (err) => err === 409);
    release();
    await slow;
    assert.equal((await phone()).busy, false);
    assert.equal((await phone()).messages.at(-1).text, "slow");
  } finally {
    if (release) release();
    await seat.close();
  }
});
