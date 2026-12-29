const descriptions = new Map([
  ["js", "Script activity"],
  ["followup_task", "Agent follow-up"],
  ["spawn_agent", "Delegation"],
  ["send_message", "Agent message"],
  ["Read", "File read"],
  ["Edit", "File edit"],
  ["Bash", "Command activity"],
  ["Grep", "Search"],
  ["Glob", "File search"],
  ["exec_command", "Command activity"],
  ["write_stdin", "Command activity"],
  ["apply_patch", "Editing files"],
  ["web__run", "Web activity"],
  ["search", "Search activity"],
  ["read_file", "Reading a file"],
]);

export function presence(singer = {}, items = [], now = Date.now()) {
  let pose = ["working", "waiting", "done", "idle"].includes(singer.pose)
    ? singer.pose
    : "idle";
  const end = Array.isArray(items) ? items.at(-1) : null;
  if (end?.role === "stop" && pose !== "working") {
    if (end.until === null || end.until > now)
      return { label: "Out of usage", detail: "", pose: "idle" };
    if (pose === "waiting") pose = "idle";
  }
  const label = {
    working: "Working",
    waiting: "Waiting",
    done: "Done",
    idle: "Ready",
  }[pose];
  let detail = "";
  const last = Array.isArray(items) ? items.at(-1) : null;
  if (
    pose === "working" &&
    last?.role === "steps" &&
    Array.isArray(last.steps) &&
    last.steps.length
  ) {
    const name = last.steps.at(-1)?.name;
    const mapped = descriptions.get(name);
    detail =
      name === "exec"
        ? last.steps.length === 1
          ? "1 tool call"
          : last.steps.length + " tool calls"
        : mapped
          ? `${mapped}`
          : `Tool activity (${last.steps.length})`;
  }
  return { label, detail, pose };
}
