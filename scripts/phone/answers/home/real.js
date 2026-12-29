// Going home from start to finish, on a real Herdr core of its own with pretend
// singers: the signal, the release, the phone's button, and a close by hand. No
// live terminal, conversation or setting is touched.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { peopleKey } from "../../../../shared/choir/people.js";
import { temporary } from "../../../../tests/tidy/temporary.js";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const event = (type, content) => JSON.stringify({ type, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: type, content } }) + "\n";

/** Reports status as an agent does, and answers whatever is sent to it. */
function pretend(transcript) {
  const say = (state) => process.stdout.write(`\x1b]7501;state=${state}:app=claude-code\x1b\\`);
  let typed = "";
  process.stdin.setRawMode(true);
  process.stdin.on("data", (data) => {
    typed += data;
    const text = /\x1b\[200~([\s\S]*?)\x1b\[201~\r/.exec(typed)?.[1];
    if (text === undefined) return;
    typed = "";
    appendFileSync(transcript, event("user", text));
    say("working");
    setTimeout(() => (appendFileSync(transcript, event("assistant", "Sung.")), say("done")), 300);
  });
  process.stdout.write("\x1b[?2004h");
  say("idle");
}

const run = (file, args, options) =>
  new Promise((done) =>
    execFile(file, args, { timeout: 20000, ...options }, (error, stdout, stderr) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })));

