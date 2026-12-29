const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function resumeId(argv) {
  if (!Array.isArray(argv) || argv[0]?.split("/").pop() !== "codex") return null;
  const at = argv[1] === "--no-daemon" ? 2 : 1;
  return argv[at] === "resume" && uuid.test(argv[at + 1]) ? argv[at + 1] : null;
}
function rollouts(root, lines, id) {
  return lines.split("\n").filter(
    (path) =>
      path.startsWith(root + "/") &&
      /^\d{4}\/\d{2}\/\d{2}\/rollout-[\dT-]+-[a-f0-9-]{36}\.jsonl$/.test(
        path.slice(root.length + 1),
      ) &&
      (!id || path.endsWith("-" + id + ".jsonl")),
  );
}
export function codexPath(root, lines, id) {
  const files = rollouts(root, lines, id);
  return files.length === 1 ? files[0] : null;
}

// What a file is never changes, so it is asked once for each way of asking.
const caches = new WeakMap();
const cacheOf = (exec) => {
  if (!caches.has(exec))
    caches.set(exec, { people: new Map(), resumed: new Map() });
  return caches.get(exec);
};

const subagent =
  /"thread_source":"(?:subagent|guardian_review)"|"source":\{"subagent"/;

/**
 * The conversation a Codex process is in: `{ path, session }`, null when nothing
 * identifies it, or `{ failed: true }` when a command didn't answer. `path` is
 * null for a resume ID with no file.
 */
export async function codexConversation({ pid, argv, root, exec }) {
  const failed = { failed: true };
  const run = async (file, args) => {
    try {
      const result = await exec(file, args);
      return result.code === 0 ? result.stdout : null;
    } catch {
      return null;
    }
  };
  const cache = cacheOf(exec);
  const out = await run("/usr/sbin/lsof", ["-n", "-P", "-p", String(pid), "-Fn"]);
  if (out === null) return failed;
  const names = out
    .split("\n")
    .filter((s) => s.startsWith("n"))
    .map((s) => s.slice(1));
  // lsof lists a file once for each descriptor that holds it.
  const held = [...new Set(rollouts(root, names.join("\n")))];
  let open = [];
  for (const path of held) {
    let person = cache.people.get(path);
    if (person === undefined) {
      const head = await run("/usr/bin/head", ["-c", "3000", path]);
      if (head === null) return failed;
      const marked = subagent.test(head);
      const written = marked || head.includes("\n") || head.length >= 3000;
      // Beside another file, one still being written can wait to be known.
      person = !marked && (written || held.length === 1);
      if (written) cache.people.set(path, person);
    }
    if (person) open.push(path);
  }
  // A clear leaves the old file open beside the new one.
  if (open.length > 1) {
    const times = await run("/usr/bin/stat", ["-f", "%Fm %N", ...open]);
    if (times === null) return failed;
    open = times
      .trim()
      .split("\n")
      .map((line) => [parseFloat(line), line.slice(line.indexOf(" ") + 1)])
      .sort((a, b) => b[0] - a[0])
      .map(([, path]) => path);
  }
  if (open.length) return { path: open[0], session: open[0].slice(-42, -6) };
  // The command line says how the process started, so it comes last.
  const id = resumeId(argv);
  if (!id) return null;
  const known = cache.resumed.get(root + id);
  if (known) return { path: known, session: id };
  const found = await run("/usr/bin/find", [
    root,
    "-name",
    "*-" + id + ".jsonl",
    "-type",
    "f",
  ]);
  if (found === null) return failed;
  const path = codexPath(root, found, id);
  if (path) cache.resumed.set(root + id, path);
  return { path, session: id };
}
