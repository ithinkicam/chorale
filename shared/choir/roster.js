import { seatOf, validPerson } from "./people.js";

const hats = new Map([
  ["lyra", "lyra"],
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

export function roster(agents, saved) {
  const rows = agents.map((a) => {
    const held = seatOf(saved, a.address);
    const seated = validPerson(held) && sameApp(held.app, a.app) ? held : null;
    const [pose, status] = states.get(a.status) ?? ["idle", "Unknown"];
    const hood = hats.get(a.app) ?? hats.get(a.program?.key) ?? null;
    const rehearsal = a.app === "lyra";
    const program = rehearsal ? "Neutrino 2 · Rehearsal" : a.program?.name || a.app || "Agent";
    return {
      address: a.address,
      face: rehearsal ? faceOf({skin: 0, hair: 0, style: 2, glasses: false, beard: false, moustache: false}) : seated ? faceOf(seated.face) : null,
      hood,
      pose,
      status,
      focused: a.focused,
      name: rehearsal ? "Lyra" : seated?.name ?? program,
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
