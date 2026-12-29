import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { crc32, deflateSync } from "node:zlib";
import { imageId, picture } from "../../../scripts/phone-images.js";
import { agentSource, juneSource } from "../../../scripts/phone-source.js";

const session = "00000000-0000-4000-8000-000000000001";
const path = `${homedir()}/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${session}.jsonl`;
const core = `${homedir()}/.local/bin/herdr-core`;

function record(state = "idle") {
  return {
    state: "live",
    created_ms: 1000,
    foreground: { pid: 42, argv: ["/bin/codex", "resume", session] },
    status: { app: "codex", state },
  };
}

function fake({ info = record(), rows = [], sendCode = 0, sendStdout = "", sips, ...options } = {}) {
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (command === "/usr/bin/perl")
      return {
        code: 0,
        stdout: "full\n" + rows.map(JSON.stringify).join("\n"),
      };
    if (command === "/usr/bin/sips") return { code: 0, stdout: "", ...(await sips(args)) };
    if (args[0] === "send") return { code: sendCode, stdout: sendStdout };
    if (command === "/usr/sbin/lsof") return { code: 0, stdout: "" };
    if (command === "/usr/bin/find") {
      const wanted = args[2].slice(1);
      return { code: 0, stdout: path.endsWith(wanted) ? path : "" };
    }
    return { code: 0, stdout: JSON.stringify(info) };
  };
  const make = options.sendWhileWorking ? agentSource : juneSource;
  const source = make({
    address: "t1",
    created: 1000,
    pid: 42,
    session,
    path,
    sendEnabled: true,
    run,
    ...options,
  });
  const sends = () => calls.filter((call) => call[1] === "send");
  return { ...source, calls, sends };
}

const message = (type, text) => ({
  type: "event_msg",
  payload: { type, message: text },
});

test("Reading returns the last 40 public messages and no tool data", async () => {
  const rows = Array.from({ length: 41 }, (_, i) =>
    message(i % 2 ? "agent_message" : "user_message", `m${i}`),
  );
  rows.push({
    type: "response_item",
    payload: { type: "function_call", name: "exec", arguments: "secret" },
  });
  const result = await fake({ rows }).read();
  assert.equal(result.turns.length, 40);
  assert.deepEqual(result.turns[0], { by: "June", text: "m1" });
  assert.deepEqual(result.turns.at(-1), { by: "Cami", text: "m40" });
  assert.equal(result.status, "idle");
  assert.equal(result.canSend, true);
});

test("A changed identity blocks reading and sending", async () => {
  const changes = [
    (r) => (r.state = "exited"),
    (r) => (r.created_ms = 1001),
    (r) => (r.foreground.pid = 43),
    (r) => (r.status.app = "claude"),
    (r) => (r.foreground.argv[2] = session.replace(/1$/, "2")),
  ];
  const cases = changes.map((change) => {
    const info = record();
    change(info);
    return { info };
  });
  cases.push({ path: "/tmp/elsewhere.jsonl" });
  cases.push({ path: path.replace(/1\.jsonl$/, "2.jsonl") });
  for (const options of cases) {
    const source = fake(options);
    await assert.rejects(source.read(), /session changed/);
    await assert.rejects(source.send("hi"), /session changed/);
    // The conversation is looked up again, but nothing is read from it.
    assert.ok(source.calls.every((call) => call[0] !== "/usr/bin/perl"));
    assert.equal(source.sends().length, 0);
  }
});

test("Sending guards idle turns and sends done turns once", async () => {
  for (const [state, guard] of [
    ["idle", ["--if", "idle"]],
    ["done", []],
  ]) {
    const source = fake({ info: record(state) });
    await source.send("--hello");
    assert.deepEqual(source.sends(), [
      [core, "send", ...guard, "--", "t1", "--hello"],
    ]);
  }
});

test("Busy, disabled and empty sends never reach the terminal", async () => {
  for (const [options, text] of [
    [{ info: record("working") }, "hi"],
    [{ info: record("blocked") }, "hi"],
    [{ sendEnabled: false }, "hi"],
    [{}, "  "],
  ]) {
    const source = fake(options);
    await assert.rejects(source.send(text));
    assert.equal(source.sends().length, 0);
  }
});

