import {
  createECDH,
  createCipheriv,
  generateKeyPairSync,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { asBefore, validChoices } from "./choices.js";

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const unb64 = (text) => Buffer.from(text, "base64url");
const pushHosts =
  /(^|\.)push\.apple\.com$|^fcm\.googleapis\.com$|^updates\.push\.services\.mozilla\.com$/;

const pauses = [5000, 30000, 120000];

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      pushHosts.test(url.hostname) &&
      unb64(sub.keys.p256dh).length === 65 &&
      unb64(sub.keys.auth).length === 16
    );
  } catch {
    return false;
  }
}

export function encrypt(sub, payload, { salt = randomBytes(16), ecdh } = {}) {
  const client = unb64(sub.keys.p256dh),
    auth = unb64(sub.keys.auth);
  if (!ecdh) {
    ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
  }
  const server = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(client);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), client, server]);
  const ikm = Buffer.from(hkdfSync("sha256", secret, auth, info, 32));
  const derive = (label, length) =>
    Buffer.from(
      hkdfSync("sha256", ikm, salt, `Content-Encoding: ${label}\0`, length),
    );
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive("aes128gcm", 16),
    derive("nonce", 12),
  );
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = server.length;
  return Buffer.concat([header, server, body]);
}

export function vapidHeader(endpoint, keys, contact, now = Date.now()) {
  const part = (value) => b64(JSON.stringify(value));
  const unsigned =
    part({ typ: "JWT", alg: "ES256" }) +
    "." +
    part({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now / 1000) + 12 * 3600,
      sub: contact,
    });
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: createPrivateKey({ key: keys.privateKey, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${b64(signature)}, k=${keys.publicKey}`;
}

export async function pushStore(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = (name) => join(dir, name);
  const save = async (name, value) => {
    await writeFile(file(name + ".next"), JSON.stringify(value), {
      mode: 0o600,
    });
    await rename(file(name + ".next"), file(name));
  };
  let writing = Promise.resolve();
  const write = (name, value) =>
    (writing = writing.catch(() => {}).then(() => save(name, value)));
  const load = async (name, fallback) => {
    let text;
    try {
      text = await readFile(file(name), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      if (!fallback) throw Error(name + " is not valid JSON");
      console.error(name + " is not valid JSON. Starting with none.");
      return fallback;
    }
  };
  let keys = await load("vapid.json");
  if (!keys) {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    const jwk = publicKey.export({ format: "jwk" });
    keys = {
      publicKey: b64(
        Buffer.concat([Buffer.from([4]), unb64(jwk.x), unb64(jwk.y)]),
      ),
      privateKey: privateKey.export({ format: "jwk" }),
    };
    await save("vapid.json", keys);
  }
  let subs = (await load("subscriptions.json", [])) || [];
  if (!Array.isArray(subs)) subs = [];
  // Apart from the subscriptions, which an older server rewrites its own way.
  const chosen = new Map();
  for (const [endpoint, kept] of Object.entries((await load("choices.json", {})) || {})) {
    const choices = validChoices(kept);
    if (!choices) continue;
    const held = Object.fromEntries(Object.entries(kept.held ?? {}).filter(([, at]) => Number.isFinite(at)));
    chosen.set(endpoint, { choices, since: Number.isFinite(kept.since) ? kept.since : 0, held });
  }
  const saveChoices = () =>
    write("choices.json", Object.fromEntries([...chosen].map(([endpoint, { choices, since, held }]) => [endpoint, { ...choices, since, held }])));
  const newest = new Map();
  const forget = async (endpoint) => {
    subs = subs.filter((s) => s.endpoint !== endpoint);
    await write("subscriptions.json", subs);
    if (chosen.delete(endpoint)) await saveChoices();
  };
  return {
    publicKey: keys.publicKey,
    get count() {
      return subs.length;
    },
    async add(sub) {
      if (!validSubscription(sub)) throw Error("Bad subscription");
      const clean = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      };
      subs = [clean, ...subs.filter((s) => s.endpoint !== sub.endpoint)].slice(
        0,
        5,
      );
      await write("subscriptions.json", subs);
    },
    has(endpoint) {
      return subs.some((s) => s.endpoint === endpoint);
    },
    forget,
    /** What a phone chose, or null if it never has. */
    chosen: (endpoint) => chosen.get(endpoint)?.choices ?? null,
    phones: () =>
      subs.map(({ endpoint }) => {
        const { choices = { ...asBefore }, since = 0, held = {} } = chosen.get(endpoint) ?? {};
        return { endpoint, choices, since, held: { ...held } };
      }),
    async choose(endpoint, wanted, now = Date.now()) {
      const choices = validChoices(wanted);
      if (!choices || !this.has(endpoint)) throw Error("Bad choices");
      const before = chosen.get(endpoint);
      const mine = { choices, since: now, held: (choices.needs && before?.held) || {} };
      chosen.set(endpoint, mine);
      try {
        await saveChoices();
      } catch (error) {
        if (chosen.get(endpoint) === mine) before ? chosen.set(endpoint, before) : chosen.delete(endpoint);
        throw error;
      }
    },
    /** Keeps a request that quiet hours held back from a phone, by when it was made. */
    async hold(endpoint, terminal, at) {
      let kept = chosen.get(endpoint);
      if (!kept) {
        if (!this.has(endpoint)) return;
        kept = { choices: { ...asBefore }, since: 0, held: {} };
        chosen.set(endpoint, kept);
      }
      if (kept.held[terminal] >= at) return;
      kept.held[terminal] = at;
      await saveChoices();
    },
    async release(endpoint, entries) {
      const kept = chosen.get(endpoint);
      if (!kept) return;
      if (!entries) kept.held = {};
      else
        for (const [terminal, at] of Object.entries(entries))
          if (kept.held[terminal] <= at) delete kept.held[terminal];
      await saveChoices();
    },
    async send(payload, { contact, topic, to = () => true, unwanted = () => {}, stillNeeded = () => true, fetch = globalThis.fetch, wait = sleep } = {}) {
      const turn = Symbol(),
        body = JSON.stringify(payload),
        phones = subs.filter((sub) => to(sub.endpoint)),
        about = (sub) => topic + " " + sub.endpoint;
      if (topic) for (const sub of phones) newest.set(about(sub), turn);
      const post = (sub) =>
        fetch(sub.endpoint, {
          method: "POST",
          redirect: "error",
          headers: {
            Authorization: vapidHeader(sub.endpoint, keys, contact),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            // How long the push service holds it for a phone that is off.
            TTL: String(12 * 3600),
            Urgency: "high",
            ...(topic ? { Topic: topic } : {}),
          },
          body: encrypt(sub, body),
          signal: AbortSignal.timeout(10000),
        });
      await Promise.all(
        phones.map(async (sub) => {
          for (const pause of [...pauses, null]) {
            let problem;
            try {
              const { status } = await post(sub);
              if (status === 404 || status === 410) return forget(sub.endpoint);
              if (status < 300) return;
              problem = "Push refused: " + status + " " + new URL(sub.endpoint).host;
              if (status !== 429 && status < 500) return console.error(problem);
            } catch (error) {
              problem = "Push failed: " + error.message;
            }
            if (pause === null) return console.error(problem);
            await wait(pause);
            // A newer alert from this agent has already said more.
            if (topic && newest.get(about(sub)) !== turn) return;
            // Cami may have changed her mind since the last try.
            if (!this.has(sub.endpoint)) return;
            if (!to(sub.endpoint)) return unwanted(sub.endpoint);
            if (!(await stillNeeded(sub.endpoint))) return;
          }
        }),
      );
    },
  };
}
