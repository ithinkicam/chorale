import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { changes, stage, uuid } from "./stage.js";

const refused = (words) => (error) => error.status === 409 && words.test(error.why);
async function released(t, options) {
  const all = await stage(t, options);
  await all.ready();
  await all.release();
  return all;
}

test("A singer goes home once they signal and their lead agrees, and nothing closes", async (t) => {
  const { world, home, ready, release, wren, act } = await stage(t);
  assert.deepEqual((await home.view()).singers, [], "Resting is not a signal");
  await ready();
  assert.equal((await wren()).state, "waiting");
  await assert.rejects(act("home"), refused(/both signalled and been released/));
  await release();
  const { state, address, lead } = await wren();
  assert.deepEqual({ state, address, lead }, { state: "ready", address: "t2", lead: "June" });
  await act("home");
  assert.equal((await wren()).state, "home");
  assert.equal((await wren()).where, "Songs / 2 (t2)");
  delete world.records.t2.where;
  assert.equal((await wren()).where, "t2", "An address is enough to find it");
  assert.deepEqual(changes(world), [], "Nothing was typed, started or closed");
});

test("Calling someone back whose terminal is open starts nothing", async (t) => {
  const { world, home, wren, act } = await released(t);
  await act("home");
  await act("stay");
  assert.equal(await wren(), undefined);
  assert.deepEqual(changes(world), []);
  assert.deepEqual((await home.view()).singers, []);
});

const stays = {
  "a message waits on the phone's list": [({ world }) => world.queued.add("t2"), /message is waiting/],
  "someone wrote since the release": [({ write }) => write("One more thing"), /written to them/],
  "another singer wrote since the release": [({ write }) => write('<hc from="t3">One more thing</hc>'), /written to them/],
  "a helper is running": [({ world }) => (world.records.t3.parent = "t2"), /helper/],
  "the terminal holds another conversation": [({ world }) => (world.sessions = { 20: uuid(8) }), /which conversation/],
  "the process isn't the one on record": [({ world }) => (world.records.t2.foreground.pid = 77), /which conversation/],
  "they are working": [({ world }) => (world.records.t2.status.state = "working"), /busy/],
  "they wait for permission": [({ world }) => (world.records.t2.status.state = "blocked"), /busy/],
  "they stopped on an error": [({ world }) => (world.records.t2.status.state = "error"), /busy/],
  "the handoff changed": [({ handoff }) => fs.writeFile(handoff, "Not done"), /handoff changed/],
  "someone waits for their release": [({ ready }) => ready(3, "Wren"), /still waiting/],
};
for (const [when, [spoil, why]] of Object.entries(stays))
  test("A released singer stays when " + when, async (t) => {
    const all = await released(t);
    await spoil(all);
    await assert.rejects(all.act("home"), refused(why));
    assert.ok(!(await all.files()).some((name) => name.includes("home")) && (await all.wren()).state !== "home");
  });

test("Words before the release don't hold a singer here", async (t) => {
  const all = await stage(t);
  await all.ready();
  all.write("Thank you. One last look, please.");
  await all.release();
  await all.act("home");
  assert.equal((await all.wren()).state, "home");
});

test("A transcript that can't be read to the release keeps them here", async (t) => {
  const all = await released(t);
  all.world.cut = true;
  all.write("Still here", "assistant");
  const whole = all.world.words[uuid(2)];
  all.world.words[uuid(2)] = whole.slice(-1);
  await assert.rejects(all.act("home"), refused(/written to them/));
  all.world.words[uuid(2)] = whole;
  await all.act("home");
});

test("A change between the first look and the last keeps them here", async (t) => {
  for (const change of [
    (r) => r.turn++,
    (r) => (r.created_ms = 9),
    (r) => (r.foreground = { ...r.foreground, pid: 99 }),
    (r) => (r.status = { ...r.status, state: "working" }),
  ]) {
    const all = await released(t);
    let looks = 0;
    all.world.meddle = (file, [verb]) => void (verb === "get" && ++looks === 2 && change(all.world.records.t2));
    await assert.rejects(all.act("home"), refused(/changed just now/));
  }
});

test("Work after going home puts them back on the list", async (t) => {
  const { world, wren, act } = await released(t);
  await act("home");
  world.records.t2.status.state = "working";
  assert.equal(await wren(), undefined);
  Object.assign(world.records.t2, { turn: 5, status: { app: "claude-code", state: "done" } });
  assert.equal(await wren(), undefined, "The old release doesn't cover the new turn");
});

test("An old button does nothing", async (t) => {
  const { home, wren, act, ready } = await released(t);
  const { id } = await wren();
  await act("stay");
  await assert.rejects(home.act(id, "home"), refused(/already changed/));
  await ready();
  assert.notEqual((await wren()).id, id);
  await assert.rejects(home.act(id, "home"), refused(/already changed/));
});

test("Two presses at once send them home once", async (t) => {
  const { home, wren, files } = await released(t);
  const { id } = await wren();
  const before = (await files()).length;
  await Promise.all([home.act(id, "home"), home.act(id, "home")]);
  assert.equal((await files()).length, before + 1);
});

test("June is left out, and so is everyone when the records can't be read", async (t) => {
  const { home, wren, world } = await released(t, { june: uuid(2) });
  assert.equal(await wren(), undefined);
  world.unread = true;
  await assert.rejects(home.view());
});
