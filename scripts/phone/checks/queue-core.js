// The real phone server with pretend singers in a separate core and a separate
// home folder. No live terminal, conversation or private setting is touched.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { temporary } from "../../../tests/tidy/temporary.js";

// Reports status as an agent does and logs what is typed.
function pretend(log) {
  const say = (state) => process.stdout.write(`\x1b]7501;state=${state}:app=claude-code\x1b\\`);
  let typed = "", ends = 0, back = 0;
  process.stdin.setRawMode(true);
  process.stdin.on("data", (data) => {
    typed += data;
    const text = /\x1b\[200~([\s\S]*?)\x1b\[201~\r/.exec(typed)?.[1];
    if (text === undefined) return;
    typed = "";
    appendFileSync(log, JSON.stringify({ text, busy: ends > 0 || back > 0 }) + "\n");
    ends = Date.now() + 1200;
    say("working");
  });
  process.stdout.write("\x1b[?2004h");
  say("idle");
  setInterval(() => {
    if (back && Date.now() > back) (back = 0), (ends = Date.now() + 5000), say("working");
    if (ends && Date.now() > ends) (ends = 0), say("done");
    if (!existsSync(log + ".do")) return;
    const order = readFileSync(log + ".do", "utf8");
    rmSync(log + ".do");
    if (order === "quit") process.exit();
    // A stop hook that takes this long, then sends the singer back to work.
    const hook = /^hook (\d+)$/.exec(order)?.[1];
    if (hook) {
      back = Date.now() + Number(hook);
      ends = 0;
      return say("done");
    }
    ends = order === "working" ? Infinity : 0;
    say(order);
  }, 50);
}

const run = (file, args, options) =>
  new Promise((done) =>
    execFile(file, args, { timeout: 20000, ...options }, (error, stdout, stderr) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })));

