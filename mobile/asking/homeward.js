// Who is going home, under the list of agents. The Mac decides who may go, and
// says why when someone can't. Nothing here closes a terminal.
const homeward = { singers: [], known: false, stale: false, trouble: "", busy: false };
const homeStates = ["waiting", "held", "ready", "home", "away"];
const homewardFrom = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((s) => typeof s?.id === "string" && typeof s.name === "string" && homeStates.includes(s.state))
    .map((s) => ({
      id: s.id,
      name: s.name,
      face: faceURL(s.face),
      address: typeof s.address === "string" ? s.address : null,
      lead: String(s.lead ?? "Their lead"),
      state: s.state,
      why: typeof s.why === "string" ? s.why : "",
      canCall: s.canCall === true,
      command: typeof s.command === "string" ? s.command : "",
      where: typeof s.where === "string" ? s.where : "",
    }));
async function askHome(body) {
  const res = await fetch("api/home", {
    cache: "no-store",
    signal: AbortSignal.timeout(body ? 60000 : 8000),
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify(body),
    }),
  });
  if (res.status === 409) throw Error((await res.json()).why);
  if (!res.ok) throw res.status;
  const { singers } = await res.json();
  if (!Array.isArray(singers)) throw 0;
  Object.assign(homeward, { singers: homewardFrom(singers), known: true, stale: false });
}
async function readHomeward() {
  if (homeward.busy) return;
  try {
    await askHome();
  } catch (error) {
    if (error === 403 || error === 404) Object.assign(homeward, { singers: [], known: false });
    homeward.stale = homeward.known;
  }
}
/** Off the list only while the Mac still says so, and they rest with nothing waiting. */
const isAway = (agent, counts) =>
  !homeward.stale &&
  !agent.pinned &&
  ["idle", "done"].includes(agent.status) &&
  !counts[agent.address] &&
  homeward.singers.some((s) => s.state === "home" && s.address === agent.address);
const homeWords = ({ state, lead, why, canCall, where }) =>
  ({
    waiting: "Says the work is over. " + lead + " hasn’t agreed yet.",
    ready: "Work is over, and " + lead + " agrees.",
    held: why,
    home: "Their terminal is still open on the Mac" + (where && ", at " + where) + ".",
    away: canCall ? "Their terminal has closed. Calling back opens their conversation again." : "Their terminal has closed. Resume them on the Mac with this command.",
  })[state];
const homeActs = ({ state, canCall }) =>
  ({
    waiting: [["stay", "Keep here"]],
    held: [["stay", "Keep here"]],
    ready: [["home", "Send home"], ["stay", "Keep here"]],
    home: [["stay", "Call back"]],
    away: canCall ? [["call", "Call back"]] : [["copy", "Copy"]],
  })[state];
const homeDone = { home: " has gone home.", stay: " is staying.", call: " is on the way back." };
// The phone can't see what is typed on the Mac, so the last look has to be hers.
const byHand =
  "You can leave a terminal open, or close it on the Mac. First check that nothing is typed there and nothing new has come in, because Herdr doesn’t ask and unsent words are lost. " +
  "Then click its pane and press Command Shift W. Command W would close the whole tab. The way to bring them back will be here afterwards.";
/** A message begun on this phone would be left behind. */
function unsentHere(address) {
  const c = chat(address);
  return !!(c.draft.trim() || c.unsure || c.pending || c.photos.images.length || c.photos.loading);
}
function homewardSection(reload) {
  const section = document.createElement("section");
  const title = document.createElement("h2"), list = document.createElement("ul");
  const gone = document.createElement("details"), count = document.createElement("summary"), goneList = document.createElement("ul");
  const trouble = document.createElement("p");
  section.className = "homeward";
  title.textContent = "Going home";
  trouble.setAttribute("role", "status");
  const closing = document.createElement("small");
  closing.textContent = byHand;
  gone.append(count, goneList, closing);
  section.append(title, trouble, list, gone);
  let painted;
  async function act(singer, name, button) {
    if (homeward.busy) return;
    if (name === "copy") return void copyWords(singer.command, button);
    homeward.trouble = "";
    if (name === "home" && unsentHere(singer.address)) {
      homeward.trouble = "You have an unsent message to " + singer.name + ". Send or clear it first.";
      return paint();
    }
    homeward.busy = true;
    paint();
    try {
      await askHome({ id: singer.id, act: name });
      tell(singer.name + (name === "stay" && singer.state === "home" ? " is back." : homeDone[name]));
    } catch (error) {
      homeward.trouble =
        singer.name + ": " + (error instanceof Error && error.name === "Error" ? error.message : "Not confirmed. Look at the list before trying again.");
    }
    homeward.busy = false;
    await reload();
    paint();
    rest(title.hidden ? count : title);
  }
  function row(singer) {
    const li = document.createElement("li");
    const words = document.createElement("div"), buttons = document.createElement("div");
    const name = document.createElement(singer.address ? "a" : "b"), state = document.createElement("small");
    if (singer.address) name.href = agentLink(singer);
    name.textContent = singer.name;
    state.textContent = homeWords(singer);
    words.append(name, state);
    if (singer.command) {
      const command = document.createElement("code");
      command.textContent = singer.command;
      words.append(command);
    }
    for (const [act_, label] of homeActs(singer)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", label + ": " + singer.name);
      button.onclick = () => act(singer, act_, button);
      buttons.append(button);
    }
    words.append(buttons);
    li.append(avatar(singer.face, singer.name), words);
    return li;
  }
  function paint() {
    const next = JSON.stringify(homeward);
    if (next === painted) return false;
    painted = next;
    const away = homeward.singers.filter(({ state }) => ["home", "away"].includes(state));
    list.replaceChildren(...homeward.singers.filter((s) => !away.includes(s)).map(row));
    goneList.replaceChildren(...away.map(row));
    count.textContent = "Gone home · " + away.length;
    gone.hidden = !away.length;
    closing.hidden = !away.some(({ state }) => state === "home");
    title.hidden = away.length === homeward.singers.length && !homeward.trouble;
    section.hidden = !homeward.singers.length && !homeward.trouble;
    write(trouble, homeward.trouble || (homeward.stale ? "Can’t check this just now." : ""));
    section.inert = homeward.busy || homeward.stale;
    return true;
  }
  return { section, paint };
}
