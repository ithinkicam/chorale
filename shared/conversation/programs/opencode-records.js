import { realpath } from "node:fs/promises";

const file = /^\/.*\/opencode\/opencode\.db$/;
const most = 200;

/** Every process a terminal's program started, and the program itself. */
function family(table, pid) {
  const rows = table.split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const all = new Set([pid]);
  for (let before = 0; before !== all.size; ) {
    before = all.size;
    for (const [child, parent] of rows) if (all.has(parent)) all.add(child);
  }
  return [...all];
}

async function withRecords(path, act) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path, { readOnly: true, timeout: 1000 });
  try {
    return act(db);
  } finally {
    db.close();
  }
}

/** The file that changes with each new message. OpenCode writes to one beside its records first. */
export const newestWords = (path) => (file.test(path) ? path + "-wal" : path);

const real = (path) => realpath(path).catch(() => path);

/**
 * The conversation an OpenCode terminal has open, or null. OpenCode keeps all of
 * them in one file, held open by the program. The newest one from the program's
 * own folder is the one in use. If another program has the file open too, the
 * newest could be either's.
 */
export async function openCodeConversation(pid, attempt) {
  const table = await attempt("/bin/ps", ["-Ao", "pid=,ppid="]);
  if (table === null) return null;
  const ours = family(table, pid);
  const held = ((await attempt("/usr/sbin/lsof", ["-n", "-P", "-a", "-p", ours.join(","), "-Ffn"])) ?? "").split("\n");
  const names = held.flatMap((l, i) => (l[0] === "n" ? [{ name: l.slice(1), as: held[i - 1], by: held.slice(0, i).findLast((p) => p[0] === "p") }] : []));
  const paths = [...new Set(names.map(({ name }) => name).filter((name) => file.test(name)))];
  if (paths.length !== 1) return null;
  const holder = names.find(({ name }) => name === paths[0]).by;
  const cwd = names.find(({ as, by }) => as === "fcwd" && by === holder)?.name;
  const users = await attempt("/usr/sbin/lsof", ["-n", "-P", "-Fp", "--", paths[0]]);
  const others = (users ?? "").split("\n").filter((l) => l[0] === "p").map((l) => Number(l.slice(1)));
  // This page's own server reads the file as well.
  if (!cwd || !others.length || others.some((other) => other !== process.pid && !ours.includes(other))) return null;
  try {
    const folder = await real(cwd);
    const all = await withRecords(paths[0], (db) =>
      db.prepare("select id, directory from session_v2 where parent_id is null order by time_updated desc, id").all());
    let found = null;
    for (const one of all) if (!found && (await real(one.directory)) === folder) found = one;
    return found ? { session: found.id, folder: found.directory, path: paths[0], how: "opencode" } : null;
  } catch {
    return null;
  }
}

/** The end of one conversation as lines of JSON, without what tools were given or gave back. */
export const openCodeTail = (path, session) =>
  withRecords(path, (db) => {
    const rows = db
      .prepare("select id, type, time_created, data from session_message where session_id = ? and type in ('user', 'assistant') order by seq desc limit ?")
      .all(session, most + 1);
    const parts = db.prepare("select type, data from session_part where message_id = ? order by ordinal");
    const lines = rows.slice(0, most).reverse().map(({ id, type, time_created: at, data }) => {
      if (type === "user") return { id, type, at, text: JSON.parse(data).text };
      return {
        id,
        type,
        at,
        parts: parts.all(id).map((part) => {
          const { text, name, state, time } = JSON.parse(part.data);
          if (part.type === "text") return { type: "text", text };
          if (part.type !== "tool") return { type: part.type };
          const path = state?.input?.path;
          return { type: "tool", name, done: time?.completed, state: { status: state?.status, input: typeof path === "string" ? { path } : {} } };
        }),
      };
    });
    return { text: lines.map((line) => JSON.stringify(line)).join("\n") + "\n", truncated: rows.length > most };
  });
