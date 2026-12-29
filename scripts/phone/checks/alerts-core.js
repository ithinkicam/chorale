// The real phone server's alerts, with pretend singers in a separate core and a
// separate home folder. Its fetch is replaced, so no alert can leave this Mac.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { decrypt, phone } from "../../../tests/choir/phone/alerts/stand-in.js";
import { temporary } from "../../../tests/tidy/temporary.js";

function pretend(orders) {
  const say = (state) => process.stdout.write(`\x1b]7501;state=${state}:app=claude-code\x1b\\`);
  // A message starts a turn, as it would for a real singer.
  process.stdin.setRawMode(true).on("data", () => say("working"));
  say("idle");
  setInterval(() => {
    if (!existsSync(orders)) return;
    const order = readFileSync(orders, "utf8");
    rmSync(orders);
    say(order);
  }, 50);
}

const run = (file, args, options) =>
  new Promise((done) =>
    execFile(file, args, { timeout: 20000, ...options }, (error, stdout, stderr) =>
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr })));

async function check() {
  const core = await realpath(homedir() + "/.local/bin/herdr-core");
  const home = await realpath(temporary("pa", "/tmp"));
  const { HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE, ...rest } = process.env;
  for (const name of Object.keys(rest)) if (name.startsWith("CHORALE_")) delete rest[name];
  const env = { ...rest, HOME: home, HC_SESSION: "phone-alerts-check" };
  for (const kind of ["STATE", "CONFIG", "DATA", "CACHE"]) env[`XDG_${kind}_HOME`] = join(home, kind);
  await mkdir(join(home, ".local/bin"), { recursive: true });
  // The server's core takes a while to send, as when someone is typing there.
  await writeFile(join(home, ".local/bin/herdr-core"), `#!/bin/sh\n[ "$1" = send ] && sleep 6\nexec "${core}" "$@"\n`, { mode: 0o755 });
  await mkdir(join(home, ".claude/sessions"), { recursive: true });
  const get = async (address) => JSON.parse((await run(core, ["get", address, "--json"], { env })).stdout);
  const until = async (what, test, most = 20000) => {
    for (const end = Date.now() + most; Date.now() < end; await sleep(80)) {
      const found = await test();
      if (found) return found;
    }
    assert.fail("Waited too long: " + what);
  };

  const outbox = join(home, "outbox"), standIn = join(home, "stand-in.mjs");
  await writeFile(outbox, "");
  await writeFile(standIn, `import { appendFileSync } from "node:fs";
globalThis.fetch = async (url, { body }) => {
  appendFileSync(${JSON.stringify(outbox)}, JSON.stringify({ url, body: Buffer.from(body).toString("base64") }) + "\\n");
  return { status: 201 };
};
`);

  async function singer(name) {
    const orders = join(home, name + ".do");
    const made = await run(core, ["run", "--bg", "--json", "--name", name, "--", process.execPath, fileURLToPath(import.meta.url), "pretend", orders], { env });
    assert.equal(made.code, 0, made.stderr);
    const { address } = JSON.parse(made.stdout);
    const { foreground } = await until(name + " reports", async () => {
      const record = await get(address);
      return record.status?.state === "idle" && record.foreground?.pid && record;
    });
    const sessionId = randomUUID(), folder = join(home, ".claude/projects/-" + name), transcript = join(folder, sessionId + ".jsonl");
    const started = await run("/bin/ps", ["-o", "lstart=", "-p", String(foreground.pid)], { env: { ...env, TZ: "UTC" } });
    await mkdir(folder, { recursive: true });
    const hear = (text) =>
      writeFile(transcript, JSON.stringify({ type: "user", uuid: randomUUID(), timestamp: new Date().toISOString(), message: { content: text } }) + "\n");
    await hear("Hello");
    await writeFile(join(home, `.claude/sessions/${foreground.pid}.json`), JSON.stringify({ pid: foreground.pid, sessionId, cwd: "/" + name, procStart: started.stdout.trim() }));
    const order = async (state) => {
      // Moved into place whole, so a singer never reads it half written.
      writeFileSync(orders + ".new", state);
      renameSync(orders + ".new", orders);
      await until(name + " is " + state, async () => (await get(address)).status?.state === state);
    };
    return { address, hear, order };
  }

  const pin = join(home, "pin.json"), folder = join(home, "push");
  await writeFile(pin, JSON.stringify({ host: "test.example", login: "owner", address: "t999", session: randomUUID(), sendEnabled: false, agents: { sendEnabled: true } }));
  // A phone from before there were choices.
  const old = phone("https://web.push.apple.com/made-up-old"), desk = phone("https://web.push.apple.com/made-up-desk"), late = phone("https://web.push.apple.com/made-up-late");
  await mkdir(folder, { mode: 0o700 });
  await writeFile(join(folder, "subscriptions.json"), JSON.stringify([old.sub]));
  let server, port;
  async function serve() {
    server = spawn(process.execPath, ["--import", standIn, fileURLToPath(new URL("../../phone-server.js", import.meta.url))], {
      env: { ...env, CHORALE_PIN: pin, CHORALE_PORT: "0", CHORALE_QUEUE: join(home, "queue"), CHORALE_LYRA: join(home, "lyra"), CHORALE_PROFILE: join(home, "cami"), CHORALE_PUSH: folder, CHORALE_PUSH_CONTACT: "mailto:test@example.invalid" },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    [port] = await once(server, "message");
    await sleep(1500);
  }
  async function stop() {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const ended = once(server, "exit");
    server.kill("SIGKILL");
    await ended;
  }
  const post = (data, path = "push", method = "POST", more = {}) =>
    new Promise((resolve, reject) => {
      const req = request({ port, host: "127.0.0.1", path: "/chorale/api/" + path, method, headers: {
        host: "test.example", "tailscale-user-login": "owner", origin: "https://test.example", "content-type": "application/json", "x-chorale": "1", ...more } }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: body ? JSON.parse(body) : null }));
      });
      req.on("error", reject);
      req.end(method === "POST" ? JSON.stringify(data) : undefined);
    });
  const got = (who) =>
    readFileSync(outbox, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter(({ url }) => url === who.sub.endpoint)
      .map(({ body }) => JSON.parse(decrypt(who, Buffer.from(body, "base64")))).map(({ body, url }) => [body, url]);

  try {
    const [wren, rook, lark, finch] = await Promise.all(["wren", "rook", "lark", "finch"].map(singer));
    await serve();
    const chat = (one) => "./?view=live&agent=" + one.address;
    const everything = { ...old.sub, choices: { needs: true, finishes: true, quiet: null } };
    assert.equal((await post(everything)).status, 200);

    // Finch rests with a message still waiting. Only the turn it starts says it's over.
    await finch.order("working");
    await finch.hear("Which made-up hymn is first?");
    const door = "agents/" + finch.address;
    const { key, draftKey } = (await post(null, door, "GET")).body;
    assert.deepEqual((await post({ key, draftKey, id: randomUUID(), text: "And the second?", images: [], queue: true }, door)).body, { ok: true, queued: true });
    await finch.order("done");
    const rested = Date.now();
    await until("the message to go", async () => (await get(finch.address)).status?.state === "working");
    assert.ok(Date.now() - rested > 10500, "the send took too little time to show anything");
    await sleep(3000);
    assert.deepEqual(got(old), []);
    await finch.order("done");
    await until("Finch's alert", () => got(old).length === 1);
    const first = ["finch has finished", chat(finch)];
    assert.deepEqual(got(old), [first]);

    const clock = (at) => new Date(at).toTimeString().slice(0, 5);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // Quiet hours that began an hour ago and end on a minute with time to spare.
    const end = Math.ceil((Date.now() + 25000) / 60000) * 60000;
    const quiet = { from: clock(end - 3600000), to: clock(end), zone };
    assert.equal((await post({ ...late.sub, choices: { needs: true, finishes: true, quiet } })).status, 200);

    // Another phone has Rook on its screen, so only that one isn't told Rook has finished.
    assert.equal((await post({ ...desk.sub, choices: { needs: true, finishes: true, quiet: null } })).status, 200);
    const look = () => post(null, "agents/" + rook.address, "GET", { "x-chorale-showing": createHash("sha256").update(desk.sub.endpoint).digest("hex") });
    await look();
    const looking = setInterval(look, 2000);

    // Cami asks Rook for something, and another singer asks Lark.
    await rook.order("working");
    await rook.hear("How is the made-up soup?");
    await lark.order("working");
    await lark.hear('<hc from="t7 review">Look at the pantry list, please.</hc>');
    await wren.order("blocked");
    await rook.order("done");
    await lark.order("done");
    await until("the finished alert", () => got(old).length === 3);
    assert.deepEqual(got(old), [first, ["wren needs you", chat(wren)], ["rook has finished", chat(rook)]]);
    clearInterval(looking);
    assert.deepEqual(got(desk), [["wren needs you", chat(wren)]]);
    assert.equal((await post({ endpoint: desk.sub.endpoint, off: true })).status, 200);

    // The server restarts in the quiet, and the request is still told once at the end.
    await stop();
    await serve();
    if (Date.now() < end) assert.deepEqual(got(late), []);
    await until("the alert after quiet hours", () => got(late).length > 0, end - Date.now() + 15000);
    assert.ok(Date.now() >= end);
    assert.deepEqual((await post({ endpoint: old.sub.endpoint, off: true })).body, { ok: true });
    await lark.order("blocked");
    await until("the later request", () => got(late).length === 2);
    await sleep(6000);
    assert.deepEqual(got(late), [["wren needs you", chat(wren)], ["lark needs you", chat(lark)]]);
    assert.equal(got(old).length, 3);
  } finally {
    await stop();
    await run(core, ["server", "stop"], { env });
  }
}

if (process.argv[2] === "pretend") pretend(process.argv[3]);
else {
  await check();
  console.log("Alerts follow each phone's choices, wait out quiet hours across a restart, and stop when turned off");
  process.exit();
}
