import { recipient } from "./delivery.js";

export function active(focus, list) {
  const agent = recipient(focus, list);
  if (!agent || agent.tab !== focus.tab) return null;
  return agent;
}
export function sessionKey(agent) {
  return (
    agent &&
    JSON.stringify([agent.address, agent.tab, agent.app, agent.program?.key])
  );
}
const viewsKey = "chorale-dev.conversations";
export function showing(agent, shared) {
  return !!agent && shared(viewsKey)?.[sessionKey(agent)] === true;
}
export function switchMode(agent, conversation, shared, setShared, run) {
  const prefs = { ...shared(viewsKey) };
  if (agent) {
    if (conversation) prefs[sessionKey(agent)] = true;
    else delete prefs[sessionKey(agent)];
    setShared(viewsKey, prefs);
  }
  select(!!agent && conversation, run);
}
export function select(conversation, run) {
  run("layout.select", {
    stack: "chorale-work",
    child: conversation ? "chorale-reader" : "main",
  });
}

const wordsKey = "chorale-dev.words-only";
function identity({ target, conversation, history }) {
  return typeof conversation === "string" && conversation && (!history || conversation === history.path)
    ? JSON.stringify([target.app, conversation]) : null;
}
function choices(shared) {
  const ids = shared(wordsKey);
  return Array.isArray(ids) ? ids.filter(id => typeof id === "string").slice(-100) : [];
}
export function plainView(state, shared) {
  const id = identity(state);
  return !!id && choices(shared).includes(id);
}
export function togglePlain(state, shared, setShared) {
  const id = identity(state);
  if (!id) return;
  const ids = choices(shared);
  state.figure = null;
  setShared(wordsKey, ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id].slice(-100));
}
