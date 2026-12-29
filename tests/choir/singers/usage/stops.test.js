import { test } from "node:test";
import assert from "node:assert/strict";
import {
  held,
  lastStop,
  readStop,
  stopped,
  stopText,
  stopWatch,
} from "../../../../shared/choir/stops.js";
import { parseCodex } from "../../../../shared/choir/codex.js";
import { parseConversation } from "../../../../shared/conversation/conversation.js";
import { temporary } from "../../../tidy/temporary.js";

process.env.TZ = "America/New_York";
const zone = "America/New_York";
const local = (...parts) => new Date(...parts).getTime();
const at = local(2026, 11, 22, 14, 0);
const codexText = (time) =>
  "You've hit your usage limit. Upgrade your plan or try again at " + time + ".";
const read = (message, when = at) => readStop(message, when, zone);

test("A bare reset time is its next occurrence", () => {
  assert.deepEqual(read(codexText("4:23 PM")), {
    when: "4:23 PM",
    until: local(2026, 11, 22, 16, 23),
  });
  assert.deepEqual(read(codexText("12:10 AM"), local(2026, 11, 22, 23, 50)), {
    when: "12:10 AM",
    until: local(2026, 11, 23, 0, 10),
  });
  assert.equal(
    read(codexText("4:23 PM"), local(2026, 11, 22, 16, 23, 40)).until,
    local(2026, 11, 22, 16, 23),
  );
});

test("A dated reset time keeps its date", () => {
  assert.deepEqual(read(codexText("Dec 24th, 2026 4:23 PM")), {
    when: "Dec 24, 4:23 PM",
    until: local(2026, 11, 24, 16, 23),
  });
});

test("A reset time in this Mac's timezone drops the zone and another zone is kept", () => {
  const claude = (name) =>
    "You've hit your 5-hour limit · resets 4:10pm (" + name + ")";
  assert.deepEqual(read(claude(zone)), {
    when: "4:10 PM",
    until: local(2026, 11, 22, 16, 10),
  });
  assert.deepEqual(read(claude("Europe/London")), {
    when: "4:10 PM (Europe/London)",
    until: null,
  });
});

test("Unknown wording gives no time and never throws", () => {
  for (const message of [
    "You've hit your limit.",
    "try again at some point",
    "resets 99:99pm",
    "",
    undefined,
    42,
  ])
    assert.deepEqual(read(message), { when: null, until: null });
  assert.equal(read(codexText("4:23 PM"), NaN).until, null);
});

const stop = (until = at + 60000, when = "2:01 PM") => ({
  role: "stop",
  when,
  until,
});

test("A stop holds only while it is last and its reset is ahead", () => {
  const steps = { role: "steps", steps: [] };
  const item = stop();
  assert.equal(stopped([steps, item], at), item);
  assert.equal(stopped([stop(null)], at).until, null);
  assert.equal(stopped([item], at + 60000), null);
  // Working again, perhaps up to a permission prompt, is not a stop.
  assert.equal(stopped([item, steps], at), null);
  assert.equal(lastStop([item, steps]), null);
  for (const role of ["you", "agent", "note"]) {
    assert.equal(stopped([item, { role, text: "Later" }], at), null);
    assert.equal(lastStop([item, { role, text: "Later" }]), null);
  }
  assert.equal(stopped([], at), null);
  assert.equal(held(item, at), true);
  assert.equal(held(item, at + 60000), false);
  assert.equal(held(stop(null), at), false);
  assert.equal(held(null, at), false);
});

test("The stop is said in plain words with its reset time", () => {
  assert.equal(
    stopText("June", "codex", stop(), at),
    "June is out of Codex usage. Try again at 2:01 PM.",
  );
  assert.equal(
    stopText("Wren", "claude-code", stop(null, null), at),
    "Wren is out of Claude Code usage.",
  );
  assert.equal(
    stopText("June", "codex", stop(), at + 60000),
    "June ran out of Codex usage. You can send again.",
  );
  assert.equal(
    stopText("June", "codex", stop(), at, false),
    "June ran out of Codex usage.",
  );
});

const timestamp = new Date(at).toISOString();
const ran = (time) => ({
  timestamp,
  type: "event_msg",
  payload: {
    type: "task_complete",
    error: {
      message: codexText(time),
      codex_error_info: "usage_limit_exceeded",
    },
  },
});
const said = (type, message) => ({
  type: "event_msg",
  payload: { type, message },
});
const limit = (time) => ({
  timestamp,
  type: "assistant",
  isApiErrorMessage: true,
  error: "rate_limit",
  message: {
    content: [
      {
        type: "text",
        text: "You've hit your 5-hour limit · resets " + time + " (" + zone + ")",
      },
    ],
  },
});
const lines = (...rows) => rows.map(JSON.stringify).join("\n");
const options = { readStop: (message, when) => readStop(message, when, zone) };

