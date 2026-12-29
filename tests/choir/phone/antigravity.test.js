import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { agentDirectory } from "../../../scripts/phone/agents.js";

const home = homedir();
const core = `${home}/.local/bin/herdr-core`;
const mine = "11111111-2222-4333-8444-555555555555";
const other = mine.replace(/5$/, "6");
const lock = (id, base = home) => `${base}/.gemini/antigravity-cli/presence/${id}.lock`;
const transcript = (id) =>
  `${home}/.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript_full.jsonl`;

const at = "2026-12-23T18:00:00Z";
const you = (step_index, text) => ({
  step_index, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: at,
  content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>`,
});
const reply = (step_index, content, tool_calls = []) => ({
  step_index, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: at, content, tool_calls,
});
const result = (step_index, content) => ({
  step_index, source: "MODEL", type: "GENERIC", status: "DONE", created_at: at, content,
});
const hello = [
  you(0, "Hello Alto"),
  { step_index: 1, source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content: "house rules" },
  reply(2, "", [{ name: "run_command", args: { CommandLine: "secret" } }]),
  result(3, "secret result"),
  reply(4, "Hello Cami"),
];

// Terminal t7 runs a pretend Antigravity singer. The files it has open are `open`.
async function stage({ rows = { [mine]: hello }, open = [lock(mine)], state = "idle", singers, screen, ...config } = {}, act) {
  const folder = await mkdtemp(join(tmpdir(), "chorale-agy-"));
  const world = {
    rows, open, screen, lsof: 0, calls: [],
    record: {
      state: "live", created_ms: 7000,
      foreground: { pid: 70, argv: ["agy"] },
      status: { app: "antigravity", state },
    },
  };
  const run = async (command, args) => {
    world.calls.push([command, ...args]);
    const ok = (stdout = "") => ({ code: 0, stdout });
    if (command === core && args[0] === "ls")
      return ok(JSON.stringify({ terminals: [{ address: "t7", agent: "antigravity", status: state, state: "live" }] }));
    if (command === core && args[0] === "get") return ok(JSON.stringify(world.record));
    if (command === core && args[0] === "read") return ok(JSON.stringify({ text: world.screen }));
    if (command === core && args[0] === "send") return ok();
    if (command === core && args[0] === "keys") {
      world.record.status.state = "working";
      return ok("{}");
    }
    if (command === "/usr/sbin/lsof") {
      assert.equal(args[args.indexOf("-p") + 1], String(world.record.foreground.pid));
      return { code: world.lsof, stdout: ["p70", ...world.open.map((path) => "n" + path)].join("\n") };
    }
    const id = Object.keys(world.rows).find((id) => args.includes(transcript(id)));
    if (command === "/usr/bin/stat") return id ? ok("100") : { code: 1, stdout: "" };
    if (command === "/usr/bin/perl" && id) {
      const file = join(folder, id);
      await writeFile(file, world.rows[id].map((row) => JSON.stringify(row) + "\n").join(""));
      const real = args.map((arg) => (arg === transcript(id) ? file : arg));
      return { code: 0, ...(await promisify(execFile)(command, real, { maxBuffer: 1e7 })) };
    }
    return { code: 1, stdout: "" };
  };
  const directory = agentDirectory({ run, readText: async () => { throw Error("missing"); }, pinned: null, sendEnabled: true, singers, ...config });
  world.sends = () => world.calls.filter((c) => c[1] === "send").map((c) => c.slice(1));
  try {
    await act({ world, directory, source: await directory.open("t7") });
  } finally {
    await rm(folder, { recursive: true });
  }
}
const prompt = readFileSync(new URL("../../fixtures/prompts/agy-bash.txt", import.meta.url), "utf8");
const words = ({ turns }) => turns.map(({ by, text }) => [by, text]);

test("An Antigravity singer's conversation shows on the phone, without tool data", () =>
  stage({}, async ({ source }) => {
    const seen = await source.read();
    assert.equal(seen.transcript, true);
    assert.deepEqual(words(seen), [["Cami", "Hello Alto"], ["Antigravity", "Hello Cami"]]);
    assert.ok(!JSON.stringify(seen).includes("secret"));
  }));

test("The phone shows no Antigravity conversation unless exactly one is certain", async () => {
  for (const options of [
    { open: [] },
    { open: [lock(mine), lock(other)], rows: { [mine]: hello, [other]: hello } },
    { open: [lock(mine, "/Users/someone-else")] },
    { open: [lock("not-a-conversation")] },
    { rows: {} },
  ])
    await stage(options, async ({ source, world }) => {
      const seen = await source.read();
      assert.deepEqual([seen.transcript, seen.turns, seen.canSend], [false, [], false]);
      await assert.rejects(source.send("hi", [], null));
      assert.deepEqual(world.sends(), []);
    });
  // One lock can be listed once for each descriptor that holds it.
  await stage({ open: [lock(mine), lock(mine)] }, async ({ source }) =>
    assert.equal((await source.read()).transcript, true));
});

test("A changed Antigravity conversation or process stops reading", async () => {
  for (const change of [
    (w) => (w.open = [lock(other)]),
    (w) => (w.open = []),
    (w) => w.open.push(lock(other)),
    (w) => (w.lsof = 1),
    (w) => (w.record.foreground.pid = 71),
    (w) => (w.record.created_ms = 7001),
    (w) => (w.record.status.app = "codex"),
  ])
    await stage({ rows: { [mine]: hello, [other]: hello } }, async ({ source, world, directory }) => {
      const { draftKey } = await source.read();
      world.calls.length = 0;
      change(world);
      await assert.rejects(source.read(), /session changed/);
      await assert.rejects(source.send("hi", [], draftKey));
      assert.ok(world.calls.every(([command]) => command !== "/usr/bin/perl"));
      const now = await directory.open("t7");
      await assert.rejects(now.send("hi", [], draftKey));
      assert.deepEqual(world.sends(), []);
    });
});

test("Notes in an Antigravity conversation keep their sender, and not a later singer's name", async () => {
  const rows = { [mine]: [you(0, 'Before\n<hc from="t8 altos">Ready</hc>'), you(1, "<hc>t8 exited (exit 0)</hc>")] };
  const seated = (since) => () => ({ seats: { t8: { name: "Wren", since } } });
  for (const [since, by] of [[Date.parse(at) - 1000, "Wren"], [Date.parse(at) + 1000, "altos"]])
    await stage({ rows, singers: seated(since) }, async ({ source }) =>
      assert.deepEqual((await source.read()).turns, [
        { id: "USER_INPUT 0/0", by: "Cami", text: "Before" },
        { id: "USER_INPUT 0/1", by, note: true, text: "Ready" },
      ]));
});

test("Long tool results don't push an Antigravity conversation off the phone", async () => {
  const rows = [you(0, "First words")];
  for (let i = 1; i < 30; i += 2)
    rows.push(reply(i, "", [{ name: "run_command", args: {} }]), result(i + 1, "x".repeat(200000)));
  rows.push(reply(31, "Last words"));
  await stage({ rows: { [mine]: rows } }, async ({ source }) =>
    assert.deepEqual(words(await source.read()), [["Cami", "First words"], ["Antigravity", "Last words"]]));
});

test("Large files an Antigravity singer writes don't push words off the phone, or take a reply with them", async () => {
  const lines = (n) => 'say "hi" [{\n'.repeat(n);
  const write = (big) => ({ name: "write_to_file", args: { TargetFile: "/a/b.md", CodeContent: big, more: [{ tool_calls: [big] }] } });
  const long = 'Words with "tool_calls":[ in them. '.repeat(400).trim();
  const rows = [you(0, "First words")];
  for (let i = 1; i < 12; i++) rows.push(reply(i, "", [write(lines(4000)), write("short")]));
  rows.push({ ...reply(12, "", [write(lines(45000))]), thinking: lines(45000), content: long });
  await stage({ rows: { [mine]: rows } }, async ({ source }) =>
    assert.deepEqual(words(await source.read()), [["Cami", "First words"], ["Antigravity", long]]));
});

test("Requests from an Antigravity singer can still be answered from the phone", () =>
  stage({ state: "blocked", approvals: true, screen: prompt }, async ({ source, world }) => {
    const { request, readOnly, canSend } = await source.read();
    assert.deepEqual([readOnly, canSend, request.choices.length > 1], [true, false, true]);
    assert.equal(await source.answer(request.id, 0), "moved");
    assert.equal(world.calls.filter(([, act]) => act === "keys").length, 1);
    assert.deepEqual(world.sends(), []);
  }));

test("The phone never sends to an Antigravity singer, whatever the settings allow", async () => {
  for (const options of [
    {}, { state: "done" }, { state: "error" }, { allow: ["antigravity", "t7"] },
    { state: "working", sendWhileWorking: true },
  ])
    await stage(options, async ({ source, world }) => {
      const seen = await source.read();
      assert.deepEqual([seen.transcript, seen.readOnly, seen.canSend, seen.canSendAnyway], [true, true, false, undefined]);
      for (const [images, more] of [[[], {}], [["data:image/jpeg;base64,/9j/2Q=="], {}], [[], { anyway: true }]])
        await assert.rejects(source.send("hi", images, seen.draftKey, more), { status: 403, message: /read-only/ });
      assert.ok(world.calls.every(([command, first]) => first !== "send" && first !== "file"));
    });
});
