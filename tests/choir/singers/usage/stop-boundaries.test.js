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

process.env.TZ = "America/New_York";
const zone = "America/New_York";
const local = (...parts) => new Date(...parts).getTime();
const at = local(2026, 11, 22, 14, 0);
const isoAt = new Date(at).toISOString();
const parseWithZone = { readStop: (message, when) => readStop(message, when, zone) };
const jsonl = (...rows) => rows.map(JSON.stringify).join("\n");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeWatch(readImpl, clock = () => at) {
  const sleeps = [];
  let notifications = 0;
  const inner = stopWatch({ read: readImpl, now: clock });
  const cx = {
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    notify: () => {
      notifications++;
    },
  };
  const see = (agents) => inner.see(agents, (task) => task(cx));
  const flush = () => new Promise((done) => setImmediate(done));
  return {
    at: inner.at,
    see,
    flush,
    sleeps,
    notifications: () => notifications,
  };
}

const makeStop = (until, when = "4:00 PM") => ({ role: "stop", when, until });
const codexError = (info, message) => ({
  timestamp: isoAt,
  type: "event_msg",
  payload: {
    type: "task_complete",
    error: { message, codex_error_info: info },
  },
});
const claudeError = (error, text) => ({
  timestamp: isoAt,
  type: "assistant",
  isApiErrorMessage: true,
  error,
  message: { content: [{ type: "text", text }] },
});

test("Precise reset grace boundary flips at exactly ten minutes past the minute", () => {
  const reset = local(2026, 11, 22, 16, 23);
  const message = "try again at 4:23 PM.";
  assert.equal(readStop(message, reset + 600000, zone).until, reset);
  assert.equal(readStop(message, reset + 600001, zone).until, local(2026, 11, 23, 16, 23));
});

test("Year rollover, explicit past year, noon, and alternate time formats resolve precisely", () => {
  const dec30 = local(2026, 11, 30, 12, 0);
  assert.deepEqual(readStop("resets Jan 2, 9:00 AM", dec30, zone), {
    when: "Jan 2, 9:00 AM",
    until: local(2027, 0, 2, 9, 0),
  });
  const explicitPast = readStop("resets Dec 20, 2025 9:00 AM", at, zone);
  assert.equal(explicitPast.until, local(2025, 11, 20, 9, 0));
  assert.equal(stopped([makeStop(explicitPast.until, explicitPast.when)], at), null);
  assert.equal(readStop("resets 12:00 PM", local(2026, 11, 22, 10, 0), zone).until, local(2026, 11, 22, 12, 0));
  assert.equal(readStop("resets at 1:30p.m.", at, zone).until, local(2026, 11, 23, 13, 30));
  assert.equal(readStop("resets 4pm", at, zone).until, local(2026, 11, 22, 16, 0));
  assert.deepEqual(readStop("resets 0:10pm", at, zone), { when: null, until: null });
});

test("Millisecond boundary releases stopped, held, and stopText exactly at reset time", () => {
  const reset = at + 5000;
  const item = makeStop(reset, "2:00 PM");
  assert.equal(stopped([item], reset - 1), item);
  assert.equal(held(item, reset - 1), true);
  assert.equal(stopText("Sola", "codex", item, reset - 1), "Sola is out of Codex usage. Try again at 2:00 PM.");
  assert.equal(stopped([item], reset), null);
  assert.equal(held(item, reset), false);
  assert.equal(stopText("Sola", "codex", item, reset), "Sola ran out of Codex usage. You can send again.");
});

test("stopWatch sleeps for exact remaining time and skips sleeping for elapsed resets", async () => {
  const future = makeWatch(async () => [makeStop(at + 12345, "2:00 PM")]);
  future.see([{ address: "t1", app: "codex", status: "done", since: 1 }]);
  await future.flush();
  assert.deepEqual(future.sleeps, [12345]);
  assert.equal(future.notifications(), 2);

  const past = makeWatch(async () => [makeStop(at - 1, "1:59 PM")]);
  past.see([{ address: "t1", app: "codex", status: "done", since: 1 }]);
  await past.flush();
  assert.deepEqual(past.sleeps, []);
  assert.equal(past.notifications(), 1);
});