test("A refused send throws without a retry", async () => {
  const source = fake({ sendCode: 1 });
  await assert.rejects(source.send("hi"), /not sent/);
  assert.equal(source.sends().length, 1);
});

test("A session change during photo import blocks delivery", async () => {
  let changed = false;
  const source = fake({
    run: async (cmd, args) => {
      if (cmd === "/usr/sbin/lsof") return { code: 0, stdout: `n${path}\n` };
      if (cmd === "/usr/bin/head") return { code: 0, stdout: "{}\n" };
      if (args[0] === "get") {
        const info = record();
        if (changed) info.foreground.pid++;
        return { code: 0, stdout: JSON.stringify(info) };
      }
      assert.equal(args[0], "file");
      changed = true;
      return {
        code: 0,
        stdout: "/tmp/chorale-images/00000000-0000-4000-8000-000000000001.png",
      };
    },
  });
  await assert.rejects(
    source.send("", ["data:image/jpeg;base64,/9j/2Q=="]),
    /session changed/,
  );
  assert.equal(changed, true);
});

test("A message from another agent carries that agent's name, not Cami's", async () => {
  const rows = [
    message("user_message", "From me"),
    message("user_message", '<hc from="t7 review">All done</hc>'),
    message("user_message", "<hc>t7 exited (exit 0)</hc>"),
  ];
  const singers = () => ({ seats: { t7: { name: "Wren" } } });
  const { turns } = await fake({ rows, singers }).read();
  assert.deepEqual(turns, [
    { by: "Cami", text: "From me" },
    { by: "Wren", note: true, text: "All done" },
  ]);
});

const noon = new Date(2026, 11, 22, 12, 0).getTime();
const stoppedRow = (message = "Try again at 4:23 PM.") => ({
  timestamp: new Date(noon).toISOString(),
  type: "event_msg",
  payload: {
    type: "task_complete",
    error: { message, codex_error_info: "usage_limit_exceeded" },
  },
});
const reset = new Date(2026, 11, 22, 16, 23).getTime();

test("A stopped agent says so and cannot be sent to before its reset time", async () => {
  for (const state of ["error", "done", "idle"]) {
    const source = fake({
      info: record(state),
      rows: [message("user_message", "Go"), stoppedRow()],
      now: () => noon,
    });
    const snapshot = await source.read();
    assert.deepEqual(snapshot.turns.at(-1), {
      id: "2026-12-22T17:00:00.000Z/1",
      by: "June",
      stop: true,
      text: "June is out of Codex usage. Try again at 4:23 PM.",
    });
    assert.deepEqual(snapshot.stop, { until: reset });
    assert.equal(snapshot.canSend, false);
    await assert.rejects(source.send("hi"));
    assert.equal(source.sends().length, 0);
  }
});

test("After the reset time, or with none, a stopped session in error takes one message", async () => {
  for (const [rows, time, stop] of [
    [[stoppedRow()], reset, undefined],
    [[stoppedRow("Usage is used up.")], noon, { until: null }],
  ]) {
    const source = fake({ info: record("error"), rows, now: () => time });
    const snapshot = await source.read();
    assert.equal(snapshot.canSend, true);
    assert.deepEqual(snapshot.stop, stop);
    await source.send("hi");
    assert.deepEqual(source.sends(), [[core, "send", "--", "t1", "hi"]]);
  }
});

test("Any other error still cannot be sent to", async () => {
  for (const rows of [
    [],
    [stoppedRow(), message("user_message", "Later")],
  ]) {
    const source = fake({ info: record("error"), rows, now: () => reset });
    const snapshot = await source.read();
    assert.equal(snapshot.canSend, false);
    assert.equal(snapshot.stop, undefined);
    await assert.rejects(source.send("hi"));
    assert.equal(source.sends().length, 0);
  }
});

