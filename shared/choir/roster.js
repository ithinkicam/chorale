import { isLyra, lyra as herself, lyraFace } from "./cast.js";
import { seatOf, validPerson } from "./people.js";

const hats = new Map([
  ["codex", "codex"],
  ["claude-code", "claude"],
  ["claude", "claude"],
  ["agy", "antigravity"],
  ["antigravity", "antigravity"],
  ["opencode", "opencode"],
]);
const states = new Map([
  ["working", ["working", "Working"]],
  ["blocked", ["waiting", "Waiting"]],
  ["done", ["done", "Done"]],
  ["idle", ["idle", "Idle"]],
]);

const sameApp = (a, b) => !a || !b || a === b;
const faceOf = ({ skin, hair, style, glasses, beard, moustache }) => ({
  skin,
  hair,
  style,
  glasses,
  beard,
  moustache,
});

/** Herdr's agents with their terminals' own names, which it lists apart. */
export const named = (agents, terminals) => {
  const names = new Map(terminals.map(({ address, name }) => [address, name]));
  return agents.map((agent) => ({ ...agent, name: names.get(agent.address) ?? null }));
};

/** Whose words belong to an agent: its seat's singer, or Lyra, who has no seat. */
export const personAt = (saved, { address, app, name }) =>
  isLyra({ app, name }) ? herself : seatOf(saved, address);

export function roster(agents, saved) {
  const rows = agents.map((a) => {
    const held = seatOf(saved, a.address);
    const seated = validPerson(held) && sameApp(held.app, a.app) ? held : null;
    const [pose, status] = states.get(a.status) ?? ["idle", "Unknown"];
    const lyra = isLyra({ app: a.app, name: a.name ?? a.pane_name });
    const hood = lyra ? "lyra" : hats.get(a.app) ?? hats.get(a.program?.key) ?? null;
    const program = a.program?.name || a.app || "Agent";
    return {
      address: a.address,
      face: lyra ? lyraFace : seated ? faceOf(seated.face) : null,
      hood,
      pose,
      status,
      focused: a.focused,
      name: lyra ? "Lyra" : seated?.name ?? program,
      title:
        a.pane_name ||
        [a.tab_name, a.space_name].find(
          (label) => label && !/^(?:\d+|~|\/)$/.test(label.trim()),
        ) ||
        a.program?.name ||
        a.app ||
        "Session",
      program,
    };
  });
  return { rows };
}