test("A Codex usage stop is one item and repeats keep the newest", () => {
  const rows = lines(
    said("user_message", "Go on"),
    ran("3:00 PM"),
    ran("4:23 PM"),
  );
  assert.deepEqual(parseCodex(rows, options).items, [
    { role: "you", text: "Go on" },
    { role: "stop", when: "4:23 PM", until: local(2026, 11, 22, 16, 23) },
  ]);
  assert.deepEqual(parseCodex(rows).items, [{ role: "you", text: "Go on" }]);
});

test("A Claude Code usage stop replaces its error reply only when asked", () => {
  const rows = lines(
    { type: "assistant", message: { content: [{ type: "text", text: "On it" }] } },
    limit("3pm"),
    limit("4:10pm"),
  );
  assert.deepEqual(parseConversation(rows, options).items, [
    { role: "agent", text: "On it" },
    { role: "stop", when: "4:10 PM", until: local(2026, 11, 22, 16, 10) },
  ]);
  const plain = parseConversation(rows).items;
  assert.equal(plain.length, 1);
  assert.match(plain[0].text, /^On it\n\nYou've hit your 5-hour limit/);
});

test("Other errors stay as they were", () => {
  const overloaded = { ...limit("3pm"), error: "overloaded" };
  assert.equal(parseConversation(lines(overloaded), options).items[0].role, "agent");
  const other = ran("3:00 PM");
  other.payload.error.codex_error_info = "other";
  assert.deepEqual(parseCodex(lines(other), options).items, []);
});

test("The Codex tail keeps the usage stop record", async () => {
  const { codexTail } = await import("../../../../shared/choir/codex.js");
  const { execFileSync } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const file = temporary("chorale-stop") + "/rollout.jsonl";
  writeFileSync(file, lines(ran("4:23 PM")) + "\n");
  const tail = await codexTail(file, async (command, args) => ({
    code: 0,
    stdout: execFileSync(command, args, { encoding: "utf8" }),
  }));
  assert.equal(parseCodex(tail.text, options).items.at(-1).role, "stop");
});

test("A stop logged just after its own reset minute is not held until tomorrow", () => {
  const reset = new Date(2026, 11, 22, 16, 23).getTime();
  const message = "try again at 4:23 PM.";
  assert.equal(readStop(message, reset + 61000).until, reset);
  assert.equal(readStop(message, reset + 9 * 60000).until, reset);
  assert.equal(readStop(message, reset + 3600000).until, new Date(2026, 11, 23, 16, 23).getTime());
});

function watched(answers) {
  const reads = [];
  let changes = 0;
  const inner = stopWatch({
    read: async (agent) => {
      reads.push(agent.address);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next instanceof Error) throw next;
      return next;
    },
    now: () => at,
  });
  const cx = { sleep: async () => {}, notify: () => changes++ };
  const watch = { at: inner.at, see: (agents) => inner.see(agents, (task) => task(cx)) };
  const settle = () => new Promise((done) => setImmediate(done));
  return { watch, reads, settle, changes: () => changes };
}
const agent = (status, since = 1, address = "t1") => ({ address, app: "codex", status, since });

test("A stop is read once per ended turn, whether or not Cami was looking", async () => {
  for (const status of ["blocked", "done", "idle"]) {
    const { watch, reads, settle, changes } = watched([[stop()]]);
    for (let i = 0; i < 5; i++) watch.see([agent(status)]);
    await settle();
    watch.see([agent("idle")]);
    await settle();
    assert.deepEqual(reads, ["t1"]);
    // Once when it is found, and once when the reset passes.
    assert.equal(changes(), 2);
    assert.equal(watch.at("t1").when, "2:01 PM");
  }
});

test("A read that fails or comes too early is tried once more", async () => {
  for (const early of [Error("unreadable"), null, []]) {
    const { watch, reads, settle } = watched([early, [stop()]]);
    watch.see([agent("blocked")]);
    await settle();
    assert.equal(reads.length, 2);
    assert.ok(watch.at("t1"));
  }
  const { watch, reads, settle } = watched([[]]);
  watch.see([agent("done")]);
  await settle();
  watch.see([agent("done")]);
  await settle();
  assert.equal(reads.length, 2);
  assert.equal(watch.at("t1"), null);
});

test("Working again, a new prompt or leaving clears what was read", async () => {
  const { watch, reads, settle } = watched([[stop()], [{ role: "steps", steps: [] }]]);
  watch.see([agent("blocked", 1)]);
  await settle();
  assert.ok(watch.at("t1"));
  watch.see([agent("working", 2)]);
  assert.equal(watch.at("t1"), null);
  watch.see([agent("blocked", 3)]);
  assert.equal(watch.at("t1"), null);
  await settle();
  assert.equal(watch.at("t1"), null);
  assert.ok(reads.length > 1);
  watch.see([]);
  assert.equal(watch.at("t1"), null);
});
