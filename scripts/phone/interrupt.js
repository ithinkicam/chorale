// Guarded interrupt for verified status-reporting singers only.
// herdr-core interrupt accepts no atomic precondition flags, so we re-verify
// liveness, process identity, app, session, working status, and turn right
// before invoking it. Anything uncertain fails closed without pressing a key.
import { homedir } from "node:os";
import { changed } from "../phone-source.js";

const core = homedir() + "/.local/bin/herdr-core";

export const interruptibleApps = new Set(["codex", "claude-code"]);
export const interruptOutcomes = new Set(["stopped", "exited", "still_working", "unknown"]);
export const isLocalAddress = (address) => typeof address === "string" && /^t[0-9a-z]+$/.test(address);

const validTurn = (turn) => Number.isSafeInteger(turn) && turn >= 0;

function canInterruptRecord(now, expected) {
  return (
    now?.state === "live" &&
    Number.isSafeInteger(expected.created) &&
    now.created_ms === expected.created &&
    Number.isSafeInteger(expected.pid) &&
    expected.pid > 0 &&
    now.foreground?.pid === expected.pid &&
    typeof now.status?.app === "string" &&
    interruptibleApps.has(now.status.app) &&
    now.status.app === expected.app &&
    now.status?.state === "working" &&
    validTurn(now.turn)
  );
}

function parseResult(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    if (!parsed || typeof parsed !== "object" || !interruptOutcomes.has(parsed.outcome)) return null;
    const key = parsed.key === "esc" || parsed.key === "ctrl+c" ? parsed.key : null;
    return { outcome: parsed.outcome, key };
  } catch {
    return null;
  }
}

/**
 * Wraps a conversation source so it exposes `interrupt: { turn }` only while
 * verified working on a known status-reporting harness, and refuses to press
 * the stop key unless the live target still matches that exact session and turn.
 */
export function interruptible(
  source,
  { address, record, run, enabled, readText, identify, timeoutSeconds = 10 },
) {
  if (!enabled || !isLocalAddress(address)) return source;

  const ask = async (args, timeout = 6000) => {
    const result = await run(core, args, { timeout });
    if (result.code !== 0) throw Error("Cannot reach " + address);
    return JSON.parse(result.stdout);
  };

  async function verify(expectedDraftKey, expectedTurn) {
    const about = source.identity?.();
    if (
      !about ||
      about.allowed !== true ||
      about.address !== address ||
      !isLocalAddress(about.address) ||
      !interruptibleApps.has(about.app) ||
      typeof about.draftKey !== "string" ||
      !about.draftKey ||
      (expectedDraftKey !== undefined && about.draftKey !== expectedDraftKey) ||
      !Number.isSafeInteger(record?.created_ms) ||
      about.created !== record.created_ms ||
      !Number.isSafeInteger(record?.foreground?.pid) ||
      record.foreground.pid <= 0 ||
      about.pid !== record.foreground.pid
    )
      throw changed("The session changed");
    const now = await ask(["get", address, "--json"]);
    if (!canInterruptRecord(now, about)) throw changed("The singer is not working");
    if (expectedTurn !== undefined && now.turn !== expectedTurn)
      throw changed("The turn changed");
    if (identify) {
      const found = await identify(now, { address, run, read: readText });
      if (
        !found ||
        found.failed ||
        found.app !== about.app ||
        found.created !== about.created ||
        found.pid !== about.pid ||
        !found.path ||
        found.path !== about.path
      )
        throw changed("The session changed");
    }
    return { now, about };
  }

  return {
    ...source,
    async read() {
      const snapshot = await source.read();
      if (
        snapshot.status !== "working" ||
        snapshot.transcript !== true ||
        snapshot.readOnly === true ||
        snapshot.terminalOnly === true ||
        !snapshot.draftKey ||
        snapshot.stop
      )
        return snapshot;
      const verified = await verify(snapshot.draftKey).catch(() => null);
      if (!verified) return snapshot;
      return { ...snapshot, interrupt: { turn: verified.now.turn } };
    },
    async interrupt(expectedDraftKey, expectedTurn, holdQueue) {
      if (
        typeof expectedDraftKey !== "string" ||
        !expectedDraftKey ||
        !validTurn(expectedTurn)
      )
        throw changed("The conversation changed");
      await verify(expectedDraftKey, expectedTurn);
      let held = false;
      if (holdQueue) {
        held = Boolean(await holdQueue());
        try {
          await verify(expectedDraftKey, expectedTurn);
        } catch (error) {
          if (held && error && typeof error === "object") error.held = true;
          throw error;
        }
      }
      const timeout = timeoutSeconds * 1000 + 5000;
      let parsed;
      let thrown;
      try {
        try {
          const result = await run(
            core,
            ["interrupt", "--json", "--timeout", String(timeoutSeconds), "--", address],
            { timeout },
          );
          if (result.code !== 0) {
            parsed = parseResult(result.stdout);
            if (!parsed) throw Error("Interrupt failed");
          } else {
            parsed = parseResult(result.stdout);
            if (!parsed) throw Error("Interrupt result unreadable");
          }
        } catch (error) {
          parsed = parseResult(error?.stdout);
          if (!parsed) throw error;
        }
      } catch (error) {
        thrown = error;
      } finally {
        if (holdQueue) {
          const extra = await holdQueue().catch(() => false);
          if (extra) held = true;
        }
      }
      if (thrown) {
        if (held && typeof thrown === "object") thrown.held = true;
        throw thrown;
      }
      return { ...parsed, held };
    },
  };
}
