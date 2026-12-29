import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { progress } from "../../../../shared/choir/room/left-note.js";
import { left, readLeft } from "../../../../shared/choir/room/left.js";
import { juneApi } from "../../../../scripts/phone-api.js";
import { juneSource } from "../../../../scripts/phone-source.js";
import { temporary } from "../../../tidy/temporary.js";

const session = "00000000-0000-4000-8000-000000000001";
const here = { address: "t1", created: 1000, turn: 9 };

function singer({ cwd, terminal = here, id = session } = {}) {
  const home = temporary("chorale-left");
  const env = { HOME: home, CHORALE_ROOM: join(home, "room"), ...(id && { CODEX_THREAD_ID: id }) };
  const said = [];
  const run = async (...args) => {
    const code = await left(args, {
      env, cwd: cwd ?? home, now: () => 5000, locate: async () => terminal,
      out: (words) => said.push(words), err: (words) => said.push(words),
    });
    return { code, said: said.join("") };
  };
  return { env, run, home, folder: join(env.CHORALE_ROOM, "left"), read: () => readLeft(env, id) };
}

test("A singer leaves one private note, and a new one replaces it", async () => {
  const one = singer();
  assert.equal((await one.run("First.")).code, 0);
  await one.run("The program is laid out.", "--next", "Set the last page.", "--needs", "Which names?", "--suggests", "Everyone who helped.");
  assert.deepEqual(await one.read(), {
    line: "The program is laid out.", next: "Set the last page.", needs: "Which names?", suggests: "Everyone who helped.", at: 5000, ...here,
  });
  const files = await readdir(one.folder);
  assert.equal(files.length, 1);
  assert.equal((await stat(one.folder)).mode & 0o777, 0o700);
  assert.equal((await stat(join(one.folder, files[0]))).mode & 0o777, 0o600);
  await one.run("--clear");
  assert.equal(await one.read(), null);
});

test("A note that could be refused is never kept, and the refusal doesn't repeat it", async () => {
  const one = singer();
  for (const args of [
    [], [""], ["two\nlines"], ["x".repeat(161)], ["One.", "Two."], ["Ready.", "--needs", "Which?"], ["Ready.", "--suggests", "That."],
    ["password=hunter2hunter2"], ["Ready.", "--next", "Use sk-abcdefghijklmnop1234"], ["--clear", "--private"], ["Words", "--clear"], ["--wrong=secretword"],
  ]) {
    const { code, said } = await one.run(...args);
    assert.equal(code, 1, JSON.stringify(args));
    assert.doesNotMatch(said, /hunter2|abcdefgh|secretword/);
  }
  assert.equal(await one.read(), null);
  assert.equal((await singer({ id: null }).run("Ready.")).code, 1);
});

test("A private conversation keeps no note, now or later", async () => {
  const one = singer();
  await one.run("Before it turned private.");
  const [kept] = await readdir(one.folder), note = await readFile(join(one.folder, kept));
  assert.equal((await one.run("--private")).code, 0);
  assert.equal(await one.read(), null);
  // One being written as the mark was made can still land after it.
  await writeFile(join(one.folder, kept), note, { mode: 0o600 });
  assert.equal(await one.read(), null);
  await one.run("--private");
  assert.equal((await one.run("After.")).code, 1);
  await one.run("--clear");
  assert.equal((await one.run("After clearing.")).code, 1);
  assert.equal((await readdir(one.folder)).filter((name) => name.endsWith(".json")).length, 0);
});

test("A conversation in a therapy or medical folder is refused", async () => {
  for (const name of ["therapy", "Medical"]) {
    const home = temporary("chorale-left-place"), cwd = join(home, name, "notes");
    await mkdir(cwd, { recursive: true });
    const one = singer({ cwd });
    const { code, said } = await one.run("Ready.");
    assert.equal(code, 1, name);
    assert.match(said, /private matters/);
    assert.equal(await one.read(), null);
  }
});

test("A note others could read or wrote badly is not shown", async () => {
  const one = singer();
  await one.run("Ready.");
  const path = join(one.folder, (await readdir(one.folder))[0]);
  const kept = JSON.parse(await readFile(path, "utf8"));
  await chmod(path, 0o644);
  assert.equal(await one.read(), null);
  await chmod(path, 0o600);
  for (const wrong of [{ line: "" }, { line: "two\nlines" }, { at: "soon" }]) {
    await writeFile(path, JSON.stringify({ ...kept, ...wrong }));
    assert.equal(await one.read(), null, JSON.stringify(wrong));
  }
});

test("Progress never calls a note current without grounds", () => {
  const note = { ...here, at: 5000 };
  const now = (more, heard = false) => progress(note, { ...here, state: "done", turn: 10, ...more }, heard, 9000);
  assert.equal(now(), "ended");
  assert.equal(now({ turn: 9, state: "working" }), "writing");
  assert.equal(now({ turn: 11 }), "more");
  assert.equal(now({ state: "working" }), "more");
  assert.equal(now({}, true), "more");
  for (const unclear of [{ turn: 9 }, { turn: 8 }, { turn: undefined }, { address: "t2" }, { created: 2 }])
    assert.equal(now(unclear), "unknown", JSON.stringify(unclear));
  assert.equal(now({}, null), "unknown");
  assert.equal(progress({ ...note, at: 9001 }, { ...here, state: "done", turn: 10 }, false, 9000), "unknown");
});

test("Only the conversation's own snapshot on the phone carries the note", async () => {
  const one = singer();
  const path = `${homedir()}/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${session}.jsonl`;
  const world = { turn: 10, rows: [] };
  const run = async (command, args) => {
    if (command === "/usr/bin/perl") return { code: 0, stdout: "full\n" + world.rows.map(JSON.stringify).join("\n") };
    if (command === "/usr/bin/find") return { code: 0, stdout: path.endsWith(args[2].slice(1)) ? path : "" };
    if (command === "/usr/sbin/lsof") return { code: 0, stdout: "" };
    return { code: 0, stdout: JSON.stringify({
      state: "live", created_ms: 1000, turn: world.turn,
      foreground: { pid: 42, argv: ["/bin/codex", "resume", session] }, status: { app: "codex", state: "idle" },
    }) };
  };
  const source = juneSource({ address: "t1", created: 1000, pid: 42, session, path, run, env: one.env, now: () => 9000 });
  const api = juneApi({ host: "test.example", login: "owner", source });
  const look = async (login = "owner") => {
    const req = Readable.from([]);
    Object.assign(req, { method: "GET", headers: { host: "test.example", "tailscale-user-login": login } });
    let body, status = 200;
    await api(req, { setHeader() {}, writeHead: (code) => ({ end: () => (status = code) }), end: (words) => (body = words) });
    return { status, snapshot: body && JSON.parse(body) };
  };
  assert.equal("left" in (await look()).snapshot, false);
  await one.run("Ready for you.");
  assert.deepEqual((await look()).snapshot.left, { line: "Ready for you.", next: "", needs: "", suggests: "", at: 5000, progress: "ended" });
  assert.equal("left" in (await source.read()), false);
  world.rows = [{ timestamp: new Date(6000).toISOString(), type: "event_msg", payload: { type: "user_message", message: "And the back page?" } }];
  assert.equal((await look()).snapshot.left.progress, "more");
  const visitor = await look("visitor");
  assert.equal(visitor.status, 403);
  assert.equal(visitor.snapshot, undefined);
  await one.run("--private");
  assert.equal("left" in (await look()).snapshot, false);
});
