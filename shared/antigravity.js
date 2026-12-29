const NO_CONVERSATION = "This Antigravity session has no conversation to show yet. Use the terminal instead.";
const LOCK = /^\/\.gemini\/antigravity-cli\/presence\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.lock$/;

/** The records that hold what was said. Tool results are the rest of a transcript. */
export const agyWords = ["USER_INPUT", "PLANNER_RESPONSE"];

const TOOL_NAMES = {
  run_command: "Bash",
  view_file: "Read",
  read_file: "Read",
  write_to_file: "Write",
  write_file: "Write",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  edit_file: "Edit",
  grep_search: "Grep",
  find_by_name: "Grep",
  list_dir: "Grep",
  code_search: "Grep",
  read_url_content: "WebFetch",
  search_web: "WebFetch",
  invoke_subagent: "Agent",
};

/** The conversations a process holds locked, from lsof's list of its open files. */
export function agyConversations(files, home) {
  const held = files
    .split("\n")
    .filter((line) => line.startsWith("n" + home + "/"))
    .map((line) => LOCK.exec(line.slice(1 + home.length))?.[1])
    .filter(Boolean);
  return [...new Set(held)].map((session) => ({
    session,
    path: `${home}/.gemini/antigravity-cli/brain/${session}/.system_generated/logs/transcript_full.jsonl`,
  }));
}

export async function findAgyTranscript({ address, home, hc, exec }) {
  const { stdout } = await hc(["get", address, "--json"]);
  const pid = JSON.parse(stdout || "{}").foreground?.pid;
  if (!pid) return { note: NO_CONVERSATION };
  const open = await exec("/usr/sbin/lsof", ["-p", String(pid), "-Fn"]);
  const [found] = agyConversations(open.stdout, home);
  return found ? { path: found.path } : { note: NO_CONVERSATION };
}

function request(raw) {
  const a = raw.indexOf("<USER_REQUEST>");
  if (a >= 0) {
    const rest = raw.slice(a + "<USER_REQUEST>".length);
    const e = rest.lastIndexOf("</USER_REQUEST>");
    return (e >= 0 ? rest.slice(0, e) : rest).trim();
  }
  const t = raw.split("<ADDITIONAL_METADATA>")[0].trim();
  return t.startsWith("<") ? "" : t;
}

function base(path) {
  return String(path).split("/").pop();
}

function describe(name, args) {
  if (name === "run_command") return "Running a command";
  if (name === "search_web") return "Searching the web";
  if (typeof args.toolSummary === "string" && args.toolSummary) return args.toolSummary;
  const path = args.AbsolutePath ?? args.TargetFile ?? args.Path;
  const tool = TOOL_NAMES[name];
  if (name === "call_mcp_tool" && args.ToolName) return `${args.ServerName}: ${args.ToolName}`;
  if (path && (tool === "Read" || tool === "Write" || tool === "Edit")) return `${tool} ${base(path)}`;
  return name;
}

function resultText(raw) {
  return String(raw ?? "")
    .split("\n")
    .filter((l) => !l.startsWith("Created At: ") && !l.startsWith("Completed At: "))
    .map((l) => l.replace(/^\t+/, ""))
    .join("\n")
    .trim()
    .split("\n")
    .slice(0, 5)
    .join("\n")
    .slice(0, 400);
}

export function parseAgyConversation(jsonl, { truncated = false, readNotes, name, timed } = {}) {
  const items = [];
  let open = [];
  const push = (item) => {
    const last = items[items.length - 1];
    if (item.role === "agent" && last?.role === "agent") last.text += "\n\n" + item.text;
    else if (item.role === "steps" && last?.role === "steps") last.steps.push(...item.steps);
    else items.push(item);
  };
  const closeOpen = () => {
    for (const step of open) step.result = "Not run";
    open = [];
  };

  // A step can be written again as it goes on, and its last record stands.
  const steps = new Map();
  for (const line of jsonl.split("\n")) {
    try {
      const e = JSON.parse(line);
      if (e && typeof e.step_index === "number") steps.set(e.type + " " + e.step_index, e);
    } catch {
      continue;
    }
  }
  const entries = [...steps.values()].sort((a, b) => a.step_index - b.step_index);

  let record;
  for (const e of entries) {
    name?.(items, record);
    record = e.type + " " + e.step_index;
    if (e.type === "GENERIC") {
      const step = open.shift();
      if (step) step.result = resultText(e.content);
      continue;
    }
    if (e.type === "USER_INPUT") {
      closeOpen();
      if (String(e.source ?? "").startsWith("SYSTEM")) continue;
      const text = request(String(e.content ?? ""));
      const at = Date.parse(e.created_at);
      if (text && readNotes)
        for (const item of readNotes(text)) items.push((timed || item.role === "note") && at ? { ...item, at } : item);
      else if (text) push({ role: "you", text });
    } else if (e.type === "PLANNER_RESPONSE") {
      closeOpen();
      const text = String(e.content ?? "").trim();
      if (text) push({ role: "agent", text });
      for (const [i, call] of (e.tool_calls ?? []).entries()) {
        const args = call.args ?? {};
        const step = { id: `ag${e.step_index}-${i}`, name: TOOL_NAMES[call.name] ?? call.name ?? "tool", description: describe(call.name, args), result: "" };
        open.push(step);
        push({ role: "steps", steps: [step] });
      }
    }
  }
  name?.(items, record);
  return { items, truncated };
}