test("Missing reset, non-finite timestamp, or unavailable zone keeps human wording without blocking sends", async () => {
  assert.deepEqual(readStop("resets 4:10pm", Infinity, zone), { when: "4:10 PM", until: null });
  assert.deepEqual(readStop("resets 4:10pm", -Infinity, zone), { when: "4:10 PM", until: null });
  assert.deepEqual(readStop("resets 4:10pm (America/New_York)", at, null), {
    when: "4:10 PM (America/New_York)",
    until: null,
  });

  const unknownStop = makeStop(null, "4:10 PM (Europe/London)");
  assert.equal(stopped([unknownStop], at + 86400000), unknownStop);
  assert.equal(held(unknownStop, at), false);
  assert.equal(
    stopText("Wren", "claude-code", unknownStop, at + 86400000),
    "Wren is out of Claude Code usage. Try again at 4:10 PM (Europe/London).",
  );

  const watch = makeWatch(async () => [unknownStop]);
  watch.see([{ address: "t1", app: "claude-code", status: "blocked", since: 1 }]);
  await watch.flush();
  assert.deepEqual(watch.sleeps, []);
  assert.equal(watch.notifications(), 1);
});

test("New turn clears a stale stop even without an intermediate working poll", async () => {
  const replies = [[makeStop(at + 60000, "2:01 PM")], [{ role: "agent", text: "Done." }]];
  const watch = makeWatch(async () => replies.shift());
  watch.see([{ address: "t1", app: "codex", status: "done", since: 1 }]);
  await watch.flush();
  assert.ok(watch.at("t1"));

  watch.see([{ address: "t1", app: "codex", status: "done", since: 2 }]);
  assert.equal(watch.at("t1"), null);
  await watch.flush();
  assert.equal(watch.at("t1"), null);
});

test("Late-resolving stale reads are discarded after work resumes or agent leaves", async () => {
  const firstRead = deferred();
  const secondRead = deferred();
  let calls = 0;
  const watch = makeWatch(async () => (++calls === 1 ? firstRead.promise : secondRead.promise));

  watch.see([{ address: "t1", app: "codex", status: "blocked", since: 1 }]);
  watch.see([{ address: "t1", app: "codex", status: "working", since: 2 }]);
  firstRead.resolve([makeStop(at + 60000)]);
  await watch.flush();
  assert.equal(watch.at("t1"), null);
  assert.equal(watch.notifications(), 0);

  watch.see([{ address: "t1", app: "codex", status: "done", since: 3 }]);
  watch.see([]);
  secondRead.resolve([makeStop(at + 60000)]);
  await watch.flush();
  assert.equal(watch.at("t1"), null);
  assert.equal(watch.notifications(), 0);
});

test("Historical stopText omits send-again wording after the reset passes", () => {
  assert.equal(
    stopText("June", "codex", makeStop(at - 1, "1:59 PM"), at, false),
    "June ran out of Codex usage.",
  );
});

test("Ordinary provider errors and quoted messages with reset text are not treated as usage blocks", () => {
  for (const kind of ["overloaded", "authentication_error", "server_error", "invalid_request_error", undefined]) {
    const parsed = parseConversation(
      jsonl(claudeError(kind, "Temporary issue · resets 4:00pm (America/New_York)")),
      parseWithZone,
    );
    assert.equal(lastStop(parsed.items), null);
  }

  for (const info of ["context_length_exceeded", "server_error", "rate_limit", null, undefined]) {
    const parsed = parseCodex(
      jsonl(codexError(info, "Something failed. Try again at 4:00 PM.")),
      parseWithZone,
    );
    assert.equal(lastStop(parsed.items), null);
  }

  const quotedClaude = parseConversation(
    jsonl({ type: "assistant", message: { content: [{ type: "text", text: "You've hit your 5-hour limit · resets 4:00pm" }] } }),
    parseWithZone,
  );
  assert.equal(lastStop(quotedClaude.items), null);

  const quotedCodex = parseCodex(
    jsonl({ type: "event_msg", payload: { type: "agent_message", message: "try again at 4:00 PM" } }),
    parseWithZone,
  );
  assert.equal(lastStop(quotedCodex.items), null);
});

