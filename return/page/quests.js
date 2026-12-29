import { guide } from "../projects/guide.js";

const labels = {
  "under way": "◉ Under way", resting: "◐ Resting", waiting: "◷ Waiting",
  done: "✓ Landed", "let go": "Retired",
};

export function questInfo(p) {
  const item = Object.hasOwn(guide, p.id) ? guide[p.id] : {};
  return {
    ...item, group: p.group || (Object.hasOwn(guide,p.id) ? "Chorale" : ""),
    label: [item.blocker ? "× Blocked" : labels[p.state], item.lead || p.lead].filter(Boolean).join(" · "),
  };
}

export function projectGroups(projects) {
  const groups = new Map();
  const order = Object.keys(guide);
  for (const p of projects) {
    const group = questInfo(p).group;
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(p);
  }
  const chorale = groups.get("Chorale");
  const rank = p => order.includes(p.id) ? order.indexOf(p.id) : order.length;
  chorale?.sort((a,b) => rank(a) - rank(b));
  return groups;
}

export function suggestions(projects) {
  return Object.entries(guide).flatMap(([id, item]) => {
    const project = projects.find(p => p.id === id);
    return item.next && project && !["done","let go"].includes(project.state)
      ? [{id, text:item.next, lead:item.lead}] : [];
  }).slice(0,3);
}
