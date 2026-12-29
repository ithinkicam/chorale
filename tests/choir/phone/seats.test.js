import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { savedSingers, singer, faced } from "../../../scripts/phone/seats.js";
import { agentDirectory } from "../../../scripts/phone/agents.js";
import { facesApi, liveApis } from "../../../scripts/phone-api.js";
import { needsYou } from "../../../scripts/phone/alerts/watch.js";
import { faceSvg } from "../../../shared/choir/faces.js";
import { temporary } from "../../tidy/temporary.js";

const core = `${homedir()}/.local/bin/herdr-core`;
const face = {
  skin: 1,
  hair: 2,
  style: 3,
  glasses: false,
  beard: false,
  moustache: false,
};
const saved = {
  seats: {
    t2: { name: "Wren", face, app: "claude-code" },
    t4: { name: "June", face, app: "codex" },
  },
  past: ["Wren", "June"],
};
const listing = {
  terminals: [
    { address: "t2", agent: "claude-code", status: "idle", state: "live" },
    { address: "t3", agent: "codex", status: "done", state: "live" },
    { address: "t4", agent: "codex", status: "working", state: "live" },
    { address: "mini/t5", agent: "codex", status: "idle", state: "live" },
  ],
};
const run = async (command, args) =>
  command === core && args[0] === "ls"
    ? { code: 0, stdout: JSON.stringify(listing) }
    : {
        code: 0,
        stdout: JSON.stringify({ state: "live", status: { state: "idle" } }),
      };

async function home(text) {
  const folder = temporary("chorale-seats");
  if (text !== undefined) await writeFile(join(folder, "shared.json"), text);
  return folder;
}

async function call(api, url, headers = {}, method = "GET") {
  const res = {
    status: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    writeHead(status, extra) {
      this.status = status;
      Object.assign(this.headers, extra);
      return this;
    },
    end(body) {
      this.body = body;
    },
  };
  await api(
    {
      url,
      method,
      headers: {
        host: "test.example",
        "tailscale-user-login": "owner",
        ...headers,
      },
    },
    res,
  );
  return res;
}

test("Seated agents are listed and opened by their own name and face", async () => {
  const folder = await home(
    JSON.stringify({ "chorale-dev.singers": saved }),
  );
  const directory = agentDirectory({
    run,
    singers: () => savedSingers(folder),
  });
  const agents = await directory.list();
  assert.deepEqual(
    agents.map((a) => a.name),
    ["Wren", "Codex", "June", "Codex"],
  );
  assert.match(
    agents[0].face,
    /^api\/faces\/123000-claude-idle-[0-9a-f]{6}\.svg$/,
  );
  assert.equal(agents[1].face, null);
  assert.match(agents[2].face, /-codex-working-/);
  const snapshot = await (await directory.open("t2")).read();
  assert.equal(snapshot.name, "Wren");
  assert.equal(snapshot.face, agents[0].face);
  assert.equal((await (await directory.open("t3")).read()).face, null);
});

test("A broken shared.json still lists agents", async () => {
  for (const text of [
    undefined,
    "",
    "{",
    "null",
    "[]",
    JSON.stringify({ "chorale-dev.seats": { t2: 0 } }),
    JSON.stringify({ "chorale-dev.singers": { seats: { t2: null } } }),
    JSON.stringify({ "chorale-dev.singers": "old" }),
  ]) {
    const folder = await home(text);
    const directory = agentDirectory({
      run,
      singers: () => savedSingers(folder),
    });
    assert.deepEqual(
      (await directory.list()).map((a) => [a.name, a.face]),
      [
        ["Claude Code", null],
        ["Codex", null],
        ["Codex", null],
        ["Codex", null],
      ],
      text,
    );
  }
});

test("The pinned agent stays June and gains a face", async () => {
  const source = faced(
    {
      read: async () => ({
        name: "June",
        app: "codex",
        address: "t4",
        status: "idle",
        draftKey: "k",
      }),
      send: async () => {},
    },
    () => ({ seats: { t4: { ...saved.seats.t4, name: "Rowan" } } }),
  );
  const directory = agentDirectory({
    run,
    pinned: { address: "t4", source },
    singers: () => ({ seats: { t4: { ...saved.seats.t4, name: "Rowan" } } }),
  });
  const listed = (await directory.list()).find((a) => a.address === "t4");
  assert.equal(listed.name, "June");
  const apis = liveApis({
    host: "test.example",
    login: "owner",
    source,
    directory,
  });
  for (const [api, url] of [
    [apis.june, "/api/june"],
    [apis.agents, "/api/agents/t4"],
  ]) {
    const snapshot = JSON.parse((await call(api, url)).body);
    assert.equal(snapshot.name, "June");
    assert.match(snapshot.face, /^api\/faces\/123000-codex-idle-/);
    assert.equal(snapshot.draftKey, "k");
  }
});