test("A usage stop that lands just before sending holds the message", async () => {
  const rows = [];
  const source = fake({ rows, now: () => noon });
  assert.equal((await source.read()).canSend, true);
  rows.push(stoppedRow());
  await assert.rejects(source.send("hi"));
  assert.equal(source.sends().length, 0);
});

test("A message from another agent after a stop supersedes it", async () => {
  const rows = [stoppedRow(), message("user_message", '<hc from="t7">Back</hc>')];
  const snapshot = await fake({ rows, now: () => noon }).read();
  assert.equal(snapshot.stop, undefined);
  assert.equal(snapshot.turns[0].text, "June ran out of Codex usage.");
  assert.equal(snapshot.turns[1].note, true);
});

test("A blocked or working agent is never reported as out of usage", async () => {
  for (const state of ["blocked", "working"]) {
    const snapshot = await fake({ info: record(state), rows: [stoppedRow()], now: () => noon }).read();
    assert.equal(snapshot.status, state);
    assert.equal(snapshot.stop, undefined);
    assert.equal(snapshot.canSend, false);
  }
});

test("Send anyway passes only the wait for usage", async () => {
  const rows = [stoppedRow()];
  for (const state of ["idle", "done", "error"]) {
    const source = fake({ info: record(state), rows, now: () => noon });
    const snapshot = await source.read();
    assert.equal(snapshot.canSend, false);
    assert.equal(snapshot.canSendAnyway, true);
    await assert.rejects(source.send("Hello"));
    await source.send("Hello", [], undefined, { anyway: true });
    assert.equal(source.sends().length, 1);
  }
  const refused = [
    { info: record("blocked"), rows },
    { info: record("working"), rows },
    { info: record("error"), rows: [message("user_message", "Go")] },
    { info: record("idle"), rows, sendEnabled: false },
    { info: { ...record("idle"), created_ms: 1001 }, rows },
  ];
  for (const options of refused) {
    const source = fake({ ...options, now: () => noon });
    const snapshot = await source.read().catch(() => ({}));
    assert.ok(!snapshot.canSendAnyway);
    await assert.rejects(source.send("Hello", [], undefined, { anyway: true }));
    assert.equal(source.sends().length, 0);
  }
  const free = await fake({ rows: [message("user_message", "Go")], now: () => noon }).read();
  assert.equal(free.canSendAnyway, undefined);
});

test("Pictures reach the phone by a name, and only ones in this conversation", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "chorale-test-")));
  await mkdir(join(folder, "chorale-images"));
  const name = "59f26b31-853b-42a8-a70b-166265a041fb.png";
  const file = join(folder, "chorale-images", name);
  const linked = file.replace("59f26b31", "69f26b31");
  const outside = join(folder, "private.png");
  await writeFile(file, png(4, 3));
  await writeFile(outside, "private");
  await symlink(outside, linked);
  try {
    const say = (path) => message("user_message", "Look\n\nPlease view the attached local image:\n" + path);
    const made = [];
    const source = fake({
      rows: [
        ...["/" + session + "/exec-1.png", "/elsewhere/exec-1.png"].map((place) => ({
          type: "event_msg",
          payload: { type: "item_completed", item: { type: "Extension", kind: "image_gen.generation", id: place, status: "completed", savedPath: homedir() + "/.codex/generated_images" + place } },
        })),
        say(file), say(linked), message("agent_message", "See " + outside)],
      sips: async (args) => {
        made.push(args.at(-1));
        await writeFile(args.at(-1), "small pixels");
      },
    });
    const { turns } = await source.read();
    const own = homedir() + "/.codex/generated_images/" + session + "/exec-1.png";
    assert.deepEqual(turns.slice(0, 3), [
      { by: "June", text: "", images: [imageId(own)] },
      { by: "June", text: "Image · open Terminal to see it" },
      { by: "Cami", text: "Look", images: [imageId(file)] },
    ]);
    assert.ok(!JSON.stringify(turns.slice(0, 3)).includes(folder));
    assert.equal(String(await source.image(imageId(file))), "small pixels");
    await assert.rejects(source.image(imageId(file), "small", AbortSignal.abort()), { name: "AbortError" });
    assert.equal(await source.image(imageId(linked)), null);
    assert.equal(await source.image(imageId(outside)), null);
    assert.equal(made.length, 1);
    await assert.rejects(readFile(made[0]), { code: "ENOENT" });
    await rm(file);
    assert.equal(await source.image(imageId(file)), null);
  } finally {
    await rm(folder, { recursive: true });
  }
});

