import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { me } from "../../../shared/choir/room/me.js";
import { answerRequests, requestsIn } from "../../../shared/choir/requests.js";

const bin = fileURLToPath(new URL("../../../bin/chorale", import.meta.url));
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const person = (name, ...sessions) => ({ name, face, app: "codex", sessions: sessions.map(uuid), first: 0, last: 0 });
const start = Date.UTC(2030, 0, 2);

/** A pretend home, and a sidebar that saves whenever the command pauses. */
async function stage(t, { open = true } = {}) {
  const home = await fs.mkdtemp(join(tmpdir(), "me-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const app = join(home, "app"), room = join(home, "room");
  await fs.mkdir(app);
  const state = { people: { p1: person("June", 1, 2), p2: person("Kit", 3) }, seats: {}, past: [] };
  const world = { saved: state, writes: 0, at: start, open };
  let turn = 0;
  const keep = async () => {
    const next = join(app, "next" + turn++);
    await fs.writeFile(next, JSON.stringify({ "chorale-dev.people": world.saved }));
    await fs.rename(next, join(app, "shared.json"));
  };
  await keep();
  const folder = requestsIn(room);
  const sidebar = async () => {
    await answerRequests({
      folder, fs,
      now: () => world.at,
      read: () => world.saved,
      write: (next) => { world.saved = next; world.writes++; },
      discard: (paths) => Promise.all(paths.map((path) => fs.rm(path, { force: true }))),
    });
    await keep();
  };
  const env = (ids) => ({ HOME: home, HERDR_APP_HOME: app, CHORALE_ROOM: room, ...ids });
  const as = (ids) => async (...args) => {
    const said = { out: "", err: "" };
    const code = await me(args, {
      env: env(typeof ids === "number" ? { CODEX_THREAD_ID: uuid(ids) } : ids),
      now: () => world.at++,
      out: (s) => (said.out += s),
      err: (s) => (said.err += s),
      wait: async () => { await world.pause?.(); if (world.open) await sidebar(); },
    });
    return { code, ...said };
  };
  const waiting = () => fs.readdir(folder).catch(() => []);
  return { world, as, sidebar, waiting, folder, env };
}

test("A singer sets their own gender and pronouns from their conversation", async (t) => {
  const { world, as, waiting } = await stage(t);
  const others = structuredClone(world.saved.people.p2);
  const { code, out } = await as(2)("--gender", "Neutral", "--pronouns", "it/its");
  assert.equal(code, 0);
  assert.equal(out, "Saved.\nJune\nGrammatical gender: Neutral\nPronouns: it/its\n");
  assert.deepEqual(world.saved.people.p1, { ...person("June", 1, 2), gender: "Neutral", pronouns: "it/its" });
  assert.deepEqual(world.saved.people.p2, others);
  assert.deepEqual(await waiting(), []);
});

test("Each of the two changes alone, and an empty answer clears it", async (t) => {
  const { world, as } = await stage(t);
  await as(1)("--gender", "Feminine", "--pronouns", "she/its");
  await as(1)("--pronouns", "it/him");
  assert.equal(world.saved.people.p1.gender, "Feminine");
  assert.equal(world.saved.people.p1.pronouns, "it/him");
  assert.match((await as(1)("--gender", "")).out, /Grammatical gender: Not specified\nPronouns: it\/him/);
});

test("Asking with no change shows the profile and leaves nothing", async (t) => {
  const { world, as, waiting } = await stage(t);
  assert.equal((await as(3)()).out, "Kit\nGrammatical gender: Not specified\nPronouns: Not specified\n");
  await as(3)("--gender", "Neutral");
  await as(3)("--gender", "Neutral");
  assert.equal(world.writes, 1);
  assert.deepEqual(await waiting(), []);
});

test("Nobody can name another singer, and an unknown caller changes nothing", async (t) => {
  const { world, as, waiting } = await stage(t);
  for (const [ids, ...args] of [
    [3, "June", "--gender", "Neutral"], [3, "--name", "June"], [3, "--gender"],
    [9, "--gender", "Neutral"], [{}, "--gender", "Neutral"],
    [{ CODEX_THREAD_ID: uuid(1), CLAUDE_CODE_SESSION_ID: uuid(3) }, "--gender", "Neutral"],
  ])
    assert.equal((await as(ids)(...args)).code, 1, JSON.stringify([ids, args]));
  assert.equal(world.writes, 0);
  assert.deepEqual(await waiting(), []);
});

test("Words that can't be kept are refused without being repeated", async (t) => {
  const { as, waiting } = await stage(t);
  for (const bad of ["a\nb", "a\u202eb", "x".repeat(129)]) {
    const { code, err } = await as(1)("--pronouns", bad);
    assert.equal(code, 1);
    assert.ok(!err.includes(bad));
  }
  assert.deepEqual(await waiting(), []);
});

test("With the sidebar closed the choice waits, and later choices win", async (t) => {
  const { world, as, waiting, sidebar, folder } = await stage(t, { open: false });
  assert.match((await as(1)("--pronouns", "she/her")).out, /Left for the sidebar/);
  world.at += 1000;
  await as(1)("--pronouns", "they/them");
  const files = await waiting();
  assert.equal(files.length, 2);
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  assert.equal((await fs.stat(join(folder, files[0]))).mode & 0o777, 0o600);
  await sidebar();
  assert.equal(world.saved.people.p1.pronouns, "they/them");
  assert.equal(world.writes, 1);
  assert.deepEqual(await waiting(), []);
});

test("The sidebar ignores damaged requests and keeps one for an unknown conversation for a day", async (t) => {
  const { world, sidebar, waiting, folder } = await stage(t);
  await fs.mkdir(folder, { recursive: true });
  const put = (i, text) => fs.writeFile(join(folder, `${start}-${String(i).padStart(12, "0")}.json`), text);
  const ask = (session, changes) => JSON.stringify({ session, changes });
  await put(1, "{");
  await put(2, "null");
  await put(3, ask(uuid(1), { pronouns: "a\nb" }));
  await put(4, ask(uuid(1), { name: "Cami", face: {}, sessions: [] }));
  await put(5, ask(uuid(7), { gender: "Neutral" }));
  await put(6, ask(["x"], { gender: "Neutral" }));
  await fs.writeFile(join(folder, "notes.txt"), "mine");
  await sidebar();
  assert.equal(world.writes, 0);
  assert.deepEqual((await waiting()).sort(), [`${start}-000000000005.json`, "notes.txt"]);
  world.at = start + 25 * 3600000;
  await sidebar();
  assert.deepEqual(await waiting(), ["notes.txt"]);
});

test("A folder that can't be written says so and changes nothing", async (t) => {
  const { as, folder } = await stage(t);
  await fs.mkdir(folder, { recursive: true });
  await fs.chmod(folder, 0o500);
  const { code, err } = await as(1)("--gender", "Neutral");
  await fs.chmod(folder, 0o700);
  assert.equal(code, 1);
  assert.match(err, /sandbox/);
});

test("The installed command reaches a singer's profile and still runs the room", async (t) => {
  const { env } = await stage(t);
  const call = (...args) =>
    promisify(execFile)(process.execPath, [bin, ...args], { env: env({ CODEX_THREAD_ID: uuid(1) }) });
  assert.match((await call("me")).stdout, /^June\n/);
  assert.match((await call("room", "read")).stdout, /nothing new/);
});

test("A singer writes their own story, and each part changes alone", async (t) => {
  const { world, as, waiting } = await stage(t);
  await as(1)("--pronouns", "it/its");
  const { code, out } = await as(2)("--about", "I count rests.\n\nOut loud.", "--keepsake", "A brass button", "--remember", "First");
  assert.equal(code, 0);
  assert.match(out, /^Saved\.\nJune\n[^]*About: I count rests\.\n\nOut loud\.\nKeepsake: A brass button\nMemories, newest first:\n- First\n$/);
  await as(1)("--remember", "Second");
  assert.deepEqual(world.saved.people.p1.story, { about: "I count rests.\n\nOut loud.", keepsake: "A brass button", memories: ["Second", "First"] });
  await as(1)("--about", "");
  await as(1)("--forget", "Fir");
  assert.deepEqual(world.saved.people.p1.story, { keepsake: "A brass button", memories: ["Second"] });
  await as(1)("--keepsake", "", "--forget", "Second");
  assert.deepEqual(world.saved.people.p1, { ...person("June", 1, 2), pronouns: "it/its" });
  assert.deepEqual(world.saved.people.p2, person("Kit", 3));
  assert.doesNotMatch((await as(1)()).out, /About|Keepsake|Memories/);
  assert.deepEqual(await waiting(), []);
});

test("A ninth memory is refused until the singer lets one go, sidebar open or closed", async (t) => {
  const { world, as, sidebar, waiting } = await stage(t);
  for (let i = 1; i <= 7; i++) await as(1)("--remember", "Memory " + i);
  world.open = false;
  assert.equal((await as(1)("--remember", "Memory 8")).code, 0);
  const { code, err } = await as(1)("--remember", "Memory 9");
  assert.equal(code, 1);
  assert.match(err, /already keep 8/);
  assert.equal((await waiting()).length, 1);
  for (let i = 1; i <= 8; i++) assert.equal((await as(3)("--remember", "Kit " + i)).code, 0);
  assert.equal((await as(1)("--remember", "Memory 9", "--forget", "Memory 1")).code, 0);
  await sidebar();
  assert.deepEqual(world.saved.people.p1.story.memories, [9, 8, 7, 6, 5, 4, 3, 2].map((n) => "Memory " + n));
});

test("Two conversations changing one story at once lose nothing, and a refusal is said", async (t) => {
  const { world, as } = await stage(t);
  await as(1)("--about", "Hi");
  await Promise.all([as(1)("--remember", "One"), as(2)("--remember", "Two"), as(1)("--keepsake", "A shell")]);
  assert.equal(world.saved.people.p1.story.about, "Hi");
  assert.equal(world.saved.people.p1.story.keepsake, "A shell");
  assert.deepEqual([...world.saved.people.p1.story.memories].sort(), ["One", "Two"]);
  for (let i = 3; i <= 7; i++) await as(1)("--remember", "Memory " + i);
  const said = await Promise.all([as(1)("--remember", "Left"), as(2)("--remember", "Right")]);
  assert.equal(world.saved.people.p1.story.memories.length, 8);
  assert.deepEqual(said.map((s) => s.code).sort(), [0, 1]);
  assert.match(said.find((s) => s.code).err, /already keep 8|Not saved/);
});

test("Story words that can't be kept, or a memory that isn't clearly named, change nothing", async (t) => {
  const { world, as, waiting } = await stage(t);
  await as(1)("--remember", "The long rest");
  await as(1)("--remember", "The long rest, again");
  const { writes } = world;
  for (const args of [
    ["--about", "x".repeat(401)], ["--about", "a\u202eb"], ["--keepsake", "a\nb"], ["--keepsake", "x".repeat(121)],
    ["--remember", ""], ["--remember", "x".repeat(201)], ["--forget", ""], ["--forget", "The"], ["--forget", "Nothing"],
    ["--keepsake", "A shell", "--about", "x".repeat(401)],
  ]) {
    const { code, err } = await as(1)(...args);
    assert.equal(code, 1, JSON.stringify(args));
    assert.match(err, /^Not changed: /);
    assert.doesNotMatch(err, /xxx|\u202e/);
  }
  assert.equal(world.writes, writes);
  assert.deepEqual(await waiting(), []);
  await as(1)("--forget", "The long rest");
  assert.deepEqual(world.saved.people.p1.story.memories, ["The long rest, again"]);
});

test("A later choice wins over one still waiting, even when it matches what is saved", async (t) => {
  const { world, as, sidebar } = await stage(t);
  await as(1)("--keepsake", "A shell");
  world.open = false;
  await as(1)("--keepsake", "A button");
  await as(1)("--keepsake", "A shell");
  await sidebar();
  assert.equal(world.saved.people.p1.story.keepsake, "A shell");
});

test("When the sidebar reads a change but doesn't save it, the singer is told", async (t) => {
  const { world, as, folder } = await stage(t, { open: false });
  world.pause = () => fs.rm(folder, { recursive: true, force: true });
  const { code, err } = await as(1)("--about", "Hi");
  assert.equal(code, 1);
  assert.match(err, /Not saved/);
  assert.equal(world.writes, 0);
});

test("A change saved at the last moment is not called unsaved", async (t) => {
  const { world, as, sidebar, folder } = await stage(t, { open: false });
  let pauses = 0;
  world.pause = async () => {
    pauses++;
    if (pauses === 20) await fs.rename(folder, folder + "-taken");
    if (pauses !== 21) return;
    await fs.rename(folder + "-taken", folder);
    await sidebar();
  };
  const { code, out } = await as(1)("--about", "Hi");
  assert.equal(code, 0);
  assert.match(out, /^Saved/);
  assert.equal(pauses, 21);
});
