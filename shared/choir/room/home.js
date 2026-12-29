import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";
import { validPerson } from "../people.js";
import { caller, peopleIn } from "./caller.js";
import { isId, newId, roomFolder, timeOf, validAuthorName } from "./store.js";

const usage = `Usage:
  chorale home
  chorale home ready --handoff <file> --lead <name>
  chorale home release <name>
  chorale home stay [name]

Says a singer's work is over. It never closes anything.
`;
const temporary = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];
const named = /^([0-9A-Za-z-]{8,64})\.(\d{13}-[0-9a-f]{12})\.json$/;
const acts = ["ready", "release", "home", "stay"];

class Refusal extends Error {}
const refuse = (message) => {
  throw new Refusal(message + "\n");
};

const folderOf = (env) => join(roomFolder(env), "home");
const fingerprint = async (path) =>
  createHash("sha256").update(await readFile(path)).digest("hex");

// Stamped after everything kept, so a new signal is always the latest.
async function write(env, now, session, record) {
  const folder = folderOf(env);
  const kept = (await recordsIn(env)).get(session) ?? [];
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const id = newId(Math.max(now(), ...kept.map((r) => timeOf(r.id) + 1)));
  const path = join(folder, `${session}.${id}.json`);
  await writeFile(path + ".tmp", JSON.stringify(record), { mode: 0o600, flag: "wx" });
  await rename(path + ".tmp", path);
}

async function recordsIn(env) {
  const names = await readdir(folderOf(env)).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const kept = new Map();
  for (const name of names) {
    const [, session, id] = named.exec(name) ?? [];
    if (!isId(id)) continue;
    let record = null;
    try {
      record = JSON.parse(await readFile(join(folderOf(env), name), "utf8"));
    } catch {}
    const known = acts.includes(record?.act) ? record : { act: "unclear" };
    kept.set(session, [...(kept.get(session) ?? []), { ...known, id }]);
  }
  return kept;
}

/**
 * Where one conversation's records leave it: the latest ready signal, its
 * release, and the record of Cami sending the singer home, or null. Answers name
 * their signal, so clock changes don't matter, and a record that can't be read
 * means staying.
 */
export function standing(records) {
  const newestFirst = records.toSorted((a, b) => (a.id < b.id ? 1 : -1));
  const ready = newestFirst.find((r) => r.act === "ready");
  if (!ready) return null;
  const answer = (act) => newestFirst.find((r) => r.act === act && r.ready === ready.id) ?? null;
  const unclear = records.some((r) => r.act === "unclear" && timeOf(r.id) >= timeOf(ready.id));
  if (answer("stay") || unclear) return null;
  const release = answer("release");
  return { ready, released: !!release, release, sent: release && answer("home") };
}

const newest = (person) => person.sessions.at(-1);

async function everyone(env) {
  const people = (await peopleIn(env)).filter(
    (p) => validPerson(p) && validAuthorName(p.name) && Array.isArray(p.sessions),
  );
  const records = await recordsIn(env);
  const leaving = [];
  for (const [session, kept] of records) {
    const person = people.find((p) => p.sessions.includes(session));
    const state = standing(kept);
    // Someone who has since worked in a newer conversation isn't leaving.
    if (person && state && newest(person) === session) leaving.push({ person, session, ...state });
  }
  const { session } = caller(env);
  const self = session ? people.find((p) => p.sessions.includes(session)) : undefined;
  return { people, leaving, self, session };
}

function find(people, name) {
  const found = people.filter((p) => p.name === name);
  if (found.length !== 1) refuse("Chorale doesn’t know exactly one singer by that name.");
  return found[0];
}

// By conversation, because a name can pass to someone else.
const isLead = ({ ready }, person) => person.sessions.includes(ready.leadSession);
const awaited = (leaving, person) =>
  leaving.some((l) => l.person !== person && !l.released && isLead(l, person));

const intact = async ({ handoff, sha256 }) =>
  (await fingerprint(handoff).catch(() => null)) === sha256;

/** Everyone who has signalled, and whether each could go now. */
export async function leavers(env) {
  const { leaving } = await everyone(env);
  return Promise.all(
    leaving.map(async (one) => ({
      ...one,
      same: await intact(one.ready),
      awaited: awaited(leaving, one.person),
    })),
  );
}

