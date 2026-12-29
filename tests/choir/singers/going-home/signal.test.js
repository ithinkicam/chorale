import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { home, standing } from "../../../../shared/choir/room/home.js";

const bin = fileURLToPath(new URL("../../../../bin/chorale", import.meta.url));
const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const person = (name, ...sessions) => ({ name, face, app: "codex", sessions: sessions.map(uuid) });

async function stage(t) {
  const root = await fs.mkdtemp(join(tmpdir(), "home-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const people = { p1: person("June", 1), p2: person("Wren", 2), p3: person("Rowan", 3) };
  const save = () => fs.writeFile(join(root, "shared.json"), JSON.stringify({ "chorale-dev.people": { people } }));
  await save();
  const handoff = join(root, "handoff.md");
  await fs.writeFile(handoff, "Done. Next: nothing.");
  const base = { HOME: root, HERDR_APP_HOME: root, CHORALE_ROOM: join(root, "room"), CHORALE_TEMPORARY: "/nowhere" };
  const clock = { at: Date.UTC(2030, 0, 2) };
  const as = (n, extra = {}) => async (...args) => {
    const said = { out: "", err: "" };
    const code = await home(args, {
      env: { ...base, ...(n ? { CODEX_THREAD_ID: uuid(n) } : {}), ...extra },
      now: () => clock.at++,
      out: (s) => (said.out += s),
      err: (s) => (said.err += s),
    });
    return { code, ...said };
  };
  const folder = join(root, "room", "home");
  const files = () => fs.readdir(folder).catch(() => []);
  const leave = (n = 2, lead = "June") => as(n)("ready", "--handoff", handoff, "--lead", lead);
  const listed = async () => (await as()()).out;
  return { as, people, save, base, clock, files, folder, handoff, leave, listed, root };
}

test("A singer signals, its lead releases it, and the terminal is left alone", async (t) => {
  const { as, leave, listed, files, folder, handoff } = await stage(t);
  assert.match(await listed(), /Nobody/);
  assert.equal((await leave()).code, 0);
  assert.match(await listed(), /Wren: waiting for June/);
  assert.match((await as(1)("release", "Wren")).out, /stays open/);
  assert.match(await listed(), /Wren: released by June/);
  assert.ok((await listed()).includes(handoff));
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
  for (const f of await files()) assert.equal((await fs.stat(join(folder, f))).mode & 0o777, 0o600);
  const source = await fs.readFile(new URL("../../../../shared/choir/room/home.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /child_process|\bkill\b/);
});

test("Only the lead a singer named can release it, and never the singer itself", async (t) => {
  const { as, leave, listed } = await stage(t);
  assert.equal((await as(1)("release", "Wren")).code, 1);
  await leave();
  for (const who of [0, 2, 3, 9]) assert.equal((await as(who)("release", "Wren")).code, 1);
  for (const [claude, codex] of [[1, 3], [3, 1]]) {
    const two = { CLAUDE_CODE_SESSION_ID: uuid(claude) };
    assert.equal((await as(codex, two)("release", "Wren")).code, 1);
  }
  assert.match(await listed(), /waiting/);
  assert.equal((await leave(3, "Rowan")).code, 1);
});

test("A signal needs a lasting handoff that stays as it was", async (t) => {
  const { as, leave, listed, handoff, root } = await stage(t);
  const ready = (path, extra) => as(2, extra)("ready", "--handoff", path, "--lead", "June");
  const real = await fs.realpath(root);
  assert.match((await ready(handoff, { CHORALE_TEMPORARY: real })).err, /lasting/);
  await fs.symlink(handoff, join(root, "link.md"));
  assert.match((await ready(join(root, "link.md"), { CHORALE_TEMPORARY: real })).err, /lasting/);
  await fs.writeFile(join(root, "empty.md"), "");
  for (const bad of ["handoff.md", join(root, "missing.md"), join(root, "empty.md"), root])
    assert.equal((await ready(bad)).code, 1, bad);
  assert.match(await listed(), /Nobody/);
  await leave();
  await fs.writeFile(handoff, "Changed");
  assert.equal((await as(1)("release", "Wren")).code, 1);
  assert.match(await listed(), /stays, because the handoff changed/);
});

test("Either side can call it off, and an old release never covers a new signal", async (t) => {
  const { as, leave, listed } = await stage(t);
  await leave();
  await as(1)("release", "Wren");
  assert.match((await as(1)("stay", "Wren")).out, /Wren is staying/);
  assert.match(await listed(), /Nobody/);
  await leave();
  assert.match(await listed(), /waiting for June/);
  await as(2)("stay");
  assert.match(await listed(), /Nobody/);
});

test("A lead stays while someone waits for its release, and can leave afterwards", async (t) => {
  const { as, leave, listed } = await stage(t);
  await leave(3, "Wren");
  assert.match((await leave(2)).err, /still waiting for you/);
  await leave(1, "Rowan");
  assert.match(await listed(), /Rowan: stays, because someone/);
  assert.equal((await as(2)("release", "Rowan")).code, 0);
  assert.equal((await leave(2)).code, 0);
  assert.match(await listed(), /Rowan: stays[^]*Wren: waiting|Wren: waiting[^]*Rowan: stays/);
});

test("A clock that steps back never hides a recall or keeps an old release", async (t) => {
  const { as, clock, leave, listed } = await stage(t);
  await leave();
  await as(1)("release", "Wren");
  clock.at -= 60000;
  await as(2)("stay");
  assert.match(await listed(), /Nobody/);
  await leave();
  await as(1)("release", "Wren");
  clock.at -= 60000;
  assert.equal((await leave(2, "Rowan")).code, 0);
  assert.match(await listed(), /Wren: waiting for Rowan/);
});

test("A later singer with the lead's name can't release, and the lead still can", async (t) => {
  const { as, people, save, leave, listed } = await stage(t);
  await leave();
  people.p4 = person("June", 4);
  await save();
  assert.equal((await as(4)("release", "Wren")).code, 1);
  assert.match(await listed(), /waiting/);
  people.p1.sessions.push(uuid(5));
  await save();
  assert.equal((await as(5)("release", "Wren")).code, 0);
});

test("Only a singer's newest conversation counts", async (t) => {
  const { as, people, save, leave, listed } = await stage(t);
  await leave();
  await as(1)("release", "Wren");
  people.p2.sessions.push(uuid(6));
  await save();
  assert.match(await listed(), /Nobody/);
  assert.match((await leave(2)).err, /older/);
  await leave(6);
  assert.equal((await listed()).match(/Wren:/g).length, 1);
  assert.equal((await as(1)("release", "Wren")).code, 0);
  assert.match(await listed(), /Wren: released/);
});

test("A recall wins over its release in any order, and a damaged record means staying", () => {
  const id = (at, n) => `${String(at).padStart(13, "0")}-${String(n).padStart(12, "0")}`;
  const ready = { act: "ready", id: id(5, 9) };
  const release = { act: "release", ready: ready.id, id: id(7, 1) };
  const cases = [
    [[], null],
    [[release], null],
    [[ready, { act: "stay", ready: ready.id, id: id(1, 1) }], null],
    [[ready, { act: "unclear", id: id(5, 1) }], null],
    [[ready, { act: "unclear", id: id(6, 1) }], null],
    [[ready, { act: "stay", ready: ready.id, id: id(6, 1) }, release], null],
    [[ready, release, { act: "stay", ready: ready.id, id: id(8, 1) }], null],
    [[{ act: "stay", ready: id(3, 1), id: id(9, 1) }, ready], false],
    [[ready, { ...release, ready: id(3, 1) }], false],
    [[ready, release], true],
  ];
  for (const [records, expected] of cases)
    for (const order of [records, [...records].reverse()])
      assert.equal(standing(order)?.released ?? null, expected, JSON.stringify(order));
});

test("A record that can't be read keeps the singer here, and a half-written one is ignored", async (t) => {
  const { as, leave, listed, files, folder, clock } = await stage(t);
  await leave();
  const [mine] = await files();
  await fs.writeFile(join(folder, mine + ".tmp"), "{");
  assert.match(await listed(), /waiting/);
  await fs.writeFile(join(folder, `${uuid(2)}.${clock.at++}-000000000001.json`), "{");
  assert.match(await listed(), /Nobody/);
  assert.equal((await as(1)("release", "Wren")).code, 1);
});

test("A folder that can't be written confirms nothing", async (t) => {
  const { leave, files, folder } = await stage(t);
  await fs.mkdir(folder, { recursive: true });
  await fs.chmod(folder, 0o500);
  const { code, err } = await leave();
  await fs.chmod(folder, 0o700);
  assert.equal(code, 1);
  assert.match(err, /Nothing confirmed/);
  assert.deepEqual(await files(), []);
});

test("Wrong options print the usage, and the installed command reaches the list", async (t) => {
  const { as, base } = await stage(t);
  for (const args of [["go"], ["ready"], ["ready", "--lead", "June"], ["release"], ["stay", "Wren", "x"], ["--lead", "June"], ["--force"]])
    assert.match((await as(2)(...args)).err, /^Usage/, args.join(" "));
  const { stdout } = await promisify(execFile)(process.execPath, [bin, "home"], { env: base });
  assert.match(stdout, /Nobody/);
});

test("Being sent home needs the lead's release, and a recall undoes it", async (t) => {
  const act = (id, act, extra = {}) => ({ id: String(id).padStart(13, "0") + "-0", act, ...extra });
  const ready = act(1, "ready"), answers = { ready: ready.id };
  const release = act(2, "release", answers), sent = act(3, "home", answers);
  assert.equal(standing([ready, release]).sent, null);
  assert.equal(standing([sent, release, ready]).sent, sent);
  assert.equal(standing([ready, sent]).sent, null);
  assert.equal(standing([ready, release, sent, act(4, "stay", answers)]), null);
  const { as, leave, listed, folder } = await stage(t);
  await leave();
  await as(1)("release", "Wren");
  const [file] = (await fs.readdir(folder)).sort();
  const signal = file.split(".")[1];
  await fs.writeFile(join(folder, `${uuid(2)}.${Date.UTC(2030, 0, 3)}-000000000001.json`), JSON.stringify({ act: "home", ready: signal }));
  assert.match(await listed(), /Wren: sent home by Cami/);
});
