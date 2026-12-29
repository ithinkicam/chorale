export const SIDEBAR_STACK = "sidebar-view";
export const LIST_VIEW = "sidebar-list-view";
export const LOFT_VIEW = "sidebar-loft";

export function stalls(agents, spaces) {
  return spaces
    .map((s) => ({ id: s.id, name: s.name, agents: agents.filter((a) => a.space === s.id) }))
    .filter((s) => s.agents.length)
    .map((s) => ({ ...s, needs: s.agents.some((a) => a.status === "blocked") }));
}

export function seatName(agent) {
  if (agent.pane_name) return agent.pane_name;
  if (agent.tab_name && !/^\d+$/.test(agent.tab_name)) return agent.tab_name;
  const title = (agent.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, "").trim();
  if (title && !/^[~/]/.test(title) && !title.includes(" --")) return title;
  return agent.program?.name || agent.app || agent.address;
}

export function boardAgent(agents) {
  return agents.find((a) => a.focused) ?? agents.find((a) => a.status === "blocked") ?? agents[0] ?? null;
}

export function glance(items) {
  const since = items.slice(items.findLastIndex((it) => it.role === "you") + 1);
  const steps = since.filter((it) => it.role === "steps").reduce((n, it) => n + it.steps.length, 0);
  const reply = since.filter((it) => it.role === "agent").at(-1)?.text ?? null;
  return { steps, reply };
}

export function sidebarView(view, run) {
  run("layout.select", { stack: SIDEBAR_STACK, child: view === "loft" ? LOFT_VIEW : LIST_VIEW });
}