async function check() {
  const core = await realpath(homedir() + "/.local/bin/herdr-core");
  // Core keeps its socket here, and a socket path has to be short.
  const home = await realpath(temporary("gh", "/tmp"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(HC_|CHORALE_|HERDR_|CLAUDE|CODEX|ANTIGRAVITY)/.test(name)));
  Object.assign(env, { HOME: home, HC_SESSION: "going-home-check", CHORALE_TEMPORARY: "/nowhere", CHORALE_ROOM: join(home, "room") });
  for (const kind of ["STATE", "CONFIG", "DATA", "CACHE"]) env[`XDG_${kind}_HOME`] = join(home, kind);
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await symlink(core, join(home, ".local/bin/herdr-core"));
  await mkdir(join(home, ".claude/sessions"), { recursive: true });
  await mkdir(join(home, ".config/herdr-app"), { recursive: true });
  const hc = (...args) => run(core, args, { env });
  const get = async (address) => JSON.parse((await hc("get", address, "--json")).stdout);
  const until = async (what, test) => {
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(60)) {
      const found = await test();
      if (found) return found;
    }
    assert.fail("Waited too long: " + what);
  };
  async function singer(name) {
    const session = randomUUID(), folder = join(home, ".claude/projects", home.replace(/[^a-zA-Z0-9]/g, "-")), transcript = join(folder, session + ".jsonl");
    await mkdir(folder, { recursive: true });
    writeFileSync(transcript, event("assistant", "Hello"));
    const made = await hc("run", "--bg", "--json", "--no-notify", "--no-parent", "--", process.execPath, here("real.js"), "pretend", transcript);
    assert.equal(made.code, 0, made.stderr);
    const { address } = JSON.parse(made.stdout);
    const { foreground: { pid } } = await until(name + " reports", async () => {
      const record = await get(address);
      return record.status?.state === "idle" && record.foreground?.pid && record;
    });
    const { stdout } = await run("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...env, TZ: "UTC" } });
    await writeFile(join(home, `.claude/sessions/${pid}.json`), JSON.stringify({ pid, sessionId: session, cwd: home, procStart: stdout.trim() }));
    const facts = async () => {
      const { state, turn, foreground } = await get(address);
      return { state, turn, pid: foreground?.pid ?? null };
    };
    const chorale = async (...args) => {
      const { code, stdout, stderr } = await run(process.execPath, [here("../../../../bin/chorale"), "home", ...args], { env: { ...env, CLAUDE_CODE_SESSION_ID: session } });
      assert.equal(code, 0, stderr);
      return stdout;
    };
    return { name, address, session, facts, chorale, words: () => readFileSync(transcript, "utf8") };
  }

  let server;
  try {
    // The first call starts the core, so the others don't race to.
    assert.equal((await hc("ls", "--json")).code, 0);
    const [june, wren, rook] = await Promise.all(["June", "Wren", "Rook"].map(singer));
    const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
    const people = {}, seats = {};
    for (const { name, address, session } of [june, wren, rook]) {
      people[name] = { name, face, app: "claude-code", sessions: [session] };
      seats[address] = { person: name, session };
    }
    await writeFile(join(home, ".config/herdr-app/shared.json"), JSON.stringify({ [peopleKey]: { people, seats } }));
    const handoff = join(home, "handoff.md"), pin = join(home, "pin.json");
    await writeFile(handoff, "The song sheets are tidy.");
    await writeFile(pin, JSON.stringify({ host: "test.example", login: "owner", address: "t999", session: randomUUID(), sendEnabled: false }));
    server = spawn(process.execPath, [here("../../../phone-server.js")], {
      env: { ...env, CHORALE_PIN: pin, CHORALE_PORT: "0", CHORALE_QUEUE: join(home, "queue"), CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami") },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    const [port] = await once(server, "message");
    const ask = (body) =>
      new Promise((done, fail) => {
        const headers = { host: "test.example", "tailscale-user-login": "owner", origin: "https://test.example", "content-type": "application/json", "x-chorale": "1",
          "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }) };
        request({ port, host: "127.0.0.1", path: "/api/home", method: body ? "POST" : "GET", headers }, (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => done({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
        }).on("error", fail).end(body && JSON.stringify(body));
      });
    const shown = async () => (await ask()).body.singers.find(({ name }) => name === "Wren");
    async function goHome() {
      await wren.chorale("ready", "--handoff", handoff, "--lead", "June");
      assert.equal((await shown()).state, "waiting");
      await june.chorale("release", "Wren");
      const { id, state } = await shown();
      assert.equal(state, "ready");
      const { status, body } = await ask({ id, act: "home" });
      assert.equal(status, 200, body?.why);
    }

    const before = await Promise.all([june, wren, rook].map((one) => one.facts())), words = wren.words();
    await goHome();
    const { state, where } = await shown();
    assert.equal(state, "home");
    assert.ok(where.includes(wren.address), "the phone says which terminal it is");
    assert.deepEqual(await Promise.all([june, wren, rook].map((one) => one.facts())), before, "every terminal is as it was");
    assert.equal(wren.words(), words, "nothing was typed");

    // Anything sent to someone who has gone home still arrives, and brings them back.
    assert.equal((await hc("send", wren.address, "One more verse", "--json")).code, 0);
    await until("the message is answered", () => /One more verse[\s\S]*Sung\./.test(wren.words()));
    await until("they rest again", async () => (await get(wren.address)).status.state === "done");
    assert.equal(await shown(), undefined, "the old release doesn't cover new work");

    await goHome();
    assert.match(await june.chorale(), new RegExp(`Wren: sent home by Cami\\. Their terminal was ${wren.address}\n`));
    // Closed by hand, as Cami would. The server has no way to do this.
    assert.equal((await hc("kill", wren.address)).code, 0);
    const gone = await until("the phone sees the terminal has closed", async () => {
      const one = await shown();
      return one?.state === "away" && one;
    });
    assert.deepEqual([gone.canCall, gone.command?.includes("claude --resume " + wren.session)], [false, true]);
    assert.deepEqual(await Promise.all([june, rook].map((one) => one.facts())), [before[0], before[2]], "nobody else's terminal changed");
    assert.match(wren.words(), /One more verse[\s\S]*Sung\./, "their conversation is still there to resume");
    const late = await hc("send", wren.address, "Too late", "--json");
    assert.notEqual(late.code, 0);
    assert.match(late.stdout + late.stderr, /has finished/, "a sender is told, so no message goes missing quietly");
  } finally {
    server?.kill();
    await run(core, ["server", "stop"], { env });
  }
}

if (process.argv[2] === "pretend") pretend(process.argv[3]);
else {
  await check();
  console.log("Going home leaves the terminal alone, messages still arrive, and one closed by hand can be resumed");
  process.exit();
}
