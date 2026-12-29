// A made-up phone that can open what is sent to it.
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import assert from "node:assert/strict";

export function phone(endpoint = "https://web.push.apple.com/abc") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    sub: {
      endpoint,
      keys: {
        p256dh: ecdh.getPublicKey().toString("base64url"),
        auth: auth.toString("base64url"),
      },
    },
  };
}

export function decrypt({ ecdh, auth }, body) {
  const salt = body.subarray(0, 16),
    length = body[20],
    server = body.subarray(21, 21 + length),
    data = body.subarray(21 + length);
  assert.equal(body.readUInt32BE(16), 4096);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    ecdh.getPublicKey(),
    server,
  ]);
  const ikm = hkdfSync("sha256", ecdh.computeSecret(server), auth, info, 32);
  const derive = (label, n) =>
    Buffer.from(
      hkdfSync("sha256", ikm, salt, `Content-Encoding: ${label}\0`, n),
    );
  const decipher = createDecipheriv(
    "aes-128-gcm",
    derive("aes128gcm", 16),
    derive("nonce", 12),
  );
  decipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([
    decipher.update(data.subarray(0, -16)),
    decipher.final(),
  ]);
  assert.equal(plain.at(-1), 2);
  return plain.subarray(0, -1).toString();
}
