import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { agentDirectory } from "../../../../scripts/phone/agents.js";
import { resumeDetails } from "../../../../scripts/phone/answers/resume.js";
import { followJune } from "../../../../scripts/phone/june.js";

const core = `${homedir()}/.local/bin/herdr-core`;
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const rollout = (n) => `${homedir()}/.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${id(n)}.jsonl`;
const face = { skin: 1, hair: 2, style: 3, glasses: false, beard: false, moustache: false };
const seat = (person, session, pid, more) => ({ person, session: id(session), pid, since: 1, ...more });

/** A pretend Mac: June in t1, Wren in t2, and a singer on another Mac. */
function mac() {
  const world = {
    saved: {
      people: { p1: { name: "June", face, app: "codex", sessions: [id(1), id(2)] }, p2: { name: "Wren", face, app: "codex", sessions: [id(3), id(4), id(5)] } },
      seats: { t1: seat("p1", 2, 10), t2: seat("p2", 5, 20) },
    },
    open: { t1: [10, 2], t2: [20, 5] },
    closed: new Set(),
    folder: "/made-up/songs",
    fails: "",
  };
  const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value) });
  const run = async (command, [verb, address, ...rest]) => {
    if (command === core && verb === world.fails) return { code: 1, stdout: "" };
    if (command === core && verb === "ls")
      return ok({ terminals: [...Object.keys(world.open), "far/t9"].map((address) => ({ address, agent: "codex", status: "idle", state: "live", where: "Songs / " + address })) });
    if (command === core && verb === "get") {
      const [pid, session] = world.open[address];
      return ok({ state: "live", created_ms: pid * 100, cwd: world.folder, foreground: { pid, argv: session ? ["codex", "resume", id(session)] : ["codex"] }, status: { app: "codex", state: "idle" } });
    }
    if (command === "/usr/bin/find") return ok(rollout(Number(rest[0].slice(-18, -6))) + "\n");
    if (command === "/usr/sbin/lsof") return ok("");
    return { code: 1, stdout: "" };
  };
  const singers = () => world.saved;
  const pinned = followJune({ pin: { address: "t1", created: 1000, pid: 10, session: id(1), path: rollout(1) }, singers, run }).where;
  const directory = agentDirectory({ run, pinned, singers });
  const isPrivate = async (session) => {
    if (world.closed === null) throw Error("Can't be read");
    return world.closed.has(session);
  };
  const about = async (address) => resumeDetails(directory, await directory.about(address), isPrivate);
  return { world, about };
}

test("An open, known singer's details are where they run, the command, the session and what came before", async () => {
  const { about } = mac();
  assert.deepEqual(await about("t2"), { where: "Songs / t2", resume: { command: "codex resume " + id(5), session: id(5), earlier: [id(3), id(4)] } });
  assert.deepEqual(await about("t1"), { where: "Songs / t1", resume: { command: "codex resume " + id(2), session: id(2), earlier: [id(1)] } });
});

test("A terminal nobody can vouch for gives nothing away, whatever is written down about it", async () => {
  const doubts = {
    "the seat is in doubt": (world) => (world.saved.seats.t2.unsure = true),
    "June's seat is in doubt": (world) => (world.saved.seats.t1.unsure = true),
    "no conversation can be found": (world) => (world.open = { t1: [10], t2: [20] }),
    "the folder isn't known, so nobody can say it isn't private": (world) => (world.folder = undefined),
    "the record can't be read": (world) => (world.saved = null),
    "Herdr doesn't answer": (world) => (world.after = "get"),
  };
  for (const [when, spoil] of Object.entries(doubts)) {
    const { world, about } = mac();
    spoil(world);
    world.fails = world.after ?? "";
    const said = [await about("t2"), await about("t1")];
    const inDoubt = when === "the seat is in doubt" ? said[0] : when === "June's seat is in doubt" ? said[1] : said;
    for (const one of [inDoubt].flat()) assert.deepEqual(one, { kept: "unsure" }, when);
  }
});

test("Another conversation in a singer's terminal is never given under their name", async () => {
  const { world, about } = mac();
  world.open.t2 = [21, 7];
  assert.deepEqual(await about("t2"), { kept: "unsure" });
  world.saved.people.p2.sessions.push(id(7));
  assert.equal((await about("t2")).resume.session, id(7));
});

test("A conversation open in another terminal isn't listed as an earlier one, whoever is written down there", async () => {
  const { world, about } = mac();
  world.open.t3 = [30, 3];
  world.saved.seats.t3 = seat("p2", 3, 30);
  assert.deepEqual((await about("t2")).resume.earlier, [id(4)]);
  world.saved.seats.t3 = seat("p1", 4, 30, { unsure: true });
  assert.deepEqual((await about("t2")).resume.earlier, [id(3)]);
});

test("Someone with another terminal in doubt has no earlier conversations listed", async () => {
  const { world, about } = mac();
  world.open.t3 = [30, 3];
  world.saved.seats.t3 = seat("p2", 3, 30, { unsure: true });
  assert.deepEqual((await about("t2")).resume, { command: "codex resume " + id(5), session: id(5), earlier: [] });
  assert.deepEqual(await about("t3"), { kept: "unsure" });
});

test("A private conversation keeps its details on the Mac, and an earlier private one isn't listed", async () => {
  const { world, about } = mac();
  world.closed.add(id(3));
  assert.deepEqual((await about("t2")).resume.earlier, [id(4)]);
  world.closed.add(id(5));
  assert.deepEqual(await about("t2"), { kept: "private" });
  // Not knowing is not the same as not private.
  world.closed = null;
  assert.deepEqual(await about("t2"), { kept: "unsure" });
});

test("A singer on another Mac, or one only the terminal can show, gives no details", async () => {
  const { about } = mac();
  assert.deepEqual(await about("far/t9"), { kept: "elsewhere" });
  assert.deepEqual(await resumeDetails({}, { address: "t9", app: "opencode", where: "x" }, async () => false), { kept: "elsewhere" });
});

test("A slow answer about the conversation never holds up the rest of the profile", async () => {
  const conversation = () => new Promise(() => {});
  assert.deepEqual(await resumeDetails({ conversation }, { address: "t2", app: "codex", where: "x" }, async () => false, 30), { kept: "unsure" });
});
