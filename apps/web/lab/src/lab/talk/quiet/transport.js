// Guarded push preference storage and API helpers shared with the phone page's `choraleAlerts` key.
import { validChoices } from "./model.js";

export const ALERTS_STORAGE_KEY = "choraleAlerts";

export function readStoredAlerts(storage) {
  try {
    const raw = storage?.getItem(ALERTS_STORAGE_KEY);
    return raw ? validChoices(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeStoredAlerts(storage, choices) {
  const clean = validChoices(choices);
  if (!clean) return;
  try {
    storage?.setItem(ALERTS_STORAGE_KEY, JSON.stringify(clean));
  } catch {}
}

export function base64UrlToBytes(publicKey) {
  const padded = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export function keyMatches(current, expected) {
  if (!current) return true;
  const view = new Uint8Array(current);
  return view.byteLength === expected.length && view.every((byte, index) => byte === expected[index]);
}

function makeError(status) {
  return Object.assign(new Error(`Alerts answered ${status}`), { status });
}

/** HTTP transport targeting React's own guarded `api/push` route under `baseUrl`. */
export function createPushApiClient(baseUrl, fetchImpl = fetch) {
  const endpoint = () => new URL("api/push", new URL(baseUrl, location.origin));
  return {
    async getKey(signal) {
      const response = await fetchImpl(endpoint(), { cache: "no-store", signal });
      if (!response.ok) throw makeError(response.status);
      const { publicKey } = await response.json();
      if (typeof publicKey !== "string" || !publicKey) throw makeError(503);
      return base64UrlToBytes(publicKey);
    },
    async post(body) {
      const response = await fetchImpl(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Chorale": "1" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw makeError(response.status);
      return response.json();
    },
  };
}
