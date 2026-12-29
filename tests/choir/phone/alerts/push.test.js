import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createECDH,
  createPublicKey,
  verify,
} from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import {
  encrypt,
  pushStore,
  validSubscription,
  vapidHeader,
} from "../../../../scripts/phone/alerts/push.js";
import { decrypt, phone } from "./stand-in.js";
import { needsYou, watchHerdr } from "../../../../scripts/phone/alerts/watch.js";
import { writeFileSync } from "node:fs";
import { temporary } from "../../../tidy/temporary.js";

test("Encryption matches the RFC 8291 worked example", () => {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(
    Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"),
  );
  const sub = {
    endpoint: "https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV",
    keys: {
      p256dh:
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    },
  };
  const body = encrypt(sub, "When I grow up, I want to be a watermelon", {
    salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
    ecdh,
  });
  assert.equal(
    body.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("A pushed alert decrypts on the phone and only there", () => {
  const device = phone();
  const body = encrypt(device.sub, '{"body":"June needs you"}');
  assert.equal(decrypt(device, body), '{"body":"June needs you"}');
  assert.throws(() => decrypt(phone(), body));
});

test("Subscriptions are limited to known push services", () => {
  assert.equal(validSubscription(phone().sub), true);
  assert.equal(
    validSubscription(phone("https://fcm.googleapis.com/x").sub),
    true,
  );
  assert.equal(validSubscription(phone("https://evil.example/x").sub), false);
  assert.equal(
    validSubscription(phone("http://web.push.apple.com/x").sub),
    false,
  );
  assert.equal(
    validSubscription({ endpoint: "https://web.push.apple.com/x" }),
    false,
  );
});

test("The store keeps private keys, signs for the push service and drops expired phones", async () => {
  const dir = join(temporary("chorale-push"), "push");
  const store = await pushStore(dir);
  assert.equal(statSync(join(dir, "vapid.json")).mode & 0o777, 0o600);
  assert.equal((await pushStore(dir)).publicKey, store.publicKey);
  const a = phone("https://web.push.apple.com/a"),
    b = phone("https://web.push.apple.com/b");
  await store.add(a.sub);
  await store.add(b.sub);
  await store.add(a.sub);
  assert.equal(store.count, 2);
  await assert.rejects(store.add(phone("https://evil.example/x").sub));
  const calls = [];
  await store.send(
    { body: "June needs you" },
    {
      contact: "mailto:test@example.invalid",
      topic: "t1k",
      fetch: async (url, init) => {
        calls.push({ url, init });
        return { status: url.endsWith("/b") ? 410 : 201 };
      },
    },
  );
  assert.equal(calls.length, 2);
  const call = calls.find((c) => c.url.endsWith("/a"));
  assert.equal(decrypt(a, call.init.body), '{"body":"June needs you"}');
  assert.equal(call.init.headers.Topic, "t1k");
  const [, token, key] = call.init.headers.Authorization.match(
    /^vapid t=(.+), k=(.+)$/,
  );
  assert.equal(key, store.publicKey);
  const [head, claims, signature] = token.split(".");
  assert.equal(
    JSON.parse(Buffer.from(claims, "base64url")).aud,
    "https://web.push.apple.com",
  );
  const raw = Buffer.from(key, "base64url");
  const publicKey = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33).toString("base64url"),
    },
    format: "jwk",
  });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(head + "." + claims),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  );
  assert.equal(store.count, 1);
  assert.equal((await pushStore(dir)).count, 1);
});

async function tries(answers, sends = ["one"]) {
  const store = await pushStore(temporary("chorale-push"));
  const mine = phone();
  await store.add(mine.sub);
  const sent = [], waits = [];
  let resume = [];
  const options = {
    contact: "mailto:test@example.invalid",
    topic: "t1",
    fetch: async (_, init) => {
      sent.push(decrypt(mine, init.body));
      assert.ok(Number(init.headers.TTL) >= 6 * 3600);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return { status: answer };
    },
    wait: (ms) => {
      waits.push(ms);
      return sends.length > 1 ? new Promise((go) => resume.push(go)) : Promise.resolve();
    },
  };
  const first = store.send(sends[0], options);
  if (sends.length > 1) {
    for (let i = 0; i < 200 && !resume.length; i++) await new Promise(setImmediate);
    await store.send(sends[1], options);
    resume.forEach((go) => go());
  }
  await first;
  return { sent, waits, count: store.count };
}

test("An alert is tried again after a timeout or a busy service, and only a few times", async () => {
  const timeout = () => Error("The operation was aborted due to timeout");
  assert.equal((await tries([timeout(), 503, 201])).sent.length, 3);
  const { sent, waits } = await tries(Array.from({ length: 9 }, timeout));
  assert.equal(sent.length, 4);
  assert.deepEqual(waits, waits.toSorted((a, b) => a - b));
  assert.equal((await tries([403])).sent.length, 1);
  const gone = await tries([timeout(), 410]);
  assert.deepEqual([gone.sent.length, gone.count], [2, 0]);
});

