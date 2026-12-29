import * as fs from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { home as command } from "../../../../shared/choir/room/home.js";
import { homecoming } from "../../../../scripts/phone/answers/home/home.js";

export const uuid = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const face = { skin: 1, hair: 2, style: 3, glasses: true, beard: false, moustache: false };
const core = homedir() + "/.local/bin/herdr-core";
const born = "Mon Jan  7 10:00:00 2030";
const said = (at, type, content) => ({ type, uuid: uuid(at % 1e9), timestamp: new Date(at).toISOString(), message: { role: type, content } });

/** A pretend Herdr with two made-up singers, Wren in t2 and their lead, June, in t1. */
export async function stage(t, options = {}) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "homecoming-")));
  t?.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = join(root, "work");
  await fs.mkdir(folder);
  const person = (name, n) => ({ name, face, app: "claude-code", sessions: [uuid(n)] });
  const world = {
    root,
    folder,
    people: { p1: person("June", 1), p2: person("Wren", 2), p3: person("Rowan", 3) },
    seats: { t1: { person: "p1", session: uuid(1) }, t2: { person: "p2", session: uuid(2) }, t3: { person: "p3", session: uuid(3) } },
    records: {},
    words: { [uuid(2)]: [said(Date.UTC(2030, 0, 1), "user", "Tidy the song sheets")] },
    spaces: [{ id: "space-1" }],
    marked: [],
    queued: new Set(),
    calls: [],
    clock: Date.UTC(2030, 0, 7, 10),
  };
  for (const n of [1, 2, 3])
    world.records["t" + n] = {
      address: "t" + n, state: "live", created_ms: n * 1000, turn: 4, parent: null,
      labels: { "herdr.space": "space-1" },
      foreground: { pid: n * 10, argv: ["claude", "--model", "opus"], cwd: folder },
      status: { app: "claude-code", state: "done" },
      where: "Songs / " + n,
    };
  const save = () =>
    fs.writeFile(join(root, "shared.json"), JSON.stringify({ "chorale-dev.people": { people: world.people, seats: world.seats } }));
  await save();
  const env = { HOME: root, HERDR_APP_HOME: root, CHORALE_ROOM: join(root, "room"), CHORALE_TEMPORARY: "/nowhere" };
  const now = () => world.clock++;
  const handoff = join(root, "handoff.md");
  await fs.writeFile(handoff, "Done.");
  const sessionOf = (pid) => Object.values(world.seats).map((s) => s.session)[pid / 10 - 1];
  const row = (r) => ({ address: r.address, agent: r.status.app, state: r.state, status: r.status.state, turn: r.turn, parent: r.parent, where: r.where });
  const json = (value) => ({ code: 0, stdout: JSON.stringify(value) });
  async function run(file, args) {
    world.calls.push([file.split("/").pop(), ...args]);
    const seen = await world.meddle?.(file, args);
    if (seen) return seen;
    if (file.endsWith("herdr-app")) return json({ spaces: world.spaces });
    if (file === core && args[0] === "ls")
      return json({ terminals: args.includes("--label") ? world.marked : Object.values(world.records).map(row) });
    if (file === core && args[0] === "get")
      return world.records[args[1]] ? json(world.records[args[1]]) : { code: 3, stdout: "" };
    if (file === core && args[0] === "run") {
      world.marked = [{ address: "t9" }];
      return json({ address: "t9" });
    }
    if (file === core) throw Error("Nothing may do this: " + args[0]);
    if (args.includes("/bin/ps")) return { code: 0, stdout: born };
    if (file.endsWith("stat")) return { code: 0, stdout: "1" };
    const session = Object.keys(world.words).find((id) => args.join(" ").includes(id));
    return { code: 0, stdout: (world.cut ? "partial\n" : "whole\n") + (world.words[session] ?? []).map((line) => JSON.stringify(line) + "\n").join("") };
  }
  async function readText(path) {
    const pid = Number(/sessions\/(\d+)\.json$/.exec(path)?.[1]);
    if (!world.records["t" + pid / 10]) throw Error("No such file");
    return JSON.stringify({ pid, sessionId: world.sessions?.[pid] ?? sessionOf(pid), cwd: folder, procStart: born });
  }
  const home = homecoming({
    run, readText, env, now,
    singers: () => (world.unread ? null : { people: world.people, seats: world.seats }),
    queue: { clear: (address) => !world.queued.has(address) },
    june: "elsewhere",
    ...options,
  });
  const as = async (n, ...args) => {
    const said = { out: "", err: "" };
    const io = { env: { ...env, CLAUDE_CODE_SESSION_ID: uuid(n) }, now, out: (s) => (said.out += s), err: (s) => (said.err += s) };
    return { code: await command(args, io), ...said };
  };
  const ready = (n = 2, lead = "June") => as(n, "ready", "--handoff", handoff, "--lead", lead);
  const release = (n = 1, name = "Wren") => as(n, "release", name);
  const wren = async () => (await home.view()).singers.find(({ name }) => name === "Wren");
  const act = async (name) => home.act((await wren()).id, name);
  const write = (words, from = "user") => world.words[uuid(2)].push(said(now(), from, words));
  const close = (address) => {
    delete world.records[address];
  };
  const files = async () => (await fs.readdir(join(root, "room", "home")).catch(() => [])).sort();
  return { world, home, as, ready, release, wren, act, write, close, files, handoff, save, now, env };
}
/** Everything asked of Herdr that could change something. */
export const changes = ({ calls }) => calls.filter(([program, verb]) => program === "herdr-core" && !["ls", "get", "read"].includes(verb));
