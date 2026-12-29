import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { access, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporary } from "../../../tidy/temporary.js";
import { openSeat } from "../../../../scripts/phone/lyra/terminal/bridge.js";

const good = {
  host: "test.example",
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": JSON.stringify({ "chorale.local/cap/access": [{ access: true }] }),
};
const goodPost = { ...good, "content-type": "application/json", "x-chorale": "1", origin: "https://test.example" };

/** The real server without the gate, and a way to ask it. No message is ever sent that could reach the model. */
async function serve(t, live) {
  const temp = temporary("lyra-server"), pin = join(temp, "pin.json");
  await writeFile(pin, JSON.stringify({ host: "test.example", login: "owner" }));
  const rehearsal = temporary("lyra-rehearsal-srv", "/tmp");
  const env = {
    HOME: temp,
    CHORALE_PORT: "0",
    CHORALE_LYRA: join(temp, "lyra"),
    CHORALE_LYRA_REHEARSAL: rehearsal,
    CHORALE_PROFILE: join(temp, "cami"),
    CHORALE_QUEUE: join(temp, "queue"),
    ...(live ? { CHORALE_PIN: pin } : {}),
  };
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../../scripts/phone-server.js", import.meta.url))], { env, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  t.after(() => child.kill());
  const [port] = await Promise.race([once(child, "message"), once(child, "exit").then(() => assert.fail("server exited"))]);
  const ask = (path, headers, method = "GET", body) =>
    new Promise((resolve, reject) =>
      request({ port, host: "127.0.0.1", path, headers, method }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text, cache: res.headers["cache-control"] }));
      }).on("error", reject).end(body));
  return { ask, folder: env.CHORALE_LYRA, rehearsal };
}

test("The running server asks for the grant before Lyra, even with its gate off", async (t) => {
  const { ask, folder } = await serve(t, true);
  const ungranted = { ...good, "tailscale-app-capabilities": "{}" };
  for (const path of ["/api/lyra", "/chorale/api/lyra"]) {
    for (const method of ["GET", "POST", "HEAD", "DELETE"]) {
      const { status, body } = await ask(path, ungranted, method);
      assert.deepEqual({ status, body }, { status: 403, body: "" });
    }
    const { status, body, cache } = await ask(path, good);
    assert.deepEqual({ status, body: JSON.parse(body), cache }, { status: 200, body: { messages: [], busy: false }, cache: "no-store" });
    assert.equal((await ask(path, good, "POST", "{}")).status, 403);
  }
  await assert.rejects(access(folder), { code: "ENOENT" });
});

test("The running server gates shared rehearsal separately from private Lyra", async (t) => {
  const { ask, folder, rehearsal } = await serve(t, true);
  const ungranted = { ...good, "tailscale-app-capabilities": "{}" };
  for (const path of ["/api/lyra/rehearsal", "/chorale/api/lyra/rehearsal"]) {
    for (const method of ["GET", "POST", "HEAD", "DELETE"]) {
      const { status, body } = await ask(path, ungranted, method);
      assert.deepEqual({ status, body }, { status: 403, body: "" });
    }
    assert.deepEqual(await ask(path, good), { status: 503, body: "", cache: "no-store" });
    assert.equal((await ask(path, good, "POST", "{}")).status, 403);
  }

  const seat = await openSeat(rehearsal, async (text) => "Lyra · heard " + text);
  try {
    const id = randomUUID();
    const res = await ask("/chorale/api/lyra/rehearsal", goodPost, "POST", JSON.stringify({ text: "fake line", id, after: null }));
    assert.equal(res.status, 200);
    assert.equal(res.cache, "no-store");
    const parsed = JSON.parse(res.body);
    assert.equal(parsed.busy, false);
    assert.equal(parsed.messages.length, 2);
    assert.equal(parsed.messages[1].text, "heard fake line");

    const retry = await ask("/api/lyra/rehearsal", goodPost, "POST", JSON.stringify({ text: "fake line", id, after: null }));
    assert.equal(retry.status, 200);
    assert.equal(JSON.parse(retry.body).messages.length, 2);

    const badCmd = await ask("/api/lyra/rehearsal", goodPost, "POST", JSON.stringify({ text: "/bye", id: randomUUID(), after: parsed.messages.at(-1).id }));
    assert.equal(badCmd.status, 400);

    const privateCheck = await ask("/api/lyra", good);
    assert.deepEqual(JSON.parse(privateCheck.body), { messages: [], busy: false });
  } finally {
    await seat.close();
  }
  await assert.rejects(access(folder), { code: "ENOENT" });
});

test("Without the live API there is no Lyra to ask", async (t) => {
  const { ask } = await serve(t, false);
  assert.equal((await ask("/chorale/api/lyra", good)).status, 404);
  assert.equal((await ask("/chorale/api/lyra/rehearsal", good)).status, 404);
});
