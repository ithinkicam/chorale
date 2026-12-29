import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { followJune } from "../../../scripts/phone/june.js";
import { agentDirectory } from "../../../scripts/phone/agents.js";
import { liveApis } from "../../../scripts/phone-api.js";
import { imageId } from "../../../scripts/phone-images.js";
import { needsYou } from "../../../scripts/phone/alerts/watch.js";

const core = `${homedir()}/.local/bin/herdr-core`;
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const rollout = (n) =>
  `${homedir()}/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${id(n)}.jsonl`;
const face = { skin: 1, hair: 2, style: 3, glasses: false, beard: false, moustache: false };
const pin = {
  address: "t1",
  created: 1000,
  pid: 10,
  session: id(1),
  path: rollout(1),
  sendEnabled: true,
};

const terminal = (pid, session, state = "idle") => ({
  state: "live",
  created_ms: pid * 100,
  foreground: { pid, argv: ["codex", "resume", id(session)] },
  status: { app: "codex", state },
});

const people = (seats) => ({
  people: {
    p1: { name: "June", face, app: "codex", sessions: [id(1), id(2)] },
    p2: { name: "Wren", face, app: "codex", sessions: [id(3)] },
  },
  seats,
  past: [],
});
const seat = (person, session, pid, since = 1) => ({
  person,
  session: id(session),
  pid,
  since,
});

function herd({ saved, terminals, allow, change, settings = pin, said = { type: "agent_message", message: "Here" }, draw } = {}) {
  const state = { saved, terminals, fails: null };
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (state.fails && [command.split("/").pop(), args[0]].includes(state.fails))
      return { code: 1, stdout: "" };
    if (command === core && args[0] === "ls")
      return {
        code: 0,
        stdout: JSON.stringify({
          terminals: Object.entries(state.terminals).map(([address, t]) => ({
            address,
            state: "live",
            agent: "codex",
            status: t.status.state,
          })),
        }),
      };
    if (command === core && args[0] === "get") {
      change?.(state, calls);
      if (state.failsAt === args[1]) return { code: 1, stdout: "" };
      // As execFile does for a terminal that has gone.
      if (!state.terminals[args[1]]) throw Error("no such terminal");
      return { code: 0, stdout: JSON.stringify(state.terminals[args[1]]) };
    }
    if (command === core && args[0] === "send") return { code: 0, stdout: "" };
    if (command === "/usr/sbin/lsof") return { code: 0, stdout: "" };
    if (command === "/usr/bin/find")
      return { code: 0, stdout: rollout(Number(args[2].slice(-18, -6))) + "\n" };
    if (command === "/usr/bin/perl")
      return {
        code: 0,
        stdout:
          "full\n" +
          JSON.stringify({ type: "event_msg", payload: said }),
      };
    if (command === "/usr/bin/sips") return draw(args);
    return { code: 1, stdout: "" };
  };
  const singers = () => state.saved;
  const june = followJune({ pin: settings, singers, run, allow });
  const directory = agentDirectory({
    run,
    pinned: june.where,
    sendEnabled: true,
    allow,
    singers,
  });
  const sends = () => calls.filter((c) => c[0] === core && c[1] === "send");
  const rows = async () =>
    (await directory.list()).map((a) => [a.address, a.name, a.pinned]);
  return { june, directory, sends, rows, state, calls };
}

const atT1 = () => ({
  saved: people({ t1: seat("p1", 1, 10) }),
  terminals: { t1: terminal(10, 1) },
});
const moveToT7 = (state) => {
  state.saved = people({ t1: seat("p2", 3, 30, 5), t7: seat("p1", 1, 70, 6) });
  state.terminals = { t1: terminal(30, 3), t7: terminal(70, 1) };
};

