import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { followJune } from "../../../../scripts/phone/june.js";
import { homeApi } from "../../../../scripts/phone/answers/home/api.js";
import { absent } from "../../../../scripts/phone/answers/home/away.js";
import { changes, stage, uuid } from "./stage.js";

const headers = { host: "chorale.test", "tailscale-user-login": "owner", origin: "https://chorale.test", "content-type": "application/json", "x-chorale": "1" };
const here = (read, unsure = false) => async () => ({ address: null, unsure, source: { read } });
const running = here(async () => ({ name: "June", status: "idle", profile: { command: "SECRET running" } }));

async function gone(t, { june = running, closed = true, ...options } = {}) {
  const all = await stage(t, { callBack: true, ...options });
  await all.ready();
  await all.release();
  await all.act("home");
  if (closed) all.close("t2");
  const away = absent({ home: all.home, june });
  const api = homeApi({ host: "chorale.test", login: "owner", granted: () => true, home: away });
  const post = async (body) => {
    const answer = {};
    const res = { writeHead: (code) => ((answer.code = code), res), end: (text) => ((answer.body = text && JSON.parse(text)), res) };
    await api(Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST", headers }), res);
    return answer;
  };
  return { ...all, away, post };
}

test("Only someone whose terminal has closed is listed, with an ID, a name and a way back", async (t) => {
  const here = await gone(t, { closed: false });
  assert.deepEqual(await here.away.view(), { singers: [], june: { running: true } });
  const { away, wren } = await gone(t);
  assert.deepEqual(await away.view(), { singers: [{ id: (await wren()).id, name: "Wren", canCall: true }], june: { running: true } });
  const off = await gone(t, { callBack: false });
  const [one] = (await off.away.view()).singers;
  assert.deepEqual(one, { id: one.id, name: "Wren", canCall: false, command: `cd '${off.world.folder}' && claude --resume ${uuid(2)}` });
});

test("June's command is given only while June isn't running, and doubt is never called absence", async (t) => {
  const june = (read) => gone(t, { june: here(read) }).then(async ({ away }) => (await away.view()).june);
  assert.deepEqual(await june(async () => ({ running: false, profile: { command: "codex resume made-up", session: "SECRET", earlier: ["SECRET"] } })), { running: false, command: "codex resume made-up" });
  assert.deepEqual(await june(async () => ({ running: false, profile: { command: null } })), { running: false });
  assert.equal(await june(async () => { throw Error("Cannot reach June"); }), null);
});

test("Calling back starts that one conversation once, and no other act is taken", async (t) => {
  const { world, wren, post } = await gone(t);
  const { id } = await wren();
  for (const act of ["home", "stay", "view", "constructor"]) assert.equal((await post({ id, act })).code, 400, act);
  for (const extra of [{ command: "x" }, { name: "Wren" }, { address: "t2" }]) assert.equal((await post({ id, act: "call", ...extra })).code, 400);
  assert.deepEqual(changes(world), []);
  assert.deepEqual(await post({ id, act: "call" }), { code: 200, body: { singers: [], june: { running: true } } });
  assert.equal(changes(world).filter(([, verb]) => verb === "run").length, 1);
  assert.deepEqual((await post({ id, act: "call" })), { code: 409, body: { why: "This has already changed." } });
  assert.equal(changes(world).filter(([, verb]) => verb === "run").length, 1);
});

test("Someone whose terminal is still open isn't called back from here", async (t) => {
  const { world, wren, post } = await gone(t, { closed: false });
  assert.equal((await post({ id: (await wren()).id, act: "call" })).code, 409);
  assert.deepEqual(changes(world), []);
});

test("One call sent several times at once, as a browser may repeat it, starts one conversation", async (t) => {
  const { world, wren, post } = await gone(t);
  const { id } = await wren();
  const answers = await Promise.all(Array.from({ length: 7 }, () => post({ id, act: "call" })));
  assert.deepEqual(answers.map(({ code }) => code).sort(), [200, 409, 409, 409, 409, 409, 409]);
  assert.equal(changes(world).filter(([, verb]) => verb === "run").length, 1);
});

test("June in a terminal nobody can vouch for is never called absent", async (t) => {
  const { world, home, close } = await stage(t);
  const run = async (file, [verb, address]) => ({ code: 0, stdout: JSON.stringify(verb === "ls" ? { terminals: Object.values(world.records) } : world.records[address]) });
  const june = followJune({ pin: { session: uuid(1), address: "t1" }, singers: () => ({ people: world.people, seats: world.seats }), run, read: async () => { throw Error("Nothing to read"); } });
  const now = async () => (await absent({ home, june: june.where }).view()).june;
  world.seats.t1.unsure = true;
  assert.equal(await now(), null);
  close("t1");
  assert.equal((await now()).running, false);
  assert.match((await now()).command, /--resume 0{8}/);
});

test("A singer whose own terminal can't be vouched for is listed in doubt, with no way back", async (t) => {
  for (const callBack of [true, false]) {
    const { world, away } = await gone(t, { closed: false, callBack });
    world.seats.t2.unsure = true;
    const [one] = (await away.view()).singers;
    assert.deepEqual(one, { id: one.id, name: "Wren", canCall: false, unsure: true });
  }
});