/** Answers a singer's signal from the phone: "home" once sent, or "stay". */
export const answerSignal = (env, now, { session, ready }, act, details = {}) =>
  write(env, now, session, { ...details, act, ready: ready.id });

async function checkHandoff(path, env) {
  if (!path || !isAbsolute(path)) refuse("Give the handoff’s full path.");
  const real = await realpath(path).catch(() => null);
  const info = real && (await stat(real));
  if (!info?.isFile() || !info.size) refuse("The handoff is missing or empty.");
  const passing = env.CHORALE_TEMPORARY?.split(":") ?? temporary;
  if (passing.some((folder) => real.startsWith(folder + "/")))
    refuse("Keep the handoff somewhere lasting. Temporary folders get cleared.");
  return real;
}

const needSelf = ({ self }) =>
  self ?? refuse("Chorale doesn’t know which singer this is, so nothing changed.");

async function ready({ handoff, lead }, { env, now, out }) {
  const all = await everyone(env);
  const self = needSelf(all);
  if (all.session !== newest(self))
    refuse("Signal from your newest conversation. This one is older.");
  const boss = find(all.people, lead);
  if (!newest(boss)) refuse("That lead has no conversation to answer from yet.");
  if (boss === self) refuse("Name the singer who gave you the work, not yourself.");
  if (awaited(all.leaving, self)) refuse("Someone is still waiting for you to release them.");
  const path = await checkHandoff(handoff, env);
  await write(env, now, all.session, {
    act: "ready", lead: boss.name, leadSession: newest(boss), handoff: path, sha256: await fingerprint(path),
  });
  out(`Ready to go home once ${boss.name} releases you. chorale home stay takes it back.\n`);
}

async function release(name, { env, now, out }) {
  const all = await everyone(env);
  const self = needSelf(all);
  const singer = find(all.people, name);
  const one = all.leaving.find((l) => l.person === singer);
  if (!one) refuse("That singer hasn’t said they’re ready.");
  if (!isLead(one, self) || one.person === self) refuse("Only the lead they named can release them.");
  if (!(await intact(one.ready)))
    refuse("Their handoff changed or went missing after they signalled.");
  await write(env, now, one.session, { act: "release", ready: one.ready.id });
  out(`Released ${singer.name}. Their terminal stays open.\n`);
}

async function stay(name, { env, now, out }) {
  const all = await everyone(env);
  const singer = name === undefined ? needSelf(all) : find(all.people, name);
  const one = all.leaving.find((l) => l.person === singer);
  if (one) await write(env, now, one.session, { act: "stay", ready: one.ready.id });
  out(one ? `${singer.name} is staying.\n` : `${singer.name} wasn’t leaving.\n`);
}

async function list({ env, out }) {
  const leaving = await leavers(env);
  if (!leaving.length) return out("Nobody has said they’re ready to go home.\n");
  for (const { person, ready, released, sent, same, awaited } of leaving) {
    const stands = sent
      ? "sent home by Cami" + (/^t[0-9a-z]+$/.test(sent.address) ? `. Their terminal was ${sent.address}` : "")
      : !same
        ? "stays, because the handoff changed or is missing"
        : awaited
          ? "stays, because someone is still waiting for their release"
          : released
            ? `released by ${ready.lead}`
            : `waiting for ${ready.lead}`;
    out(`${person.name}: ${stands}\n  ${ready.handoff}\n`);
  }
  out("Look at a terminal before closing it. Work may have arrived since, and unsent words there are lost.\n");
}

export async function home(args, io) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { handoff: { type: "string" }, lead: { type: "string" } },
    });
    const [act, name, ...extra] = positionals;
    const flags = Object.keys(values).length;
    if (extra.length || (act !== "ready" && flags)) refuse(usage.trimEnd());
    if (act === undefined) await list(io);
    else if (act === "ready" && name === undefined && flags === 2) await ready(values, io);
    else if (act === "release" && name) await release(name, io);
    else if (act === "stay") await stay(name, io);
    else refuse(usage.trimEnd());
    return 0;
  } catch (error) {
    const parsing = error.code?.startsWith?.("ERR_PARSE_ARGS");
    io.err(
      error instanceof Refusal
        ? error.message
        : parsing
          ? usage
          : "Nothing confirmed: couldn’t use Chorale’s folder. Check with chorale home.\n",
    );
    return 1;
  }
}