test("An expired phone is forgotten at once, and can sign up again while others are retried", async () => {
  const store = await pushStore(temporary("chorale-push"));
  const old = phone("https://web.push.apple.com/old").sub;
  await store.add(old);
  await store.add(phone("https://web.push.apple.com/busy").sub);
  let tried = 0;
  await store.send({}, {
    contact: "mailto:test@example.invalid",
    fetch: async (url) => ({ status: url.endsWith("/old") ? 410 : tried++ ? 201 : 503 }),
    wait: async () => {
      await new Promise(setImmediate);
      assert.equal(store.has(old.endpoint), false);
      await store.add(old);
    },
  });
  assert.equal(store.has(old.endpoint), true);
});

test("An alert waiting to be tried again gives way to a newer one from the same agent", async () => {
  const { sent } = await tries([503, 201, 201], ["old", "new"]);
  assert.deepEqual(sent, ['"old"', '"new"']);
});

test("A push is never redirected", async () => {
  const store = await pushStore(temporary("chorale-push"));
  await store.add(phone().sub);
  let redirect;
  await store.send(
    {},
    {
      contact: "mailto:test@example.invalid",
      fetch: async (_, init) => {
        redirect = init.redirect;
        return { status: 201 };
      },
    },
  );
  assert.equal(redirect, "error");
});

test("A damaged subscription list starts empty instead of stopping the server", async () => {
  const dir = temporary("chorale-push");
  await pushStore(dir);
  writeFileSync(join(dir, "subscriptions.json"), "{oops");
  const store = await pushStore(dir);
  assert.equal(store.count, 0);
  await store.add(phone().sub);
  assert.equal((await pushStore(dir)).count, 1);
  assert.equal(
    validSubscription(phone("https://web.push.apple.com:8443/x").sub),
    false,
  );
});

test("A missing Herdr command is retried, not fatal", async () => {
  let stop;
  const delay = await new Promise((retried) => {
    stop = watchHerdr(
      "/nonexistent/herdr-core",
      {},
      () => {},
      (_, ms) => retried(ms),
    );
  });
  stop();
  assert.equal(delay, 5000);
});

test("Only a change into blocked raises an alert, named privately and spaced out", () => {
  let clock = 0;
  const take = needsYou({ t1k: "June" }, () => clock);
  const status = (terminal, state, app = "codex") =>
    JSON.stringify({
      jsonrpc: "2.0",
      method: "event",
      params: {
        type: "status",
        terminal,
        data: { status: state && { app, state } },
      },
    });
  assert.equal(
    take(
      JSON.stringify({
        seq: 1,
        terminals: [
          { address: "t9", status: { app: "codex", state: "blocked" } },
          { address: "t5", name: "mcp-skills", status: null },
        ],
      }),
    ),
    null,
  );
  assert.equal(take(status("t9", "blocked")), null);
  assert.equal(take(status("t1k", "working")), null);
  assert.deepEqual(take(status("t1k", "blocked")), {
    terminal: "t1k",
    text: "June needs you",
  });
  assert.equal(take(status("t1k", "blocked")), null);
  assert.equal(take(status("t1k", "idle")), null);
  clock = 60000;
  assert.equal(take(status("t1k", "blocked")), null);
  assert.equal(take(status("t1k", "working")), null);
  clock = 121000;
  assert.equal(take(status("t1k", "blocked")).text, "June needs you");
  assert.equal(
    take(status("t5", "blocked", "claude-code")).text,
    "mcp-skills needs you",
  );
  assert.equal(
    take(status("t7", "blocked", "claude-code")).text,
    "A Claude Code agent needs you",
  );
  assert.equal(take(status("t8", "blocked", null)), null);
  assert.equal(take("not json"), null);
  const asks = (terminal, msg, kind) =>
    JSON.stringify({
      jsonrpc: "2.0",
      method: "event",
      params: {
        type: "status",
        terminal,
        data: { status: { app: "claude-code", state: "blocked", msg, kind } },
      },
    });
  assert.equal(
    take(asks("t20", "Run\u202e npm test?\n\tin chorale")).text,
    "A Claude Code agent needs you: Run npm test? in chorale",
  );
  const long = take(asks("t21", "x".repeat(200))).text;
  assert.equal(long, "A Claude Code agent needs you: " + "x".repeat(79) + "…");
  assert.equal(
    take(asks("t22", "Run npm test?", "permission")).text,
    "A Claude Code agent needs your approval: Run npm test?",
  );
  assert.equal(
    take(asks("t23", undefined, "question")).text,
    "A Claude Code agent has a question",
  );
  assert.equal(
    take(asks("t24", "", "auth")).text,
    "A Claude Code agent needs you to sign in",
  );
});

test("A usage stop sends no notification", () => {
  const take = needsYou({ t1k: "June" });
  for (const state of ["working", "error", "done", "idle"])
    assert.equal(
      take(
        JSON.stringify({
          method: "event",
          params: {
            type: "status",
            terminal: "t1k",
            data: { status: { app: "codex", state } },
          },
        }),
      ),
      null,
    );
});

test("A retry never reaches a phone that has since turned alerts off, or gone quiet", async () => {
  for (const change of ["off", "quiet"]) {
    const store = await pushStore(temporary("chorale-push")), { sub } = phone();
    await store.add(sub);
    let posts = 0, wanted = true;
    await store.send({ body: "Wren needs you" }, {
      contact: "mailto:test@example.invalid", topic: "t1", to: () => wanted,
      fetch: async () => (posts++, { status: 503 }),
      wait: async () => (change === "off" ? store.forget(sub.endpoint) : (wanted = false)),
    });
    assert.equal(posts, 1, change);
  }
});