async function check() {
  const core = await realpath(homedir() + "/.local/bin/herdr-core");
  // Core keeps its socket here, and a socket path has to be short.
  const home = await realpath(temporary("pq", "/tmp"));
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE, ...rest } = process.env;
  for (const name of Object.keys(rest)) if (name.startsWith("CHORALE_")) delete rest[name];
  const env = { ...rest, HOME: home, HC_SESSION: "phone-queue-check" };
  for (const kind of ["STATE", "CONFIG", "DATA", "CACHE"]) env[`XDG_${kind}_HOME`] = join(home, kind);
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await symlink(core, join(home, ".local/bin/herdr-core"));
  await mkdir(join(home, ".claude/sessions"), { recursive: true });
  const helper = join(home, ".config/herdr-app/mods/chorale-composer");
  await mkdir(helper, { recursive: true });
  // Stands in for the picture helper: a path of the right shape, and no picture.
  await writeFile(join(helper, "snapshot"), "#!/bin/sh\necho /tmp/chorale-images/00000000-0000-4000-8000-000000000001.png\n");
  await chmod(join(helper, "snapshot"), 0o700);
  const hc = (...args) => run(core, args, { env });
  const get = async (address) => JSON.parse((await hc("get", address, "--json")).stdout);
  const until = async (what, test, most = 15000) => {
    for (const end = Date.now() + most; Date.now() < end; await sleep(60)) {
      const found = await test();
      if (found) return found;
    }
    assert.fail("Waited too long: " + what);
  };

  async function singer(name) {
    const log = join(home, name + ".log");
    writeFileSync(log, "");
    const made = await hc("run", "--bg", "--json", "--", process.execPath, fileURLToPath(import.meta.url), "pretend", log);
    assert.equal(made.code, 0, made.stderr);
    const { address } = JSON.parse(made.stdout);
    const one = {
      name, address,
      got: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)),
      order: (word) => writeFileSync(log + ".do", word),
      async talk() {
        const sessionId = randomUUID(), { pid } = (await get(address)).foreground;
        const folder = join(home, ".claude/projects/-" + name);
        const started = await run("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...env, TZ: "UTC" } });
        await mkdir(folder, { recursive: true });
        one.transcript = join(folder, sessionId + ".jsonl");
        await writeFile(one.transcript, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Hello" }] } }) + "\n");
        await writeFile(join(home, `.claude/sessions/${pid}.json`), JSON.stringify({ pid, sessionId, cwd: "/" + name, procStart: started.stdout.trim() }));
      },
    };
    await until(name + " reports", async () => {
      const { status, foreground } = await get(address);
      return status?.state === "idle" && foreground?.pid;
    });
    await one.talk();
    return one;
  }

  const pin = join(home, "pin.json"), folder = join(home, "queue");
  await writeFile(pin, JSON.stringify({ host: "test.example", login: "owner", address: "t999", session: randomUUID(), sendEnabled: false, agents: { sendEnabled: true } }));
  let server, port;
  async function serve() {
    server = spawn(process.execPath, [fileURLToPath(new URL("../../phone-server.js", import.meta.url))], {
      env: { ...env, CHORALE_PIN: pin, CHORALE_PORT: "0", CHORALE_QUEUE: folder, CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami") },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    [port] = await once(server, "message");
  }
  async function stop() {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const ended = once(server, "exit");
    server.kill("SIGKILL");
    await ended;
  }
  const ask = (path, data) =>
    new Promise((resolve, reject) => {
      const req = request({ port, host: "127.0.0.1", path, method: data ? "POST" : "GET", headers: {
        host: "test.example", "tailscale-user-login": "owner", origin: "https://test.example", "content-type": "application/json", "x-chorale": "1" } }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }));
      });
      req.on("error", reject);
      req.end(data ? JSON.stringify(data) : undefined);
    });
  const open = async (one) => (await ask("/api/agents/" + one.address)).body;
  const whenQueueing = (one) => until(one.name + " can be queued for", async () => {
    const page = await open(one);
    return page?.canQueue && page;
  });
  async function add(one, text, extra = {}) {
    const { key, draftKey } = await whenQueueing(one);
    const body = { key, draftKey, id: randomUUID(), text, queue: true, ...extra };
    const { status } = await ask("/api/agents/" + one.address, body);
    assert.equal(status, 200);
    return body;
  }
  const texts = (one) => one.got().map((m) => m.text);

  try {
    await serve();
    const [wren, rook, lark, dove, finch] = await Promise.all(["wren", "rook", "lark", "dove", "finch"].map(singer));
    for (const one of [wren, rook, lark, dove, finch]) one.order("working");
    const first = await add(wren, "one\nmore");
    await add(wren, "two", { images: ["data:image/jpeg;base64,/9j/2Q=="] });
    await add(wren, "three");
    await add(rook, "for the old conversation");
    await add(lark, "too late");
    await add(dove, "after the stop");
    await add(finch, "after the hook");

    // The server is killed outright. Nothing waiting is lost or repeated.
    await stop();
    await serve();
    const { key } = await open(wren);
    assert.equal((await ask("/api/agents/" + wren.address, { ...first, key })).status, 200);
    assert.deepEqual((await open(wren)).queue.waiting.map((i) => i.text), ["one\nmore", "two", "three"]);

    // A second server gets no share of the messages.
    const other = spawn(process.execPath, [fileURLToPath(new URL("../../phone-server.js", import.meta.url))], {
      env: { ...env, CHORALE_PIN: pin, CHORALE_PORT: "0", CHORALE_QUEUE: folder, CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami") },
      stdio: ["ignore", "ignore", "inherit", "ipc"] });
    await once(other, "message");

    await rook.talk();
    const words = JSON.stringify({ type: "assistant", isApiErrorMessage: true, error: "rate_limit", timestamp: new Date().toISOString(),
      message: { content: [{ type: "text", text: "You've hit your session limit · resets 11:59pm (America/New_York)" }] } }) + "\n";
    appendFileSync(dove.transcript, words);
    for (const one of [wren, rook, dove]) one.order("done");
    lark.order("quit");
    // Done, then sent back to work by a stop hook. The message waits for the real end.
    finch.order("hook 6000");

    await until("the closed terminal's message is listed", async () => {
      const { queue } = (await ask("/api/agents")).body;
      return queue.unsent.some((u) => u.items.some((i) => i.text === "too late" && i.why === "Terminal closed"));
    });
    await until("a new conversation sets its message aside", async () =>
      (await open(rook)).queue.aside.some((i) => i.text === "for the old conversation"));
    await until("a usage stop holds", async () => /out of usage/.test((await open(dove)).queue.note));

    await until("every message arrives", () => texts(wren).length === 3, 60000);
    other.kill();
    await sleep(9000);
    assert.deepEqual(wren.got(), [
      { text: "one\nmore", busy: false },
      { text: "two\n\nPlease view the attached local image:\n/tmp/chorale-images/00000000-0000-4000-8000-000000000001.png", busy: false },
      { text: "three", busy: false },
    ]);
    assert.deepEqual([rook, lark, dove].flatMap(texts), []);
    assert.deepEqual(finch.got(), [{ text: "after the hook", busy: false }]);
    const { queue } = await open(wren);
    assert.deepEqual([queue.waiting, queue.aside], [[], []]);
    // Sent words and photos don't stay in the file.
    const kept = await readFile(join(folder, "queue.json"), "utf8");
    assert.ok(!kept.includes("three"));
    assert.deepEqual((await readdir(folder)).sort(), ["lock", "queue.json"]);
  } finally {
    if (server) await stop();
    await run(core, ["server", "stop"], { env });
  }
}

if (process.argv[2] === "pretend") pretend(process.argv[3]);
else {
  await check();
  console.log("Phone messages wait for the turn, survive the server being killed, and go once in order");
  process.exit();
}
