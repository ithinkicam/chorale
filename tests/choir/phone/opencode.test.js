import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { agentDirectory } from "../../../scripts/phone/agents.js";
import { readRequest } from "../../../scripts/phone/requests.js";
import { conversationEvents } from "../../../shared/conversation/events.js";
import { newestWords } from "../../../shared/conversation/programs/opencode-records.js";

const core = homedir() + "/.local/bin/herdr-core";
const screen = (name) => readFileSync(new URL(`../../fixtures/prompts/opencode-${name}.txt`, import.meta.url), "utf8");
const id = (n) => "msg_" + String(n).padStart(24, "0");
const said = (text) => ({ type: "text", text });
const hello = [
  ["user", { text: "Hello Lyra" }],
  ["assistant", {}, [{ type: "reasoning", text: "secret thought" }, { type: "tool", name: "read", state: { status: "completed", input: { path: "/tmp/songs.md" }, content: [{ text: "secret result" }] } }]],
  ["assistant", {}, [said("Hello Cami")]],
  ["user", { text: '<hc from="t9 fern">Tea is ready</hc>' }],
  ["idle", {}],
];

function stage(t, { chats = { ses_a: hello }, name = "lyra", state = "idle", files, cwd = "/home/lyra", holders = [72], prompt, ...config } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "chorale-opencode-"));
  t.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, "opencode"));
  const path = join(folder, "opencode", "opencode.db");
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("create table session_v2 (id text, parent_id text, directory text, time_updated integer); create table session_message (id text, session_id text, type text, seq integer, time_created integer, data text); create table session_part (message_id text, ordinal integer, type text, data text)");
  let n = 0;
  const add = (session, [type, data, parts = []]) => {
    const message = id(++n);
    db.prepare("insert into session_message values (?, ?, ?, ?, ?, ?)").run(message, session, type, n, 1000 * n, JSON.stringify(data));
    parts.forEach((part, i) => db.prepare("insert into session_part values (?, ?, ?, ?)").run(message, i, part.type, JSON.stringify(part)));
    db.prepare("update session_v2 set time_updated = ? where id = ?").run(1000 * n, session);
  };
  const begin = (session, rows, parent = null, folder = "/home/lyra") => {
    db.prepare("insert into session_v2 values (?, ?, ?, 0)").run(session, parent, folder);
    rows.forEach((row) => add(session, row));
  };
  Object.entries(chats).forEach(([session, rows]) => begin(session, rows));
  const world = {
    add, begin, calls: [], files: files ?? [path, path + "-wal"],
    record: { state: "live", created_ms: 7000, foreground: { pid: 70, argv: ["lyra"] }, status: { app: "opencode", state, ...(prompt && { kind: "permission", msg: "Permission needs input" }) } },
  };
  const run = async (command, args) => {
    world.calls.push([command, ...args]);
    const ok = (stdout = "") => ({ code: 0, stdout });
    if (command === "/bin/ps") return ok("  70     1\n  71    70\n  72    71\n  99     1\n");
    if (command === "/usr/sbin/lsof") {
      if (args.at(-2) === "--") return ok(holders.map((held) => "p" + held).join("\n"));
      assert.equal(args[args.indexOf("-p") + 1], "70,71,72");
      return ok(["p72", "fcwd", "n" + cwd, ...world.files.flatMap((f) => ["f9", "n" + f])].join("\n"));
    }
    if (command !== core) return { code: 1, stdout: "" };
    if (args[0] === "ls") return ok(JSON.stringify({ terminals: [{ address: "t7", agent: "opencode", name, status: state, state: "live" }] }));
    if (args[0] === "get") return ok(JSON.stringify(world.record));
    if (args[0] === "read") return ok(JSON.stringify({ text: prompt }));
    if (args[0] === "keys") world.record.status = { app: "opencode", state: "working" };
    return ok("{}");
  };
  world.directory = agentDirectory({ run, readText: async () => { throw Error("missing"); }, pinned: null, sendEnabled: true, approvals: true, ...config });
  world.sent = () => world.calls.filter((c) => c[1] === "send").map((c) => c.slice(1));
  return world;
}
const words = ({ turns }) => turns.map(({ by, text }) => [by, text]);

