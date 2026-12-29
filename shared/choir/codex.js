// Only display public messages, named actions and timing. Command bodies
// and tool output must never become UI text.
const labels = new Map(
  Object.entries({
    exec: "Running a command",
    exec_command: "Running a command",
    js: "Using the interface",
    followup_task: "Delegating work",
    spawn_agent: "Starting an agent",
    send_message: "Coordinating agents",
    apply_patch: "Editing files",
    web__run: "Browsing the web",
    search: "search",
    patch: "patch",
    request_user_input_async: "Asking a question",
  }),
);
function describeTool(name, payload) {
  let args;
  try {
    args =
      typeof payload.arguments === "string"
        ? JSON.parse(payload.arguments)
        : payload.arguments;
  } catch {}
  if (
    name === "js" &&
    typeof args?.title === "string" &&
    /^[a-z0-9 ,.’'()–-]{3,100}$/i.test(args.title)
  )
    return args.title;
  if (name === "exec" || name === "exec_command") {
    const code = typeof args?.cmd === "string" ? args.cmd : payload.input;
    if (typeof code === "string") {
      if (/\b(?:npm (?:run )?test|node --test|pytest|cargo test)\b/.test(code))
        return "Running tests";
      if (/herdr-app shot/.test(code)) return "Capturing the Herdr window";
      if (/stage:choir/.test(code)) return "Loading Chorale in Herdr";
      if (/\bgit (?:status|diff|log)\b/.test(code))
        return "Checking version control";
      if (/\b(?:writeFile|apply_patch|write_text)\b/.test(code))
        return "Editing files";
      if (/\bherdr\b/i.test(code)) return "Checking Herdr";
      if (/\b(?:ls|cat|rg|find)\b/.test(code)) return "Inspecting files";
    }
  }
  return labels.get(name) ?? "Using a tool";
}

// Codex keeps what it draws in a folder named for the conversation. A path to
// anywhere else could put a private picture on screen without a click.
function drawing({ status, savedPath }, folder) {
  const inside =
    folder &&
    status === "completed" &&
    typeof savedPath === "string" &&
    savedPath.startsWith(folder + "/") &&
    /^[\w-]+\.png$/.test(savedPath.slice(folder.length + 1));
  return { role: "image", path: inside ? savedPath : null };
}

export function parseCodex(
  jsonl,
  { truncated = false, readNotes, readStop, drawings, name: named, timed } = {},
) {
  const items = [];
  const calls = new Map();
  let record;
  for (const line of jsonl.split("\n")) {
    named?.(items, record);
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    let payload = entry?.payload;
    record = entry?.timestamp && [entry.timestamp, entry.ordinal, payload?.item?.id].filter((part) => part !== undefined).join(" ");
    if (entry?.type === "event_msg" && payload?.type === "item_completed") {
      const item = payload.item;
      if (item?.type === "Extension" && item.kind === "image_gen.generation") {
        items.push(drawing(item, drawings));
        continue;
      }
      if (
        !["AgentMessage", "UserMessage"].includes(item?.type) ||
        !Array.isArray(item.content)
      )
        continue;
      const message = item.content
        .filter(
          (b) =>
            ["Text", "text"].includes(b?.type) && typeof b.text === "string",
        )
        .map((b) => b.text)
        .join("\n");
      payload = {
        type: item.type === "UserMessage" ? "user_message" : "agent_message",
        message,
      };
    }
    if (!payload || typeof payload !== "object") continue;
    if (
      readStop &&
      entry.type === "event_msg" &&
      payload.type === "task_complete" &&
      payload.error?.codex_error_info === "usage_limit_exceeded"
    ) {
      if (items.at(-1)?.role === "stop") items.pop();
      items.push({
        role: "stop",
        ...readStop(payload.error.message, Date.parse(entry.timestamp)),
      });
    } else if (
      entry.type === "event_msg" &&
      (payload.type === "user_message" || payload.type === "agent_message")
    ) {
      if (typeof payload.message !== "string" || !payload.message.trim())
        continue;
      const role = payload.type === "user_message" ? "you" : "agent";
      const text = payload.message.trim();
      if (role === "agent" && /^::browser-complete\{.*\}$/.test(text)) continue;
      if (role === "you" && readNotes) {
        const at = Date.parse(entry.timestamp);
        for (const item of readNotes(text))
          items.push((timed || item.role === "note") && at ? { ...item, at } : item);
        continue;
      }
      const last = items.at(-1);
      if (role === "agent" && last?.role === "agent")
        last.text += `\n\n${text}`;
      else items.push({ role, text });
    } else if (
      entry.type === "response_item" &&
      (payload.type === "function_call" || payload.type === "custom_tool_call")
    ) {
      if (typeof payload.name !== "string" || !payload.name.trim()) continue;
      const name = payload.name.trim();
      const step = { name, description: describeTool(name, payload) };
      if (typeof payload.call_id === "string")
        calls.set(payload.call_id, {
          step,
          start: Date.parse(entry.timestamp),
        });
      const last = items.at(-1);
      if (last?.role === "steps") last.steps.push(step);
      else items.push({ role: "steps", steps: [step] });
    } else if (
      entry.type === "response_item" &&
      ["function_call_output", "custom_tool_call_output"].includes(
        payload.type,
      ) &&
      typeof payload.call_id === "string"
    ) {
      const call = calls.get(payload.call_id);
      if (call) {
        call.step.status = "Returned";
        const ms = Date.parse(entry.timestamp) - call.start;
        if (ms >= 0 && ms < 86400000) call.step.duration = ms;
        calls.delete(payload.call_id);
      }
    }
  }
  named?.(items, record);
  return { items, truncated };
}

// Bound disk reads separately from the text passed through Herdr's exec bridge.
// Large tool results and image records can otherwise crowd out every message.
export async function codexTail(path, exec) {
  const filter = String.raw`
 use strict;
 use JSON::PP;
 open my $file, "<", $ARGV[0] or die;
 my $skip = (-s $file) > 12000000;
 if ($skip) {seek($file,-12000000,2) or die; scalar <$file>;}
 my @rows;
 my $size=0;
 while (<$file>) {
   # A generated image arrives with its pixels and prompt. Only its place goes on.
   if (/"kind":"image_gen\.generation"/) {
     s/"result":"[^"\\]*"/"result":""/;
     if (length > 128000) {
       # Too long to read, but it still says that there is an image.
       next unless /^\{"timestamp":"([^"\\]{1,40})",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"item_completed",/;
       $_ = encode_json({timestamp => $1, type => 'event_msg', payload => {type => 'item_completed', item => {type => 'Extension', kind => 'image_gen.generation'}}});
     }
     my $record = eval { decode_json($_) };
     my $p = ref($record) eq 'HASH' && $record->{payload};
     my $i = ref($p) eq 'HASH' && $p->{item};
     next unless ref($i) eq 'HASH' && $record->{type} eq 'event_msg' && $p->{type} eq 'item_completed' && $i->{type} eq 'Extension' && $i->{kind} eq 'image_gen.generation';
     my %kept = map { $_ => $i->{$_} } grep { defined($i->{$_}) && !ref($i->{$_}) } qw(type kind id status savedPath);
     push @rows, encode_json({timestamp => $record->{timestamp}, type => 'event_msg', payload => {type => 'item_completed', item => \%kept}}) . "\n";
     $size+=length($rows[-1]);
     next;
   }
   if (/"(?:function_call_output|custom_tool_call_output)"/) {
     next if length > 128000;
     my $record = eval { decode_json($_) };
     my $p = $record && $record->{payload};
     next unless $record && $record->{type} eq 'response_item' && ref($p) eq 'HASH' && ($p->{type} eq 'function_call_output' || $p->{type} eq 'custom_tool_call_output') && defined($p->{call_id}) && !ref($p->{call_id});
     $_ = encode_json({timestamp => $record->{timestamp}, type => 'response_item', payload => {type => $p->{type}, call_id => $p->{call_id}}}) . "\n";
   }
   next unless /"(?:user_message|agent_message|AgentMessage|UserMessage|function_call|custom_tool_call|function_call_output|custom_tool_call_output|usage_limit_exceeded|turn_aborted)"/;
   if (length > 128000) { $skip=1; next; }
   push @rows,$_;
   $size+=length;
   while ($size>800000) { $size-=length(shift @rows); $skip=1; }
 }
 print ($skip ? "partial\n" : "full\n");
 print @rows;
 `;
  const result = await exec("/usr/bin/perl", ["-e", filter, "--", path]);
  if (result.code !== 0) throw Error("Cannot read rollout");
  return {
    text: result.stdout.slice(result.stdout.indexOf("\n") + 1),
    truncated: result.stdout.startsWith("partial"),
  };
}
