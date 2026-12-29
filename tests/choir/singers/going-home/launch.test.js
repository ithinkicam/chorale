import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { wayBack } from "../../../../scripts/phone/answers/home/launch.js";
import { changes, stage, uuid } from "./stage.js";

const refused = (words) => (error) => error.status === 409 && words.test(error.why);
async function gone(t, { argv, ...options } = {}) {
  const all = await stage(t, { callBack: true, ...options });
  if (argv) all.world.records.t2.foreground.argv = argv;
  await all.ready();
  await all.release();
  await all.act("home");
  all.close("t2");
  all.world.calls.length = 0;
  return all;
}

test("Someone whose terminal has closed comes back to the same conversation", async (t) => {
  const { world, wren, act } = await gone(t);
  const { state, canCall, command } = await wren();
  assert.deepEqual({ state, canCall, command }, { state: "away", canCall: true, command: undefined });
  await act("call");
  assert.deepEqual(changes(world), [[
    "herdr-core", "run", "--bg", "--json", "--no-notify", "--no-parent",
    "--name", "back-00000000-0000", "--cwd", world.folder,
    "--label", "herdr.space=space-1", "--label", "chorale.home=" + uuid(2),
    "--", "claude", "--model", "opus", "--resume", uuid(2),
  ]]);
  assert.equal(await wren(), undefined);
});

test("Calling back is off until it is turned on, and then shows how to do it on the Mac", async (t) => {
  for (const callBack of [undefined, false, "true", 1]) {
    const { world, wren, act } = await gone(t, { callBack });
    assert.match((await wren()).command, /claude --resume 0{8}/);
    await assert.rejects(act("call"), refused(/is off/));
    assert.deepEqual(changes(world), []);
  }
});

const refusals = {
  "the conversation is open elsewhere": [({ world }) => (world.sessions = { 30: uuid(2) }), /already open at t3/],
  "a terminal's conversation is unknown": [({ world }) => (world.sessions = { 30: "?" }), /which conversation t3/],
  "one is already on the way": [({ world }) => (world.marked = [{ address: "t8" }]), /already be on their way/],
  "the space has closed": [({ world }) => (world.spaces = []), /space in Herdr/],
  "the space is on another machine": [({ world }) => (world.spaces[0].machine = "mini"), /space in Herdr/],
  "the folder has gone": [({ world }) => fs.rmdir(world.folder), /folder/],
};
for (const [when, [spoil, why]] of Object.entries(refusals))
  test("Nothing starts when " + when, async (t) => {
    const all = await gone(t);
    await spoil(all);
    await assert.rejects(all.act("call"), refused(why));
    assert.deepEqual(changes(all.world), []);
    assert.equal((await all.wren()).state, "away");
  });

test("Someone still in their terminal is never started again", async (t) => {
  const all = await stage(t, { callBack: true });
  await all.ready();
  await assert.rejects(all.act("call"), refused(/haven’t left/));
  await all.release();
  await all.act("home");
  await assert.rejects(all.act("call"), refused(/haven’t left/));
  assert.deepEqual(changes(all.world), []);
});

test("A start that can't be confirmed isn't called a success, and isn't repeated", async (t) => {
  const { world, act, wren } = await gone(t);
  world.meddle = (file, [verb]) => {
    if (verb === "run") throw Error("Timed out");
  };
  await assert.rejects(act("call"), refused(/Can’t confirm/));
  assert.equal((await wren()).state, "away");
  world.marked = [{ address: "t9" }];
  await assert.rejects(act("call"), refused(/already be on their way/));
  assert.equal(changes(world).length, 1);
});

test("Two calls at once start one terminal", async (t) => {
  const { world, home, wren } = await gone(t);
  const { id } = await wren();
  const results = await Promise.allSettled([home.act(id, "call"), home.act(id, "call")]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.equal(changes(world).length, 1);
});

test("Someone started in a mode of their own gets the command for the Mac, not a looser start", async (t) => {
  const { world, wren, act } = await gone(t, { argv: ["claude", "--permission-mode", "default"] });
  const { canCall, command } = await wren();
  assert.equal(canCall, false);
  assert.match(command, /claude --resume/);
  await assert.rejects(act("call"), refused(/only be resumed on the Mac/));
  assert.deepEqual(changes(world), []);
});

test("A program started with limits can't be brought back without them", () => {
  const record = (argv) => ({ labels: { "herdr.space": "s" }, foreground: { argv } });
  const way = (...argv) => wayBack(record(argv), "app", "/work");
  for (const argv of [
    ["claude", "--tools", "Read"],
    ...["plan", "default", "acceptEdits", "auto", "dontAsk", "bypassPermissions"].flatMap((mode) => [
      ["claude", "--permission-mode", mode],
      ["claude", "--permission-mode=" + mode],
    ]),
    ["claude", "--allow-dangerously-skip-permissions"],
    ["codex", "--full-auto"],
    ["codex", "--approve-for-me"],
    ["codex", "-a", "on-request"],
    ["claude", "--disallowedTools=Bash"],
    ["claude", "--model", "--tools"],
    ["codex", "-s", "read-only"],
    ["codex", "-c", "sandbox_mode=read-only"],
    ["agy"],
    ["bash", "-c", "claude"],
  ])
    assert.equal(way(...argv), null, argv.join(" "));
  assert.equal(wayBack({ foreground: { argv: ["claude"] } }, "app", "/work"), null, "No space");
  assert.equal(wayBack(record(["claude"]), "app", "work"), null, "No full path");
  assert.equal(way("claude", "--dangerously-skip-permissions", "--resume", uuid(1), "--model=opus", "Hello").model, "opus");
  assert.equal(way("claude", "--", "--tools").model, null);
  assert.equal(way("codex", "--no-daemon", "--yolo", "resume", uuid(1), "-m", "gpt-5").model, "gpt-5");
});