test("June moves to a new terminal and keeps her draft", async () => {
  const room = herd(atT1());
  const before = await room.june.source.read();
  assert.equal(before.address, "t1");
  moveToT7(room.state);
  const after = await room.june.source.read();
  assert.equal(after.address, "t7");
  assert.equal(after.name, "June");
  assert.equal(after.draftKey, before.draftKey);
  assert.deepEqual(after.turns, [{ by: "June", text: "Here" }]);
  await room.june.source.send("hi", [], before.draftKey);
  assert.deepEqual(room.sends(), [[core, "send", "--if", "idle", "--", "t7", "hi"]]);
  assert.equal((await room.june.where()).address, "t7");
});

test("Someone else at June's old address is not June", async () => {
  const room = herd(atT1());
  const { draftKey } = await room.june.source.read();
  moveToT7(room.state);
  assert.deepEqual(await room.rows(), [
    ["t1", "Wren", false],
    ["t7", "June", true],
  ]);
  const other = await (await room.directory.open("t1")).read();
  assert.equal(other.name, "Wren");
  assert.notEqual(other.draftKey, draftKey);
  await assert.rejects((await room.directory.open("t1")).send("hi", [], draftKey), /session changed/);
  assert.equal(room.sends().length, 0);
});

test("A newcomer at June's old address is not called June before the roster looks", async () => {
  const room = herd({
    saved: people({ t1: seat("p1", 1, 10) }),
    terminals: { t1: terminal(30, 9) },
  });
  assert.deepEqual(await room.rows(), [["t1", "Codex", false]]);
  assert.equal((await room.june.source.read()).running, false);
});

test("June not running says so, keeps her face and resume command, and takes nothing", async () => {
  const room = herd(atT1());
  const { draftKey } = await room.june.source.read();
  room.state.terminals = { t2: terminal(20, 3) };
  room.state.saved = people({ t1: seat("p1", 2, 10), t2: seat("p2", 3, 20) });
  const away = await room.june.source.read();
  assert.equal(away.running, false);
  assert.equal(away.name, "June");
  assert.equal(away.draftKey, null);
  assert.equal(away.canSend, false);
  assert.deepEqual(away.turns, []);
  assert.match(away.face, /^api\/faces\/123000-codex-idle-/);
  assert.equal(away.profile.command, "codex resume " + id(2));
  assert.deepEqual(away.profile.earlier, [id(1)]);
  assert.equal("story" in away.profile, false);
  const story = { about: "An invented alto.", memories: ["A quiet night"] };
  room.state.saved.people.p1.story = story;
  assert.deepEqual((await room.june.source.read()).profile.story, story);
  assert.deepEqual(away.profile.terms, { gender: null, pronouns: null });
  await assert.rejects(room.june.source.send("hi", [], draftKey), (e) => e.status === 409);
  assert.equal(room.sends().length, 0);
  assert.deepEqual(await room.rows(), [["t2", "Wren", false]]);
});

