import { exec, home, hc, readTextFile } from "herdr";
import { claudeKinds, findClaudeTranscript, readTail } from "./session.js";
import { parseConversation } from "./conversation.js";
import { findAgyTranscript, parseAgyConversation } from "./antigravity.js";
import { parseCodex, codexTail } from "./codex.js";
import { codexConversation } from "./match.js";
import { readNotes } from "./notes.js";
import { readStop } from "./stops.js";
import { findSession as find } from "./people.js";

// The mod runtime has no Intl, so the Mac's zone comes from its zone file.
let zone;
const localZone = async () =>
  (zone ??= await exec("/usr/bin/readlink", ["/etc/localtime"]).then(
    (result) => result.stdout.trim().split("/zoneinfo/")[1],
    () => undefined,
  ));

async function resolve(agent) {
  const address = agent.address;
  if (address.includes("/")) return null;
  const options = { address, hc, home: home(), exec, readTextFile };
  if (agent.app === "claude-code")
    return {
      ...(await findClaudeTranscript(options)),
      parse: parseConversation,
    };
  if (agent.app === "antigravity")
    return {
      ...(await findAgyTranscript(options)),
      parse: parseAgyConversation,
    };
  if (agent.app !== "codex" && agent.program?.key !== "codex") return null;
  const info = JSON.parse(
    (await hc(["get", address, "--json"])).stdout,
  ).foreground;
  if (!Number.isSafeInteger(info?.pid) || info.pid <= 0) return null;
  const found = await codexConversation({
    pid: info.pid,
    argv: info.argv,
    root: home() + "/.codex/sessions",
    exec,
  });
  return (
    found && {
      path: found.path,
      id: found.session,
      pid: info.pid,
      parse: parseCodex,
    }
  );
}

export const findSession = (agent) =>
  find(agent, { hc, exec, home: home(), readTextFile, resolve });

export async function readConversation(agent, previous) {
  const source = await resolve(agent);
  if (!source?.path) return null;
  const stat = await exec("/usr/bin/stat", ["-f", "%i:%z:%m", source.path]);
  if (stat.code !== 0) return null;
  if (previous?.path === source.path && previous.stamp === stat.stdout)
    return previous;
  const tail =
    source.parse === parseCodex
      ? await codexTail(source.path, exec)
      : await readTail({
          path: source.path,
          bytes: 900000,
          exec,
          only: source.parse === parseConversation ? claudeKinds : null,
        });
  const zoneName = await localZone();
  const parsed = source.parse(tail.text, {
    truncated: tail.truncated,
    readNotes,
    timed: true,
    drawings: home() + "/.codex/generated_images/" + source.id,
    readStop: (message, at) => readStop(message, at, zoneName),
  });
  // When anyone wrote to the singer, and how far back this tail can tell.
  const spoken = parsed.items.filter(({ role }) => role === "you" || role === "note").map(({ at }) => at ?? null);
  const first = /"(?:timestamp|created_at)":\s*"([^"]+)"/.exec(tail.text)?.[1];
  return {
    ...source,
    spoken,
    from: tail.truncated ? Date.parse(first) : 0,
    stamp: stat.stdout,
    items: parsed.items.slice(-60),
    truncated: tail.truncated || parsed.items.length > 60,
  };
}