test("Lyra has a name and a face, and the chat shows without thoughts or tool data", async (t) => {
  const { directory } = stage(t);
  const [listed] = await directory.list();
  assert.equal(listed.name, "Lyra");
  assert.match(listed.face, /-lyra-idle-/);
  const seen = await (await directory.open("t7")).read();
  assert.equal(seen.name, "Lyra");
  assert.equal(seen.profile.terms.pronouns, "she/her");
  assert.match(seen.profile.story.about, /lavender hood/);
  assert.equal((await directory.list({ words: true }))[0].chosen.terms.pronouns, "she/her");
  assert.equal(seen.transcript, true);
  assert.equal(seen.canSend, true);
  assert.deepEqual(words(seen), [["Cami", "Hello Lyra"], ["Lyra", "Hello Cami"], ["fern", "Tea is ready"]]);
  assert.ok(!JSON.stringify(seen).includes("secret"));
  assert.equal(new Set(seen.turns.map((turn) => turn.id)).size, 3);
});

test("Another OpenCode singer isn't taken for Lyra", async (t) => {
  const [listed] = await stage(t, { name: "fern" }).directory.list();
  assert.notEqual(listed.name, "Lyra");
});

test("A message goes to the chat it was written for, and not to a newer one", async (t) => {
  const world = stage(t);
  const source = await world.directory.open("t7");
  const { draftKey } = await source.read();
  await source.send("Good night", [], draftKey);
  assert.deepEqual(world.sent(), [["send", "--if", "idle", "--", "t7", "Good night"]]);
  world.begin("ses_b", [["user", { text: "Somewhere else" }]]);
  await assert.rejects(source.send("Again", [], draftKey), { status: 409 });
  assert.equal(world.sent().length, 1);
});

test("Lyra's chat says whether Cami spoke in a turn, and another singer's note doesn't count", async (t) => {
  const source = await stage(t).directory.open("t7");
  assert.deepEqual(await source.since(1000), { asked: true, cut: false });
  assert.deepEqual(await source.since(1001), { asked: false, cut: false });
});

test("A helper's chat is never shown as the singer's", async (t) => {
  const world = stage(t);
  world.begin("ses_child", [["user", { text: "A helper's errand" }]], "ses_a");
  assert.equal(words(await (await world.directory.open("t7")).read())[0][1], "Hello Lyra");
});

test("No chat is guessed at when none or several files are open", async (t) => {
  for (const files of [[], ["/a/opencode/opencode.db", "/b/opencode/opencode.db"]]) {
    const seen = await (await stage(t, { files }).directory.open("t7")).read();
    assert.equal(seen.transcript, false);
    assert.equal(seen.canSend, false);
  }
});

test("A chat from another folder isn't shown, however new it is", async (t) => {
  const world = stage(t);
  world.begin("ses_far", [["user", { text: "Another project" }]], null, "/home/fern");
  assert.equal(words(await (await world.directory.open("t7")).read())[0][1], "Hello Lyra");
  assert.equal((await (await stage(t, { cwd: "/home/fern" }).directory.open("t7")).read()).transcript, false);
});

test("No chat is guessed at when another program has the same records open", async (t) => {
  const seen = await (await stage(t, { holders: [72, 99] }).directory.open("t7")).read();
  assert.deepEqual([seen.transcript, seen.canSend], [false, false]);
});

test("An open page watches the file OpenCode writes to first", () => {
  assert.equal(newestWords("/home/lyra/opencode/opencode.db"), "/home/lyra/opencode/opencode.db-wal");
  assert.equal(newestWords("/home/wren/chat.jsonl"), "/home/wren/chat.jsonl");
});

test("An approval offers yes once and no, and yes presses only Enter", async (t) => {
  const world = stage(t, { state: "blocked", prompt: screen("edit") });
  const source = await world.directory.open("t7");
  const { request } = await source.read();
  assert.deepEqual(request.choices, ["Allow once", "Reject"]);
  assert.match(request.text, /Edit \/tmp\/choir\/one\.txt[^]*\+ hello/);
  assert.equal(await source.answer(request.id, 0), "moved");
  assert.deepEqual(world.calls.filter((c) => c[1] === "keys"), [[core, "keys", "--json", "t7", "enter"]]);
});

test("Reject presses Escape", async (t) => {
  const world = stage(t, { state: "blocked", prompt: screen("tool") });
  const source = await world.directory.open("t7");
  await source.answer((await source.read()).request.id, 1);
  assert.deepEqual(world.calls.filter((c) => c[1] === "keys").map((c) => c.at(-1)), ["esc"]);
});

const ask = (text) => readRequest({ status: { app: "opencode", kind: "permission", msg: "Permission needs input" } }, text);

test("Nothing can be pressed while Always allow is lit", () => assert.deepEqual(ask(screen("always")).choices, []));

test("A Green Room note is shown in full before it can be allowed", () => {
  const whole = ask(screen("tool"));
  assert.match(whole.text, /note=the lamps are lit/);
  assert.equal(whole.cut, false);
  const lost = ask(screen("tool").split("\n").filter((row) => !row.includes("[note=")).join("\n"));
  assert.equal(lost.cut, true);
});