const chunk = (kind, data) => {
  const words = Buffer.concat([Buffer.from(kind), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(words));
  return Buffer.concat([size, words, sum]);
};
function png(width, height, rows = height) {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  const pixels = deflateSync(Buffer.alloc((width * 3 + 1) * rows, 90));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

// Real files in a made-up folder, drawn smaller by the Mac's own program.
async function shelf(work) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "chorale-test-")));
  const path = join(folder, "exec-1.png"), exec = promisify(execFile), seen = [];
  const run = async (file, args) => {
    seen.push(args);
    return { code: 0, ...(await exec(file, args)) };
  };
  try {
    await work({ folder, path, seen, get: (size, by = run) => picture([{ role: "image", path }], imageId(path), by, size) });
  } finally {
    await rm(folder, { recursive: true });
  }
}
/** The width and height a JPEG gives for itself. */
function sizeOf(jpeg) {
  for (let at = 2; at < jpeg.length; at += 2 + jpeg.readUInt16BE(at + 2))
    if ([0xc0, 0xc2].includes(jpeg[at + 1])) return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
}

test("A picture comes small for the conversation and larger when opened, and is never blown up", () =>
  shelf(async ({ path, get }) => {
    await writeFile(path, png(2400, 1200));
    assert.deepEqual(sizeOf(await get("small")), [720, 360]);
    assert.deepEqual(sizeOf(await get()), [1800, 900]);
    await writeFile(path, png(60, 40));
    assert.deepEqual(sizeOf(await get()), [60, 40]);
  }));

test("A huge or damaged picture is refused before anything draws it", () =>
  shelf(async ({ path, seen, get }) => {
    const whole = png(40, 30), changed = Buffer.from(whole);
    changed[45] ^= 1;
    for (const [bytes, status] of [
      [png(20000, 20000, 1), 413],
      [whole.subarray(0, -20), 422],
      [changed, 422],
      ["", 422],
      ["%PDF-1.4 not a picture", 422],
      ['<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>', 422],
    ]) {
      await writeFile(path, bytes);
      await assert.rejects(get(), { status });
    }
    assert.deepEqual(seen, []);
    await writeFile(path, whole);
    await assert.rejects(get("small", async () => ({ code: 13, stdout: "" })), { status: 422 });
    // The server's own runner throws instead. One stopped for being slow isn't damage.
    await assert.rejects(get("small", async () => { throw Object.assign(Error(), { code: 13 }); }), { status: 422 });
    await assert.rejects(get("small", async () => { throw Object.assign(Error(), { code: null, killed: true }); }), (error) => error.killed && !error.status);
    await rm(path);
    assert.equal(await get(), null);
  }));

test("A picture swapped for a link, or in a linked folder, is never read", () =>
  shelf(async ({ folder, path, seen, get }) => {
    const secret = join(folder, "secret.png");
    await writeFile(secret, png(8, 8));
    await symlink(secret, path);
    assert.equal(await get(), null);
    await mkdir(join(folder, "real"));
    await writeFile(join(folder, "real", "exec-2.png"), png(8, 8));
    await symlink(join(folder, "real"), join(folder, "linked"));
    const through = join(folder, "linked", "exec-2.png");
    assert.equal(await picture([{ role: "image", path: through }], imageId(through), async (_file, args) => (seen.push(args), { code: 0 })), null);
    assert.deepEqual(seen, []);
    // What was checked is what gets drawn, even if the file changes after.
    await rm(path);
    await writeFile(path, png(8, 8));
    const used = [];
    const drawn = await get("small", async (_file, args) => {
      used.push(...args);
      await writeFile(args.at(-1), "drawn");
      return { code: 0 };
    });
    assert.equal(String(drawn), "drawn");
    assert.ok(!used.includes(path));
  }));