test("A face route draws only a valid id for the owner", async () => {
  const api = facesApi({ host: "test.example", login: "owner" });
  const id = "123000-claude-idle-5f8f5a";
  for (const url of [`/api/faces/${id}.svg`, `/chorale/api/faces/${id}.svg`]) {
    const res = await call(api, url);
    assert.equal(res.status, 200);
    assert.equal(res.headers["Content-Type"], "image/svg+xml");
    assert.match(res.headers["Cache-Control"], /^private, max-age=\d{7,}/);
    assert.equal(res.body, faceSvg(id));
  }
  for (const url of [
    "/api/faces/..%2Fshared.json.svg",
    "/api/faces/../shared.svg",
    `/api/faces/${id}/x.svg`,
    `/api/faces/${id}.svg/x`,
    `/api/faces/${id}-x.svg`,
    `/api/faces/${id}`,
    "/api/faces/",
  ])
    assert.equal((await call(api, url)).status, 404, url);
  const url = `/api/faces/${id}.svg`;
  assert.equal(
    (await call(api, url, { "tailscale-user-login": "x" })).status,
    403,
  );
  assert.equal(
    (await call(api, url, { "sec-fetch-site": "cross-site" })).status,
    403,
  );
  assert.equal((await call(api, url, {}, "POST")).status, 403);
});

test("A notification uses the agent's seated name", () => {
  const take = needsYou(
    { t4: "June" },
    () => 0,
    0,
    (address, app) =>
      singer(saved, { address, app })?.name,
  );
  const blocked = (terminal, app) =>
    take(
      JSON.stringify({
        method: "event",
        params: {
          type: "status",
          terminal,
          data: { status: { state: "blocked", app, kind: "question" } },
        },
      }),
    ).text;
  assert.equal(blocked("t2", "claude-code"), "Wren has a question");
  assert.equal(blocked("t4", "codex"), "June has a question");
  assert.equal(blocked("t9", "codex"), "A Codex agent has a question");
});

const sid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const record = {
  people: {
    p1: { name: "Wren", face, app: "claude-code", sessions: [sid(1), sid(2)] },
    p2: { name: "Rowan", face, app: "codex", sessions: [sid(3)] },
  },
  seats: {
    t2: { person: "p1", session: sid(2), pid: 1 },
    t4: { person: "p2", session: sid(3), pid: 2 },
  },
  past: [],
};

test("The phone reads the old names until the new state exists", async () => {
  const old = await home(JSON.stringify({ "chorale-dev.singers": saved }));
  assert.equal(singer(savedSingers(old), { address: "t2", app: "claude-code" }).name, "Wren");
  const both = await home(
    JSON.stringify({
      "chorale-dev.singers": { seats: { t2: { name: "Stale", face } } },
      "chorale-dev.people": record,
    }),
  );
  assert.equal(singer(savedSingers(both), { address: "t2", app: "claude-code" }).name, "Wren");
  const broken = await home(
    JSON.stringify({ "chorale-dev.singers": saved, "chorale-dev.people": "x" }),
  );
  assert.equal(singer(savedSingers(broken), { address: "t2", app: "claude-code" }).name, "Wren");
});

test("A phone snapshot says how to resume and lists earlier conversations", async () => {
  const source = (resume, app = "claude-code", address = "t2") =>
    faced(
      { read: async () => ({ name: "Wren", app, address, status: "idle" }), resume },
      () => record,
    );
  const live = await source(() => ({ session: sid(2), folder: "/Users/test/work" })).read();
  assert.deepEqual(live.profile, {
    command: `cd '/Users/test/work' && claude --resume ${sid(2)}`,
    session: sid(2),
    earlier: [sid(1)],
    terms: { gender: null, pronouns: null },
  });
  const cleared = await source(() => ({ session: sid(5), folder: "/w" })).read();
  // Not yet known to be the same person, so nobody else's history is shown.
  assert.deepEqual(cleared.profile.earlier, []);
  const closed = await source(undefined, "codex", "t4").read();
  assert.equal(closed.profile.command, "codex resume " + sid(3));
  const nobody = await source(undefined, "codex", "mini/t5").read();
  assert.deepEqual(nobody.profile, { command: null, session: null, earlier: [] });
});

