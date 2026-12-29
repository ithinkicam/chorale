import { homedir } from "node:os";
import { resumeCommand } from "../../../../shared/choir/people.js";
import { answerSignal, leavers } from "../../../../shared/choir/room/home.js";
import { timeOf } from "../../../../shared/choir/room/store.js";
import { agentSource, identify } from "../../../phone-source.js";
import { singer } from "../../seats.js";
import { launcher, refuse, wayBack } from "./launch.js";

const core = homedir() + "/.local/bin/herdr-core";
/** Where Cami finds a terminal on the Mac, in Herdr's own words for it. */
const placeOf = ({ where, address }) => (typeof where === "string" && where.trim() ? `${where.trim().slice(0, 60)} (${address})` : address);
const resting = (status) => status === "done" || status === "idle";

/**
 * Sends singers home from the phone and calls them back. Going home needs the
 * singer's own signal and its lead's release, never an idle terminal. It is a
 * record: nothing here closes a terminal or types into one.
 */
export function homecoming({ run, readText, singers, queue, june, callBack = false, env = process.env, now = Date.now }) {
  const launch = launcher({ run, readText });

  async function ask(args) {
    const { code, stdout } = await run(core, args);
    if (code !== 0) throw Error("Herdr did not answer");
    return JSON.parse(stdout);
  }

  async function look() {
    const saved = singers();
    if (!saved?.people || !saved.seats) throw Error("Can't read who sits where");
    const { terminals } = await ask(["ls", "--json"]);
    if (!Array.isArray(terminals)) throw Error("Herdr did not answer");
    const all = (await leavers(env)).filter(({ person }) => !person.sessions.includes(june));
    return all.map((one) => {
      const at = terminals.filter(
        ({ address, state }) =>
          state === "live" && !saved.seats[address]?.unsure && saved.seats[address]?.session === one.session,
      );
      // A terminal that last held them is open, and the roster can't say what is in it now.
      const unsure = terminals.some(({ address, state }) => state === "live" && saved.seats[address]?.unsure && saved.seats[address].session === one.session);
      return { ...one, saved, terminals, at, unsure };
    });
  }

  function stateOf({ person, session, released, sent, same, awaited, at }) {
    if (at.length > 1) return null;
    const [here] = at;
    if (sent && !here) {
      const canCall = callBack === true && !!sent.way;
      return { state: "away", canCall, ...(canCall ? {} : { command: resumeCommand(person.app, session, sent.folder) }) };
    }
    if (sent) return resting(here.status) && here.address === sent.address && here.turn === sent.turn ? { state: "home", where: placeOf(here) } : null;
    if (!here) return null;
    if (!same) return { state: "held", why: "Their handoff changed or went missing after they signalled." };
    if (awaited) return { state: "held", why: "Another singer is still waiting for their release." };
    if (!released) return { state: "waiting" };
    return resting(here.status) ? { state: "ready" } : { state: "held", why: "They’re busy again." };
  }

  function show(one) {
    const stands = stateOf(one);
    if (!stands) return [];
    const { person, ready, saved, at } = one;
    const address = at[0]?.address ?? null;
    const own = { people: { p: person }, seats: { p: { person: "p" } } };
    const drawn = address
      ? singer(saved, { address, app: at[0].agent, status: at[0].status })
      : singer(own, { address: "p", app: person.app, status: "idle" });
    return [{ id: ready.id, name: person.name, face: drawn?.face ?? null, lead: ready.lead, address, ...stands, ...(one.unsure && { unsure: true }) }];
  }

  async function sendHome(one) {
    const { state, why } = stateOf(one) ?? {};
    if (state === "home") return;
    if (state !== "ready") throw refuse(why ?? "They haven’t both signalled and been released.");
    const { session, release, terminals, at } = one;
    const { address } = at[0];
    if (terminals.some(({ parent }) => parent === address)) throw refuse("A helper of theirs is still running.");
    const record = await ask(["get", address, "--json"]);
    const found = await identify(record, { address, run, read: readText });
    if (found?.session !== session) throw refuse("Can’t confirm which conversation is in their terminal.");
    const folder = found.folder ?? record.foreground.cwd;
    if (!found.path || !folder)
      throw refuse("Their conversation couldn’t be resumed later, so they stay.");
    if (!queue.clear(address)) throw refuse("A message is waiting for them, or the list of messages can’t be read.");
    const source = agentSource({ ...found, run, read: readText });
    if (!(await source.quietSince(timeOf(release.id))))
      throw refuse("Someone has written to them since they were released. They can signal again.");
    const last = await ask(["get", address, "--json"]);
    const same =
      last.state === "live" && last.created_ms === found.created && last.foreground?.pid === found.pid && last.turn === record.turn;
    if (!same || !resting(last.status?.state) || !queue.clear(address)) throw refuse("Something changed just now, so they stay.");
    await answerSignal(env, now, one, "home", { address, turn: last.turn, folder, way: wayBack(last, found.app, folder) });
  }

  async function call(one) {
    const { state, canCall } = stateOf(one) ?? {};
    if (state !== "away") throw refuse("They haven’t left, so there is nothing to start.");
    if (!canCall)
      throw refuse(callBack === true ? "They can only be resumed on the Mac." : "Calling back from the phone is off.");
    await launch(one.session, one.sent.way);
    await answerSignal(env, now, one, "stay");
  }

  async function stay(one) {
    if (!one.at.length) throw refuse("Their terminal has closed.");
    await answerSignal(env, now, one, "stay");
  }

  const acts = { home: sendHome, call, stay };
  let last = Promise.resolve();
  /** Does one thing for the singer whose signal has this ID, one at a time. */
  function act(id, name) {
    const next = last.then(async () => {
      const one = (await look()).find(({ ready }) => ready.id === id);
      if (!one) throw refuse("This has already changed.");
      await acts[name](one);
      return view();
    });
    last = next.catch(() => {});
    return next;
  }

  const view = async () => ({ singers: (await look()).flatMap(show) });
  return { view, act, acts: Object.keys(acts) };
}