test("Something that isn't a file can't hold the server up", { timeout: 5000 }, () =>
  shelf(async ({ path, get }) => {
    await promisify(execFile)("/usr/bin/mkfifo", [path]);
    assert.equal(await get(), null);
  }));

test("A picture too thin to see small is refused for its shape, and isn't called damaged", () =>
  shelf(async ({ path, seen, get }) => {
    for (const [width, height] of [[3, 10000], [10000, 3], [1, 721]]) {
      await writeFile(path, png(width, height));
      for (const size of ["small", "large"]) await assert.rejects(get(size), { status: 415 });
    }
    await writeFile(path, png(3, 10000).subarray(0, -20));
    await assert.rejects(get(), { status: 422 });
    assert.deepEqual(seen, []);
    // The thinnest that is still drawn, both ways.
    for (const [width, height] of [[1, 720], [14, 10000], [10000, 14]]) {
      await writeFile(path, png(width, height));
      for (const size of ["small", "large"]) assert.ok(Math.min(...sizeOf(await get(size))) >= 1);
    }
  }));

test("Two pictures are drawn at a time, and one whose page has gone gives up its place", { timeout: 10000 }, () =>
  shelf(async ({ path }) => {
    await writeFile(path, png(8, 8));
    const items = [{ role: "image", path }], started = [];
    const run = (_file, args) =>
      new Promise((done, fail) => started.push({ fail, done: () => writeFile(args.at(-1), "drawn").then(() => done({ code: 0 })) }));
    const leaving = new AbortController();
    const ask = (signal) => picture(items, imageId(path), run, "small", signal);
    const begun = async (n) => {
      while (started.length < n) await new Promise(setImmediate);
      // Long enough for one more to begin, if it were going to.
      for (let i = 0; i < 40; i++) await readFile(path);
      assert.equal(started.length, n);
    };
    const [first, second, third, fourth] = [ask(), ask(), ask(leaving.signal), ask()];
    // Either of the first two may be drawn first.
    const ended = Promise.allSettled([first, second, fourth]);
    const gone = assert.rejects(third, { name: "AbortError" });
    await begun(2);
    leaving.abort();
    await gone;
    // A picture that fails still gives its place to the next.
    started[0].fail(Error("slow"));
    await begun(3);
    started[1].done();
    started[2].done();
    const all = await ended;
    assert.deepEqual(all.map(({ value, reason }) => String(value ?? reason.message)).sort(), ["drawn", "drawn", "slow"]);
    // Nobody is left holding a place.
    const [fifth, sixth] = [ask(), ask()];
    await begun(5);
    started[3].done();
    started[4].done();
    await Promise.all([fifth, sixth]);
    await assert.rejects(ask(AbortSignal.abort()), { name: "AbortError" });
  }));

test("Send reports only what Herdr's reply proves about where the message landed", async () => {
  for (const [state, sendWhileWorking, stdout, expected] of [
    ["idle", false, '{"started":true,"turn":7}', { turn: 7, landed: "started" }],
    ["working", true, '{"started":false,"turn":7}', { turn: 7, landed: "joined" }],
    ["working", true, '{"started":false}', { turn: undefined, landed: "joined" }],
    ["working", true, '{"started":true,"status":"working","turn":7}', { turn: 7, landed: "joined" }],
    ["done", false, '{"started":false,"turn":7}', { turn: 7, landed: "none" }],
    ["idle", false, '{"started":null,"turn":7}', { turn: 7 }],
    ["idle", false, '{"started":true}', { turn: undefined }],
    ["idle", false, "not json", {}],
    ["idle", false, "", {}],
  ]) {
    const source = fake({ info: record(state), sendWhileWorking, sendStdout: stdout });
    assert.deepEqual(await source.send("Hello"), expected, `${state} ${stdout}`);
  }
});