test("Session IDs and folders reach only requests that pass the access checks", async () => {
  const directory = agentDirectory({ run, singers: () => record });
  const apis = liveApis({ host: "test.example", login: "owner", source: {}, directory });
  const listed = await call(apis.agents, "/api/agents");
  assert.equal(listed.status, 200);
  assert.ok(!listed.body.includes("00000000-0000"));
  const refused = await call(apis.agents, "/api/agents/t2", { "tailscale-user-login": "x" });
  assert.equal(refused.status, 403);
  assert.equal(refused.body, undefined);
});

test("A bad read of shared.json keeps the last good record for a minute", async () => {
  const good = JSON.stringify({ "chorale-dev.people": record });
  const folder = await home(good);
  const file = join(folder, "shared.json");
  assert.deepEqual(savedSingers(folder, 0), record);
  await writeFile(file, "{");
  // Long after the last read, the minute starts at the first bad one.
  assert.deepEqual(savedSingers(folder, 500000), record);
  assert.deepEqual(savedSingers(folder, 559999), record);
  assert.equal(savedSingers(folder, 560000), undefined);
  await writeFile(file, good);
  assert.deepEqual(savedSingers(folder, 561000), record);
});

test("A bad first read is unknown, not an empty record", async () => {
  assert.equal(savedSingers(await home("{"), 0), null);
  assert.equal(savedSingers(await home(), 0), undefined);
});

test("A phone snapshot gives a singer's words only alongside their name", async () => {
  const worded = structuredClone(record);
  Object.assign(worded.people.p1, { gender: "Neutral", pronouns: "<b>ze/zir</b>" });
  const read = (saved, app = "claude-code", address = "t2") =>
    faced({ read: async () => ({ name: "Wren", app, address, status: "idle" }) }, () => saved).read();
  assert.deepEqual((await read(worded)).profile.terms, { gender: "Neutral", pronouns: "<b>ze/zir</b>" });
  for (const nobody of [read(worded, "codex"), read(worded, "claude-code", "t9"), read(undefined)])
    assert.equal("terms" in (await nobody).profile, false);
  worded.people.p1.gender = "x\u202ey";
  worded.people.p1.pronouns = ["she/her"];
  assert.deepEqual((await read(worded)).profile.terms, { gender: null, pronouns: null });
});

test("The list never carries a singer's words", async () => {
  const worded = structuredClone(record);
  Object.assign(worded.people.p1, { gender: "Neutral", pronouns: "ze/zir" });
  const directory = agentDirectory({ run, singers: () => worded });
  const apis = liveApis({ host: "test.example", login: "owner", source: {}, directory });
  const { body } = await call(apis.agents, "/api/agents");
  assert.match(body, /Wren/);
  assert.doesNotMatch(body, /ze\/zir|Neutral/);
});

test("Words come with the list or one profile only when asked for, in one look, and only alongside a name", async () => {
  const worded = structuredClone(record);
  Object.assign(worded.people.p1, { gender: "Neutral", pronouns: "ze/zir", story: { about: "Hums" } });
  let looks = 0;
  const counted = (command, args) => {
    if (args[0] === "ls") looks++;
    return run(command, args);
  };
  const directory = agentDirectory({ run: counted, singers: () => worded });
  const all = await directory.list({ words: true });
  assert.equal(looks, 1);
  assert.deepEqual(all.find((agent) => agent.address === "t2").chosen, { terms: { gender: "Neutral", pronouns: "ze/zir" }, story: { about: "Hums" } });
  assert.equal(all.find((agent) => agent.address === "mini/t5").chosen, null);
  assert.ok((await directory.list()).every((agent) => !("chosen" in agent)));
  assert.equal((await directory.about("t2")).chosen.terms.pronouns, "ze/zir");
  assert.equal(await directory.about("t9"), null);
  // Somebody else's program at her address isn't her.
  worded.people.p1.app = "codex";
  assert.equal((await directory.about("t2")).chosen?.terms?.pronouns ?? null, null);
});

test("A singer's story reaches only the opened conversation, and only alongside their name", async () => {
  const told = structuredClone(record);
  told.people.p1.story = { about: "<b>I count rests</b>", keepsake: "a\u202eb", memories: ["One"] };
  const read = (saved, app = "claude-code", address = "t2") =>
    faced({ read: async () => ({ name: "Wren", app, address, status: "idle" }) }, () => saved).read();
  assert.deepEqual((await read(told)).profile.story, { about: "<b>I count rests</b>", memories: ["One"] });
  for (const nobody of [read(told, "codex"), read(told, "claude-code", "t9"), read(record)])
    assert.equal("story" in (await nobody).profile, false);
  const directory = agentDirectory({ run, singers: () => told });
  const apis = liveApis({ host: "test.example", login: "owner", source: {}, directory });
  const { body } = await call(apis.agents, "/api/agents");
  assert.match(body, /Wren/);
  assert.doesNotMatch(body, /count rests|story/);
});
