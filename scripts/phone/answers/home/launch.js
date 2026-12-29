import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { identify } from "../../../phone-source.js";

const core = homedir() + "/.local/bin/herdr-core";
const window = homedir() + "/.local/bin/herdr-app";
const mark = "chorale.home";
const spaceLabel = "herdr.space";
const modelName = /^[a-z0-9][\w.[\]-]*$/i;

export const refuse = (why) => Object.assign(Error(why), { status: 409, why });

// These ask for nothing at all, so whatever the settings say instead is no looser.
// Any other mode or limit could fall back to looser settings, so it is refused.
const asksNothing = {
  claude: ["--dangerously-skip-permissions"],
  codex: ["--yolo", "--dangerously-bypass-approvals-and-sandbox"],
};

/**
 * The model a program was started with, as `{ model }`, or null when it was
 * started with anything that coming back without it could loosen.
 */
function startedWith(argv) {
  const program = argv?.[0]?.split("/").pop();
  if (!Object.hasOwn(asksNothing, program)) return null;
  let model = null;
  for (let i = 1; i < argv.length; i++) {
    const [flag, inline] = /^--[\w-]+=/.test(argv[i]) ? argv[i].split(/=(.*)/s) : [argv[i]];
    const value = () => inline ?? argv[++i];
    if (flag === "--") break;
    if (!flag.startsWith("-") || flag === "--no-daemon" || asksNothing[program].includes(flag)) continue;
    if (flag === "--model" || (program === "codex" && flag === "-m")) {
      model = value();
      if (!modelName.test(model ?? "")) return null;
    } else if (program === "claude" && ["--resume", "-r"].includes(flag)) value();
    else if (program === "claude" && ["--continue", "-c"].includes(flag)) continue;
    else return null;
  }
  return { model };
}

/** What it would take to bring this singer back, or null if the phone can't. */
export function wayBack(record, app, folder) {
  const started = startedWith(record.foreground?.argv);
  const space = record.labels?.[spaceLabel];
  return started && space && isAbsolute(folder) ? { app, folder, space, ...started } : null;
}

const commands = {
  "claude-code": (session, model) => ["claude", ...(model ? ["--model", model] : []), "--resume", session],
  // The roster reads the ID only from this position.
  codex: (session, model) => ["codex", "--no-daemon", "resume", session, ...(model ? ["-m", model] : [])],
};

// Before its first turn, a program that wasn't asked to resume holds nothing.
const untouched = ({ turn, foreground }) =>
  turn === 0 &&
  Array.isArray(foreground?.argv) &&
  !foreground.argv.some((a) => /^(?:-r|-c|--resume|--continue|resume|fork)(?:=|$)/.test(a));

/** Starts one conversation again, and only when it is open nowhere else in Herdr. */
export function launcher({ run, readText }) {
  async function ask(file, args) {
    const { code, stdout } = await run(file, args);
    if (code !== 0) throw Error("Herdr did not answer");
    return JSON.parse(stdout);
  }
  const terminals = async (...filter) => {
    const { terminals: found } = await ask(core, ["ls", ...filter, "--json"]);
    if (!Array.isArray(found)) throw Error("Herdr did not answer");
    return found;
  };
  const marked = (session) => terminals("--label", mark + "=" + session);

  async function check(session, { app, folder, space }) {
    if (!(await stat(folder).catch(() => null))?.isDirectory())
      throw refuse("Their folder has moved or gone. Resume them on the Mac.");
    const { spaces } = await ask(window, ["ls"]);
    if (!spaces?.some(({ id, machine }) => id === space && !machine))
      throw refuse("Their space in Herdr has closed. Resume them on the Mac.");
    for (const { address, agent } of await terminals()) {
      if (agent !== app || address.includes("/")) continue;
      const record = await ask(core, ["get", address, "--json"]);
      const found = await identify(record, { address, run, read: readText });
      if (found?.session === session) throw refuse("Their conversation is already open at " + address + ".");
      if (!found?.session && !untouched(record))
        throw refuse("Can’t tell which conversation " + address + " has open, so nothing was started.");
    }
    if ((await marked(session)).length) throw refuse("They may already be on their way. Look on the Mac.");
  }

  return async (session, way) => {
    await check(session, way);
    // Herdr keeps a name unique, so two calls at once can't both start.
    await run(
      core,
      [
        "run", "--bg", "--json", "--no-notify", "--no-parent",
        "--name", "back-" + session.slice(0, 13),
        "--cwd", way.folder,
        "--label", spaceLabel + "=" + way.space,
        "--label", mark + "=" + session,
        "--", ...commands[way.app](session, way.model),
      ],
      { timeout: 20000 },
    ).catch(() => null);
    const started = await marked(session).catch(() => []);
    if (started.length !== 1) throw refuse("Can’t confirm that they started. Look on the Mac before trying again.");
    return started[0].address;
  };
}
