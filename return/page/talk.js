// Lets Cami talk with someone about a project. It opens their conversation with a
// start in the message box, and she sends it from there. Nothing is sent, called
// back or launched here, and the Mac is asked who is running only when she taps.

/**
 * Finds the one running singer who has this name now. A project keeps only a
 * name, so any doubt about whose it is opens nobody.
 */
async function findSinger(name) {
  await readAgents();
  if (agentList.offline) return { why: agentList.offline + " Nobody was opened. You can try again." };
  const isJune = name === "June";
  const found = agentList.agents.filter((agent) => agent.name === name && (!isJune || agent.pinned));
  const choir = { label: "Open The choir", href: "?view=agents" };
  if (found.length > 1) return { why: "More than one singer is called " + name + " right now, so nobody was opened.", way: choir };
  const [agent] = found;
  if (agent?.remote) return { why: name + " runs on another Mac, so use Herdr’s Terminal there." };
  // A terminal can be given any name. Only a singer the Mac knows has a face.
  if (agent && (isJune || agent.face)) return { agent };
  if (agent) return { why: "A terminal is called " + name + ", but the Mac can’t say it’s the same singer. Nobody was opened.", way: choir };
  if (isJune && !(await juneIsAway())) return { why: "The Mac can’t tell right now whether June is running, so nobody was opened. You can try again." };
  if (isJune) return { why: "June isn’t running right now. If there’s a command to resume June on the Mac, it’s on June’s profile.", way: { label: "Open June’s profile", href: "?view=profile" } };
  await readHomeward();
  const gone = homeward.singers.filter((singer) => singer.name === name && singer.state === "away");
  if (!homeward.known || homeward.stale) return { why: name + " isn’t running, and the Mac can’t say right now how to bring them back. June may be able to help." };
  if (gone.length !== 1) return { why: name + " isn’t running, and there’s no sure way back to that conversation here. June may be able to help." };
  const [{ canCall, command }] = gone;
  if (canCall) return { why: name + " has gone home. You can call them back from The choir, under “Gone home”.", way: choir };
  if (command) return { why: name + " has gone home. This command resumes them on the Mac.", command };
  return { why: name + " has gone home, and no way back was written down. June may be able to help." };
}

/** Being off the list isn't enough: June's terminal may be open with the Mac unsure who is in it. */
async function juneIsAway() {
  try {
    const res = await fetch("api/june", { cache: "no-store", signal: AbortSignal.timeout(10000) });
    return res.ok && (await res.json()).running === false;
  } catch {
    return false;
  }
}

/** "Talk about this", for one project's page. `lead` is who worked on it last, if anyone wrote that down. */
function projectTalk(p) {
  const element = (tag, text, ...inside) => {
    const el = document.createElement(tag);
    el.append(...(text ? [text] : []), ...inside);
    return el;
  };
  const press = (label, act) => {
    const button = element("button", label);
    button.type = "button";
    button.onclick = () => act(button);
    return button;
  };
  const words = projectWords(p), lead = typeof p.lead === "string" ? p.lead.trim() : "";
  const names = [...new Set([lead, "June"])].filter((name) => name && name !== "Cami");
  const said = element("p"), way = element("div"), row = element("div");
  const section = element("section", "", element("h2", "Talk about this"));
  let looking = false;
  said.setAttribute("role", "status");
  said.hidden = way.hidden = true;
  row.className = way.className = "row";

  function wayBack({ way: link, command }) {
    if (link) {
      const a = element("a", link.label);
      a.className = "back";
      a.href = link.href;
      return [a];
    }
    return command ? [wrapped(element("code", command)), press("Copy the command", (button) => copyWords(command, button))] : [];
  }
  const wrapped = (el) => {
    el.style.overflowWrap = "anywhere";
    el.style.minWidth = "0";
    return el;
  };
  async function talkTo(name) {
    if (looking) return;
    looking = true;
    said.hidden = false;
    way.hidden = true;
    said.textContent = "Looking for " + name + "…";
    const answer = await findSinger(name);
    looking = false;
    // She may have gone somewhere else by now.
    if (!section.isConnected) return;
    if (answer.agent) return openWith(answer.agent, words);
    said.textContent = answer.why;
    way.replaceChildren(...wayBack(answer));
    way.hidden = !way.children.length;
  }

  row.append(...names.map((name) => press("Talk to " + name, () => talkTo(name))));
  row.firstChild.className = "main";
  const start = wrapped(element("p", words.trim()));
  start.style.whiteSpace = "pre-wrap";
  section.append(
    element("p", (names.length > 1 ? lead + " worked on this last. " : "") + "This opens a conversation with a start you can change. Nothing goes until you send it."),
    row, said, way,
    element("details", "", element("summary", "See the start"), start, press("Copy it", (button) => copyWords(words.trim(), button))),
  );
  return section;
}
