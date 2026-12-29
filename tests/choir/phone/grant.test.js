import test from "node:test";
import assert from "node:assert/strict";
import { grantGate } from "../../../scripts/phone/grant.js";

const pin = { host: "test.example", login: "owner" };
const caps = (value) => JSON.stringify({ "chorale.local/cap/access": value });
const good = {
  host: "test.example",
  "tailscale-user-login": "owner",
  "tailscale-app-capabilities": caps([{ access: true }]),
};

test("missing mode is off and unknown modes deny everything", () => {
  for (const mode of [undefined, ""]) assert.ok(grantGate(mode, pin)({}));
  for (const mode of ["0", "true", "yes", " 1", "1 "])
    assert.equal(grantGate(mode, pin)(good), false, mode);
});

test("enabled mode needs the pinned identity and the grant", () => {
  const allowed = grantGate("1", pin);
  assert.ok(allowed(good));
  const home = { ...good, "sec-fetch-site": "none" };
  assert.ok(allowed(home, true));
  assert.equal(
    allowed({ ...home, "tailscale-user-login": "someone-else" }, true),
    false,
  );
  assert.equal(
    allowed({ ...home, "tailscale-app-capabilities": "{}" }, true),
    false,
  );
  assert.ok(
    allowed({
      ...good,
      "tailscale-app-capabilities": caps([{}, { access: true, more: 1 }]),
    }),
  );
  for (const headers of [
    { host: "other.example" },
    { "tailscale-user-login": "visitor" },
    { "tailscale-user-login": undefined },
    { origin: "https://other.example" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "none" },
  ])
    assert.equal(allowed({ ...good, ...headers }), false);
  for (const value of [
    undefined,
    "",
    "nonsense",
    "null",
    "[]",
    "{}",
    caps({ access: true }),
    caps([]),
    caps([null]),
    caps([true]),
    caps([{ access: "true" }]),
    caps([{ access: 1 }]),
    JSON.stringify({ "chorale.local/cap/other": [{ access: true }] }),
    caps([{ access: true }]) + ", " + caps([{ access: true }]),
  ])
    assert.equal(
      allowed({ ...good, "tailscale-app-capabilities": value }),
      false,
      String(value),
    );
  for (const config of [undefined, {}, { host: pin.host }])
    assert.equal(grantGate("1", config)(good), false);
});
