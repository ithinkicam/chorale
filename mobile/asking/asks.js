// Who has a request open, for the top of the list of agents. "Blocked" only says
// an agent has stopped for someone, so it counts as a request once the Mac has
// read choices on its screen. Nothing here can say that only Cami may answer.
const asks = { open: new Set(), seen: new Map(), at: 0 };
const isBlocked = (agent) => agent.status === "blocked" && !agent.stopped;
/** Old news is no news, as when the phone has been asleep. */
const asksKnown = () => !agentList.offline && Date.now() - asks.at < 20000;
const isAsking = (agent) => isBlocked(agent) && asksKnown() && asks.open.has(agent.address);
const agentLink = (agent) => agent.app === "lyra" && !agent.remote ? "./#rehearsal" : (agent.pinned ? "?view=live" : "?view=live&agent=" + encodeURIComponent(agent.address));

/**
 * Notes whether this agent has a request open. The note goes when the agent
 * moves on or she leaves the list, so a late answer lands nowhere.
 */
async function lookAt(agent) {
  if (agent.remote) return;
  if (!asks.seen.has(agent.address)) asks.seen.set(agent.address, { open: false, at: -Infinity });
  const note = asks.seen.get(agent.address);
  if (!note.open && Date.now() - note.at < 15000) return;
  const mine = (note.look = {});
  let open = false;
  note.at = Date.now();
  try {
    const res = await fetch(endpoint({ address: agent.pinned ? "" : agent.address }), {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    const { status, request } = res.ok ? await res.json() : {};
    const found = status === "blocked" ? requestFrom(request) : null;
    open = !!found?.choices.length && !found.answered;
  } catch {}
  if (note.look === mine) note.open = open;
}
/** Looks at each blocked agent. The answer is dropped if the list has moved on. */
async function readAsks() {
  const { agents, offline } = agentList, { seen } = asks, at = Date.now();
  if (offline) return;
  const blocked = agents.filter(isBlocked);
  for (const address of seen.keys())
    if (!blocked.some((agent) => agent.address === address)) seen.delete(address);
  await Promise.all(blocked.map(lookAt));
  if (agentList.agents !== agents || agentList.offline || asks.seen !== seen) return;
  asks.open = new Set(blocked.filter((agent) => seen.get(agent.address)?.open).map((agent) => agent.address));
  asks.at = at;
}
function asksNow() {
  const blocked = agentList.agents.filter(isBlocked);
  return { open: blocked.filter(isAsking), waiting: blocked.filter((agent) => !isAsking(agent)) };
}
/** Two short lines, so the list below never moves. */
function askWords() {
  if (agentList.offline) return ["Not up to date", "Can’t check requests"];
  if (!asksKnown()) return ["Checking…", "One moment"];
  const { open, waiting } = asksNow();
  if (open.length)
    return [
      open.length + (open.length === 1 ? " open request" : " open requests"),
      waiting.length ? waiting.length + " more waiting" : open.map((agent) => agent.name).join(", "),
    ];
  return waiting.length ? [waiting.length + " waiting", "Can’t tell what for"] : ["No open requests", "Nobody is waiting"];
}
function paintAsks(button) {
  askWords().forEach((words, i) => {
    if (button.children[i].textContent !== words) button.children[i].textContent = words;
  });
  button.classList.toggle("open", asksNow().open.length > 0);
}
// It keeps what it opened with, so nothing changes under a finger. A
// conversation shows what is true by then.
function showAsks(button) {
  const sheet = $("#openRequests"), [title, list, note, close] = sheet.children;
  const { open, waiting } = asksNow(), known = asksKnown();
  const row = (agent, words) => {
    const el = document.createElement(agent.remote ? "div" : "a");
    const name = document.createElement("b"), why = document.createElement("small");
    if (!agent.remote) el.href = agentLink(agent);
    name.textContent = agent.name;
    why.textContent = words;
    el.append(name, why);
    return el;
  };
  list.replaceChildren(
    ...(known
      ? [
          ...open.map((agent) => row(agent, "Has a request open")),
          ...waiting.map((agent) => row(agent, agent.remote ? "Waiting. Answer in Terminal." : "Waiting. Open it to see why.")),
        ]
      : []),
  );
  note.textContent = !known
    ? agentList.offline
      ? "Can’t reach the Mac, so this page can’t say who is waiting."
      : "Still checking. Close this and try again in a moment."
    : (list.children.length ? "" : "Nobody is waiting for an answer. ") + "Finished work, errors and usage stops aren’t counted.";
  list.onclick = (e) => {
    const link = e.target.closest("a");
    if (!link || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    sheet.close();
    go(link.href);
  };
  close.onclick = () => sheet.close();
  // Safari doesn’t focus a tapped button, so the dialog can’t give focus back by itself.
  sheet.onclose = () => button.isConnected && button.focus({ preventScroll: true });
  sheet.showModal();
  title.focus();
}