test("A change that fills the box says there may be more", () => {
  const rows = screen("edit").split("\n");
  const bottom = rows.findIndex((row) => row.includes("Allow once"));
  assert.equal(ask(rows.map((row, i) => (i < bottom && row.trim() === "┃" ? "  ┃  2 + more" : row)).join("\n")).cut, true);
});

const swap = (name, from, to) => {
  const text = screen(name);
  assert.ok(text.includes(from), from);
  return text.replace(from, to);
};

test("A tool's words count only when they are its own, and whole", () => {
  const other = ask(swap("tool", "⠹ choir_post_note [note=the lamps are lit]", "✓ read [path=README.md]"));
  assert.equal(other.cut, true);
  assert.doesNotMatch(other.text, /README/);
  assert.equal(ask(swap("tool", "the lamps are lit]", "the lamps…]")).cut, true);
});

test("A box that isn't recognised can be read but not answered", () => {
  const rows = screen("edit").split("\n");
  const from = rows.findIndex((row) => row.includes("△")), to = rows.findIndex((row) => row.includes("Allow once"));
  const blank = rows.map((row, i) => (i > from && i < to ? "  ┃" : row)).join("\n");
  for (const text of [
    blank,
    swap("always", "This will always allow edit for this project.", "Always allow edit in this workspace?"),
    swap("always", "This will always allow edit for this project.", ""),
    swap("edit", "→ Edit", "→ Something new"),
    swap("tool", "Tool: choir_post_note", "Tool: another_tool"),
    swap("edit", "ctrl+f fullscreen", "ctrl+f smaller"),
    screen("edit") + "\n  a\n  b\n  c\n  d",
  ]) assert.deepEqual([ask(text).choices, ask(text).cut], [[], true], text.trim());
});

test("A long line is shown whole and can be answered, but OpenCode's own words among the changes can't", () => {
  const { text, cut, choices } = ask(screen("wrapped"));
  assert.match(text, /altos were\nlate because[^]*until it was empty\.$/);
  assert.deepEqual([cut, choices.length], [false, 2]);
  const rows = screen("wrapped").split("\n");
  rows.splice(rows.findIndex((row) => row.includes("until it was empty")) + 1, 1, "  ┃  A new warning about always allowing");
  assert.deepEqual(ask(rows.join("\n")).choices, []);
});

test("A narrow terminal's box can be answered, and still not with Always allow lit", () => {
  const { text, cut, choices } = ask(screen("narrow"));
  assert.match(text, /lyra-\ntry\/tools\/two\.txt\n1 \+ hello$/);
  assert.deepEqual([cut, choices.length], [false, 2]);
  assert.deepEqual(ask(swap("narrow", "1 + hello", "This will always allow edit for this project.")).choices, []);
  assert.deepEqual(ask(swap("narrow", "      try/tools", " Always allow try/tools")).choices, []);
  assert.deepEqual(ask(swap("narrow", "ctrl+f fullscreen", "ctrl+f smaller")).choices, []);
});

test("A wrapped lasting permission warning never leaves Enter available beside an edit", () => {
  for (const warning of ["This will always allow edit for this project.", "This will always\n  ┃      allow edit for this project."]) {
    const mixed = swap("narrow", "1 + hello", "1 + hello\n  ┃      " + warning);
    assert.deepEqual(ask(mixed).choices, []);
  }
});

test("A tool's unfinished words aren't finished by another tool's", () => {
  assert.equal(ask(swap("tool", "[note=the lamps are lit]", "[note=the lamps\n     ✓ read [path=a.md]")).cut, true);
});

test("A numbered list in OpenCode's chat never becomes buttons", () => {
  const text = "  ❯ 1. An old question\n    2. A second choice\n\n" + screen("edit").replace("△", "?");
  for (const kind of ["permission", "question", null])
    assert.deepEqual(readRequest({ status: { app: "opencode", kind, msg: "Permission needs input" } }, text).choices, [], kind);
});

test("Events keep who spoke and hide what tools were given", () => {
  const events = conversationEvents({ harness: "opencode", session: "ses_a" });
  const line = (n, rest) => JSON.stringify({ id: id(n), at: n, ...rest }) + "\n";
  const all = events.push(line(1, { type: "user", text: "Hi" }) + line(2, { type: "assistant", parts: [{ type: "tool", name: "read", state: { status: "error", input: { path: "/tmp/a.md" } } }, said("Hello")] }));
  assert.deepEqual(all.filter(({ kind }) => kind === "message").map(({ by, text }) => [by, text]), [["you", "Hi"], ["agent", "Hello"]]);
  assert.ok(!all.some(({ kind }) => kind === "gap"));
});
