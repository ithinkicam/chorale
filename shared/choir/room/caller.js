import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { lyraFace } from "../cast.js";
import { peopleKey } from "../people.js";

export const ids = {
  CLAUDE_CODE_SESSION_ID: "claude-code",
  CODEX_THREAD_ID: "codex",
  ANTIGRAVITY_CONVERSATION_ID: "antigravity",
  LYRA_SESSION_ID: "opencode",
};

// With two IDs, one was inherited and nothing says which, so neither is used.
export function caller(env) {
  const set = Object.keys(ids).filter((name) => env[name]);
  const one = set.length === 1 ? set[0] : null;
  return {
    app: one ? ids[one] : null,
    session: one ? env[one] : null,
    conversation: set.map((name) => env[name]).join(" ") || null,
  };
}

/** Lyra's home keeps the ID it signs with in a file. Nobody else in OpenCode has one. */
export async function lyraIn(env, { app, session }) {
  if (app !== "opencode" || !session || !env.HOME) return null;
  const kept = await readFile(join(env.HOME, ".local/share/chorale/lyra-seat"), "utf8").catch(() => "");
  return kept.trim() === session ? { name: "Lyra", face: lyraFace } : null;
}

// The roster mod's record of who has been in which conversation.
export async function peopleIn(env) {
  const home = env.HERDR_APP_HOME || join(env.HOME, ".config/herdr-app");
  try {
    const all = JSON.parse(await readFile(join(home, "shared.json"), "utf8"));
    return Object.values(all[peopleKey]?.people ?? {});
  } catch {
    return [];
  }
}