test("Real usage blocks without a parseable reset still register as stops without holding sends", () => {
  const codexParsed = parseCodex(jsonl(codexError("usage_limit_exceeded", "Quota exhausted.")), parseWithZone);
  const codexStop = stopped(codexParsed.items, at);
  assert.deepEqual(codexStop, { role: "stop", when: null, until: null });
  assert.equal(held(codexStop, at), false);

  const claudeParsed = parseConversation(jsonl(claudeError("rate_limit", "Limit reached.")), parseWithZone);
  const claudeStop = stopped(claudeParsed.items, at);
  assert.deepEqual(claudeStop, { role: "stop", when: null, until: null });
  assert.equal(held(claudeStop, at), false);
});

test("Two singers on different providers keep isolated stops and provider labels", async () => {
  const codexStop = makeStop(at + 180000, "2:03 PM");
  const claudeStop = makeStop(null, "4:10 PM (Europe/London)");
  const transcripts = new Map([
    ["t1", [codexStop]],
    ["t2", [claudeStop]],
  ]);
  const watch = makeWatch(async (agent) => transcripts.get(agent.address));
  const codexSinger = { address: "t1", app: "codex", status: "blocked", since: 10 };
  const claudeSinger = { address: "t2", app: "claude-code", status: "blocked", since: 10 };

  watch.see([codexSinger, claudeSinger]);
  await watch.flush();
  assert.deepEqual(watch.at("t1"), codexStop);
  assert.deepEqual(watch.at("t2"), claudeStop);
  assert.equal(stopText("Kit", "codex", watch.at("t1"), at), "Kit is out of Codex usage. Try again at 2:03 PM.");
  assert.equal(
    stopText("Wren", "claude-code", watch.at("t2"), at),
    "Wren is out of Claude Code usage. Try again at 4:10 PM (Europe/London).",
  );
  assert.equal(stopText("Helium", "gemini", makeStop(null, null), at), "Helium is out of usage.");

  // Resuming or dropping the Codex singer leaves the Claude Code singer intact.
  watch.see([{ ...codexSinger, status: "working", since: 11 }, claudeSinger]);
  await watch.flush();
  assert.equal(watch.at("t1"), null);
  assert.deepEqual(watch.at("t2"), claudeStop);

  watch.see([claudeSinger]);
  await watch.flush();
  assert.deepEqual(watch.at("t2"), claudeStop);

  // Reassigning the same address to a different provider with the same `since` forces a re-read.
  transcripts.set("t2", [{ role: "agent", text: "Switched provider." }]);
  watch.see([{ address: "t2", app: "codex", status: "done", since: 10 }]);
  assert.equal(watch.at("t2"), null);
  await watch.flush();
  assert.equal(watch.at("t2"), null);
});

test("A date that isn't in the calendar, or a stop with no time, never holds a message", () => {
  for (const words of ["Apr 31, 4:00 PM", "Feb 30, 2027 4:00 PM", "Feb 29, 2027 4:00 PM", "Dec 0, 4:00 PM", "Dec 32, 4:00 PM"])
    assert.deepEqual(readStop("resets " + words, at, zone), { when: null, until: null }, words);
  assert.equal(readStop("resets Feb 29, 2028 4:00 PM", at, zone).when, "Feb 29, 4:00 PM");
  assert.equal(held({ role: "stop", when: null }, at), false);
  assert.equal(stopped([{ role: "stop", when: null }], at).role, "stop");
});