test("June in an open terminal the roster can't vouch for is neither running nor away, and has no command", async () => {
  const room = herd(atT1());
  const { draftKey } = await room.june.source.read();
  const command = async () => (await room.june.source.read()).profile.command;
  room.state.saved = people({ t1: { ...seat("p1", 1, 10), unsure: true } });
  const doubt = await room.june.source.read();
  assert.deepEqual([doubt.name, doubt.running, doubt.status, doubt.canSend, doubt.draftKey], ["June", null, "Can’t tell", false, null]);
  assert.doesNotMatch(JSON.stringify(doubt), /codex resume|0{8}-0000-4000-8000-0{11}1/, "nothing here says which conversation it would be");
  assert.equal((await room.june.where()).unsure, true);
  await assert.rejects(room.june.source.send("hi", [], draftKey), (e) => e.status === 409 && /can't tell/.test(e.message));
  assert.equal(room.sends().length, 0);
  // Sure again: first closed, and then open and known.
  room.state.terminals = {};
  assert.equal((await room.june.source.read()).running, false);
  assert.equal(await command(), "codex resume " + id(1));
  assert.equal((await room.june.where()).unsure, false);
  Object.assign(room.state, atT1());
  const back = await room.june.source.read();
  assert.deepEqual([back.address, back.status, "running" in back], ["t1", "idle", false]);
});

test("While the Mac can't tell, no earlier conversation is listed either, whichever seat is in doubt", async () => {
  const doubt = (seat) => ({ ...seat, unsure: true });
  for (const [seats, open] of [
    [{ t1: doubt(seat("p1", 1, 10, 1)), t7: seat("p1", 2, 70, 9) }, ["t1"]],
    [{ t1: doubt(seat("p1", 1, 10, 1)), t7: doubt(seat("p1", 2, 70, 9)) }, ["t1", "t7"]],
    [{ t1: { person: "p1", pid: 10, since: 1, unsure: true } }, ["t1"]],
  ]) {
    const room = herd({ saved: people(seats), terminals: Object.fromEntries(open.map((address) => [address, terminal(10, 1)])) });
    const said = await room.june.source.read();
    assert.equal(said.running, null);
    assert.deepEqual(said.profile.earlier, []);
    assert.doesNotMatch(JSON.stringify(said), /0{8}-0000-4000-8000/);
    // Once it is known that they have closed, the rest are listed again.
    room.state.terminals = {};
    assert.equal((await room.june.source.read()).profile.earlier.length, 1);
  }
});

test("June found in one terminal is running, whatever an older one is doing", async () => {
  const room = herd({
    saved: people({ t1: { ...seat("p1", 1, 10, 5), unsure: true }, t7: seat("p1", 1, 70, 6) }),
    terminals: { t1: terminal(10, 1), t7: terminal(70, 1) },
  });
  assert.equal((await room.june.source.read()).address, "t7");
});

test("June in two terminals is followed to the seat that changed last", async () => {
  const room = herd({
    saved: people({ t1: seat("p1", 1, 10, 9), t7: seat("p1", 2, 70, 4) }),
    terminals: { t1: terminal(10, 1), t7: terminal(70, 2) },
  });
  assert.equal((await room.june.source.read()).address, "t1");
  room.state.saved = people({ t1: seat("p1", 1, 10, 4), t7: seat("p1", 2, 70, 9) });
  assert.equal((await room.june.source.read()).address, "t7");
  assert.deepEqual(await room.rows(), [
    ["t1", "June", false],
    ["t7", "June", true],
  ]);
});

test("With no people record the pin decides, as it did before", async () => {
  for (const saved of [
    undefined,
    { seats: { t1: { name: "Rowan", face } } },
    { people: { p2: { name: "Wren", face, sessions: [id(3)] } }, seats: {} },
  ]) {
    const room = herd({ saved, terminals: { t1: terminal(10, 1) }, allow: [] });
    const snapshot = await room.june.source.read();
    assert.equal(snapshot.name, "June");
    assert.equal(snapshot.address, "t1");
    assert.deepEqual(await room.rows(), [["t1", "June", true]]);
    assert.deepEqual(await room.june.alert(blocked("t1")), {
      text: "June needs you",
      url: "./?view=live",
    });
    await room.june.source.send("hi");
    assert.equal(room.sends().length, 1);
    room.state.terminals = { t1: terminal(11, 1) };
    await assert.rejects(room.june.source.read(), /session changed/);
  }
});

// An alert as the server receives it from Herdr's events.
function blocked(terminal) {
  const take = needsYou({}, () => 0, 0, undefined, (alert) => alert);
  return take(
    JSON.stringify({
      method: "event",
      params: {
        type: "status",
        terminal,
        data: { status: { state: "blocked", app: "codex" } },
      },
    }),
  );
}

test("After June moves her notifications follow, and a stranger at her old address is not June", async () => {
  const room = herd(atT1());
  moveToT7(room.state);
  assert.deepEqual(await room.june.alert(blocked("t7")), {
    text: "June needs you",
    url: "./?view=live",
  });
  assert.deepEqual(await room.june.alert(blocked("t1")), {
    text: "Wren needs you",
    url: "./?view=live&agent=t1",
  });
  // The roster has not looked at t1 yet, so its seat still says June.
  room.state.saved = people({ t1: seat("p1", 1, 10, 5), t7: seat("p1", 1, 70, 6) });
  assert.deepEqual(await room.june.alert(blocked("t1")), {
    text: "A Codex agent needs you",
    url: "./?view=live&agent=t1",
  });
});

test("A lookup that fails is not June being away", async () => {
  for (const fails of ["ls", "get", "lsof", "find"]) {
    const room = herd(atT1());
    room.state.fails = fails;
    const { june } = liveApis({
      host: "test.example",
      login: "owner",
      source: room.june.source,
      directory: room.directory,
    });
    let status = 200;
    await june(
      { url: "/api/june", method: "GET", headers: { host: "test.example", "tailscale-user-login": "owner" } },
      { setHeader() {}, writeHead(code) { status = code; return this; }, end() {} },
    );
    assert.equal(status, 503, fails);
    await assert.rejects(room.june.source.read(), undefined, fails);
    assert.equal(room.sends().length, 0);
  }
});

test("A record that turns unreadable at startup does not hand June to the pin", async () => {
  const room = herd({ saved: null, terminals: { t1: terminal(10, 1) } });
  await assert.rejects(room.june.source.read(), /Cannot reach June/);
});

test("A person with damaged sessions does not break June", async () => {
  const saved = people({ t1: seat("p1", 1, 10) });
  saved.people.p0 = { name: "Kit", face, sessions: "x" };
  saved.people.p3 = { name: "Sol", face, sessions: 7 };
  const room = herd({ saved, terminals: { t1: terminal(10, 1) } });
  assert.equal((await room.june.source.read()).name, "June");
});

test("A send while June moves never reaches another conversation", async () => {
  let armed = false;
  let seen = 0;
  const room = herd({
    ...atT1(),
    change: (state) => {
      // Found at t1, then gone before the last check.
      if (armed && ++seen === 3) moveToT7(state);
    },
  });
  const { draftKey } = await room.june.source.read();
  armed = true;
  await assert.rejects(room.june.source.send("hi", [], draftKey), (e) => e.status === 409);
  assert.equal(room.sends().length, 0);
});

test("A draft written before June clears is refused", async () => {
  const room = herd(atT1());
  const { draftKey } = await room.june.source.read();
  room.state.terminals = { t1: terminal(10, 2) };
  await assert.rejects(room.june.source.send("hi", [], draftKey), /session changed/);
  await assert.rejects(room.june.source.send("hi"), /session changed/);
  assert.equal(room.sends().length, 0);
});

test("Sending to June keeps to her own switch and the allowlist", async () => {
  for (const [options, allowed] of [
    [{}, true],
    [{ allow: ["codex"] }, true],
    [{ allow: ["claude-code"] }, false],
    [{ settings: { ...pin, sendEnabled: false } }, false],
    [{ settings: { ...pin, sendEnabled: "yes" } }, false],
  ]) {
    const room = herd({ ...atT1(), ...options });
    const snapshot = await room.june.source.read();
    assert.equal(snapshot.canSend, allowed);
    const sending = room.june.source.send("hi", [], snapshot.draftKey);
    if (allowed) await sending;
    else await assert.rejects(sending);
    assert.equal(room.sends().length, allowed ? 1 : 0);
  }
});

test("June's route carries her draft key to the check", async () => {
  const room = herd(atT1());
  const { june } = liveApis({
    host: "test.example",
    login: "owner",
    source: room.june.source,
    directory: room.directory,
  });
  const call = async (data) => {
    const { Readable } = await import("node:stream");
    const req = Readable.from([Buffer.from(JSON.stringify(data ?? {}))]);
    Object.assign(req, {
      url: "/api/june",
      method: data ? "POST" : "GET",
      headers: {
        host: "test.example",
        "tailscale-user-login": "owner",
        origin: "https://test.example",
        "content-type": "application/json",
        "x-chorale": "1",
      },
    });
    const res = {
      status: 200,
      setHeader() {},
      writeHead(status) {
        this.status = status;
        return this;
      },
      end(body) {
        this.body = body;
      },
    };
    await june(req, res);
    return res;
  };
  const snapshot = JSON.parse((await call()).body);
  const data = { key: snapshot.key, text: "Hi" };
  const stale = { ...data, id: "a".repeat(36), draftKey: "f".repeat(32) };
  assert.equal((await call(stale)).status, 409);
  const good = { ...data, id: "b".repeat(36), draftKey: snapshot.draftKey };
  assert.equal((await call(good)).status, 200);
  assert.equal(room.sends().length, 1);
});

test("A failed check on June's newest terminal never falls back to an older one", async () => {
  const room = herd({
    saved: people({ t1: seat("p1", 1, 10, 4), t7: seat("p1", 2, 70, 9) }),
    terminals: { t1: terminal(10, 1), t7: terminal(70, 2) },
  });
  room.state.failsAt = "t7";
  await assert.rejects(room.june.source.read(), /Cannot reach June/);
  await assert.rejects(room.june.source.send("Hello", [], "any"));
  assert.equal(room.sends().length, 0);
  room.state.failsAt = "t1";
  assert.equal((await room.june.source.read()).address, "t7");
});

test("An alert names June only where she was just seen", async () => {
  const room = herd(atT1());
  const ask = { terminal: "t1", app: "codex", rest: " needs you", unnamed: "A Codex agent" };
  assert.equal((await room.june.alert(ask)).text, "June needs you");
  for (const fails of ["ls", "get", "lsof"]) {
    room.state.fails = fails;
    assert.equal((await room.june.alert(ask)).text, "A Codex agent needs you", fails);
  }
});

test("June's own route passes on a picture's size, and that the page has gone", async () => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), check = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, check]);
  };
  const head = Buffer.from([0, 0, 9, 96, 0, 0, 4, 176, 8, 2, 0, 0, 0]);
  const drawing = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((2400 * 3 + 1) * 1200))), chunk("IEND", Buffer.alloc(0))]);
  const folder = await realpath(await mkdtemp(join(tmpdir(), "chorale-test-")));
  const file = join(folder, "chorale-images", id(9) + ".png"), sizes = [];
  await mkdir(join(folder, "chorale-images"));
  await writeFile(file, drawing);
  try {
    const room = herd({
      ...atT1(),
      said: { type: "user_message", message: "Look\n\nPlease view the attached local image:\n" + file },
      draw: async (args) => {
        sizes.push(args[args.indexOf("-Z") + 1]);
        await writeFile(args.at(-1), "drawn");
        return { code: 0, stdout: "" };
      },
    });
    const { june, agents } = liveApis({ host: "test.example", login: "owner", source: room.june.source, directory: room.directory });
    const ask = (route, url, closed = false) =>
      new Promise((done) => {
        const res = { closed, once() {}, writeHead: (status) => ((res.status = status), res), end: () => done(res.status) };
        route({ url, method: "GET", headers: { host: "test.example", "tailscale-user-login": "owner" } }, res);
      });
    for (const [route, base] of [[june, "/api/june"], [agents, "/api/agents/t1"]]) {
      const picture = base + "/images/" + imageId(file);
      assert.deepEqual([await ask(route, picture + "/small"), await ask(route, picture)], [200, 200], base);
      assert.deepEqual(sizes.splice(0), ["720", "1800"], base);
      assert.equal(await ask(route, picture + "/small", true), 503, base);
      assert.deepEqual(sizes, [], base + " draws nothing for a page that has gone");
    }
  } finally {
    await rm(folder, { recursive: true });
  }
});
