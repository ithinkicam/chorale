import { test } from "node:test";
import assert from "node:assert/strict";
import { codexConversation } from "../../../shared/choir/match.js";

const root = "/sessions";
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const file = (n) => `${root}/2026/01/02/rollout-2026-01-02T03-04-05-${id(n)}.jsonl`;
const head = (source) =>
  JSON.stringify({ type: "session_meta", payload: { id: "x", ...source } }) + "\n";
const person = head({ source: "cli", thread_source: "user" });
const helper = head({
  source: { subagent: { thread_spawn: {} } },
  thread_source: "subagent",
});

function machine({ open = [], disk = [], heads = {}, times = {}, fails = [] } = {}) {
  const calls = [];
  const state = { open, disk, heads, times, args: [] };
  const exec = async (command, args) => {
    const name = command.split("/").pop();
    calls.push(name);
    state.args.push([name, ...args]);
    if (fails.includes(name)) return { code: 1, stdout: "" };
    if (name === "lsof")
      return {
        code: 0,
        stdout: "p7\nn/dev/null\n" + state.open.map((n) => `n${file(n)}\n`).join(""),
      };
    if (name === "find")
      return { code: 0, stdout: state.disk.map((n) => file(n) + "\n").join("") };
    const numberOf = (path) => Number(path.slice(-18, -6));
    if (name === "head")
      return { code: 0, stdout: state.heads[numberOf(args.at(-1))] ?? person };
    if (name === "stat")
      return {
        code: 0,
        stdout: args
          .slice(2)
          .map((path) => `${state.times[numberOf(path)]} ${path}\n`)
          .join(""),
      };
    return { code: 1, stdout: "" };
  };
  const ask = (argv = ["codex"]) => codexConversation({ pid: 7, argv, root, exec });
  return { ask, calls, state };
}

test("A Codex agent's transcript is found from the file its process has open", async () => {
  const mac = machine({ open: [2], disk: [1, 2, 3], times: { 1: 5, 2: 1, 3: 9 } });
  assert.deepEqual(await mac.ask(), { path: file(2), session: id(2) });
  mac.state.open = [];
  assert.equal(await mac.ask(), null);
});

test("After a clear the old file answers until the next message opens a second one", async () => {
  const mac = machine({ open: [1], times: { 1: 100.5, 2: 100.7 } });
  assert.deepEqual(await mac.ask(), { path: file(1), session: id(1) });
  assert.deepEqual(mac.calls, ["lsof", "head"]);
  mac.state.open = [1, 2, 2];
  assert.deepEqual(await mac.ask(), { path: file(2), session: id(2) });
});

test("Each open file's head is read once", async () => {
  const mac = machine({ open: [1, 2], times: { 1: 1, 2: 2 } });
  await mac.ask();
  await mac.ask();
  assert.equal(mac.calls.filter((c) => c === "head").length, 2);
});

test("A subagent's newer file never takes the place of the person's", async () => {
  const mac = machine({ open: [1, 3], heads: { 3: helper }, times: { 1: 1, 3: 9 } });
  assert.equal((await mac.ask()).session, id(1));
});

test("A resumed process that clears moves to the new conversation", async () => {
  const argv = ["codex", "resume", id(1)];
  const mac = machine({ open: [1], disk: [1], times: { 1: 1, 2: 2 } });
  assert.equal((await mac.ask(argv)).session, id(1));
  mac.state.open = [1, 2];
  assert.equal((await mac.ask(argv)).session, id(2));
});

test("On the shared server only the resume ID identifies the conversation", async () => {
  const mac = machine({ disk: [4] });
  const argv = ["codex", "--no-daemon", "resume", id(4)];
  assert.deepEqual(await mac.ask(argv), { path: file(4), session: id(4) });
  await mac.ask(argv);
  assert.equal(mac.calls.filter((c) => c === "find").length, 1);
  assert.equal(await mac.ask(["codex"]), null);
});

test("A process holding only subagent files matches nothing without a resume ID", async () => {
  const heads = { 1: helper, 3: helper };
  const mac = machine({ open: [1, 3], heads, disk: [4], times: { 1: 1, 3: 3 } });
  assert.equal(await mac.ask(), null);
  assert.equal((await mac.ask(["codex", "resume", id(4)])).session, id(4));
});

test("A failed command is a failed lookup, not a match on the command line", async () => {
  const argv = ["codex", "resume", id(1)];
  for (const fails of [["lsof"], ["head"], ["stat"]]) {
    const mac = machine({ open: [1, 2], disk: [1], times: { 1: 1, 2: 2 }, fails });
    assert.deepEqual(await mac.ask(argv), { failed: true }, fails[0]);
  }
  const thrown = await codexConversation({
    pid: 7,
    argv,
    root,
    exec: async () => {
      throw Error("lsof");
    },
  });
  assert.deepEqual(thrown, { failed: true });
});

test("A resume ID with no file on disk still names the conversation", async () => {
  const mac = machine();
  assert.deepEqual(await mac.ask(["codex", "resume", id(5)]), {
    path: null,
    session: id(5),
  });
});

test("A head still being written is read again", async () => {
  const mac = machine({ open: [1, 2], heads: { 2: "" }, times: { 1: 1, 2: 2 } });
  assert.equal((await mac.ask()).session, id(1));
  mac.state.heads[2] = person;
  assert.equal((await mac.ask()).session, id(2));
});

test("lsof skips the network name lookups", async () => {
  const mac = machine({ open: [1] });
  await mac.ask();
  assert.deepEqual(mac.state.args[0], ["lsof", "-n", "-P", "-p", "7", "-Fn"]);
});

test("A lone subagent file is refused, and its head is read once", async () => {
  for (const marked of [
    helper,
    head({ source: { subagent: { other: "guardian" } } }),
    head({ thread_source: "guardian_review" }),
  ]) {
    const mac = machine({ open: [1], heads: { 1: marked }, disk: [4] });
    assert.equal(await mac.ask(), null);
    assert.equal((await mac.ask(["codex", "resume", id(4)])).session, id(4));
    assert.equal(mac.calls.filter((c) => c === "head").length, 1);
  }
});

test("A file with no thread_source is a person's", async () => {
  const heads = { 1: head({ source: "vscode" }), 3: helper };
  const alone = machine({ open: [1], heads });
  assert.equal((await alone.ask()).session, id(1));
  const beside = machine({ open: [1, 3], heads, times: { 1: 1, 3: 9 } });
  assert.equal((await beside.ask()).session, id(1));
});
