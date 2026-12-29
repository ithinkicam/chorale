import { trusted } from "../phone-api.js";

const CAPABILITY = "chorale.local/cap/access";

function granted(header) {
  try {
    const grants = JSON.parse(header)?.[CAPABILITY];
    return Array.isArray(grants) && grants.some((g) => g?.access === true);
  } catch {
    return false;
  }
}

// Returns a predicate over request headers, which Tailscale Serve supplies.
export function grantGate(mode, { host, login } = {}) {
  if (!mode) return () => true;
  if (mode !== "1") return () => false;
  return (h, entry = false) => {
    // Home Screen and bookmark launches have no initiating site.
    const identity =
      entry && h["sec-fetch-site"] === "none"
        ? { ...h, "sec-fetch-site": undefined }
        : h;
    return (
      trusted(identity, host, login) && granted(h["tailscale-app-capabilities"])
    );
  };
}
