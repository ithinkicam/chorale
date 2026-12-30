const $ = (s) => document.querySelector(s);
const app = $("#app");
const paths = {
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  back: "M15 5l-7 7 7 7",
  send: "M12 20V4M5 11l7-7 7 7",
  photo:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 17l6-6 5 5 2-2 4 4M16 7a1.3 1.3 0 1 0 .1 0",
};
const icon = (k) => iconFrom(paths[k]);
const faceURL = (value) =>
  typeof value === "string" && /^api\/faces\/[\w.-]+\.svg$/.test(value)
    ? value
    : null;
function letter(name) {
  const el = document.createElement("span");
  el.className = "avatar";
  el.setAttribute("aria-hidden", "true");
  el.textContent = (name.match(/\p{L}/u)?.[0] || name.charAt(0)).toUpperCase();
  return el;
}
function avatar(src, name) {
  if (!src) return letter(name);
  const img = new Image();
  img.className = "avatar";
  img.alt = "";
  img.draggable = false;
  img.onerror = () => img.replaceWith(letter(name));
  img.src = src;
  return img;
}
const sizes = [17, 20, 23, 26, 30];
let size = 1,
  current,
  onLayout = () => {};
try {
  const saved = Number(localStorage.getItem("choraleSize"));
  if (sizes.includes(saved)) size = sizes.indexOf(saved);
} catch {}
const aa =
  '<button class="aa" aria-label="Settings">' + icon("settings") + "</button>";
const status = (s) =>
  '<span class="status ' +
  ({ Asking: "wait", Working: "work", Done: "done" }[s] || "") +
  '">' +
  s +
  "</span>";
const saved = savedDrafts(
  (() => {
    try {
      return localStorage;
    } catch {}
  })(),
);
const chats = new Map();
function chat(address) {
  if (!chats.has(address)) {
    const c = {
      address,
      name: address ? (agentList.agents.find((a) => a.address === address)?.name ?? "") : "June",
      face: null,
      app: "",
      profile: null,
      key: null,
      draft: "",
      drafts: new Map(),
      turns: [],
      shown: [],
      status: "Connecting…",
      canSend: false,
      canQueue: false,
      queue: noQueue,
      held: { at: 0, items: new Map() },
      own: null,
      acting: false,
      acts: 0,
      stopped: false,
      canSendAnyway: false,
      request: null,
      answering: false,
      settling: false,
      transcript: true,
      terminalOnly: false,
      readOnly: false,
      away: false,
      offline: "",
      notice: "",
      pending: false,
      polling: false,
      drawn: false,
      follow: true,
      spot: null,
      bookmark: savedPlace(address),
      photos: photoDraft(),
      paint: () => {},
    };
    c.draftKey = saved.last(address);
    c.draft = saved.get(c.draftKey);
    c.spot = c.bookmark.get();
    chats.set(address, c);
  }
  return chats.get(address);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isSession = (value) => typeof value === "string" && uuid.test(value);
const isWords = (value) => value === null || typeof value === "string";
// Absent for an agent with no singer on record.
function termsFrom(value) {
  const { gender, pronouns } = value ?? {};
  return isWords(gender) && isWords(pronouns) ? { gender, pronouns } : null;
}
function profileFrom(value) {
  const { command, session, earlier, terms, story } = value ?? {};
  return (command === null ||
    (typeof command === "string" && !/\p{Cc}/u.test(command))) &&
    (session === null || isSession(session)) &&
    Array.isArray(earlier) &&
    earlier.every(isSession)
    ? { command, session, earlier, terms: termsFrom(terms), story: storyFrom(story) }
    : null;
}
const who = (c) => c.name || c.address;
const endpoint = (c) =>
  c.address ? "api/agents/" + encodeURIComponent(c.address) : "api/june";
const repaint = (c) => {
  if (current === c) c.paint();
  checkGlance();
  placeUpdate();
};
const slot = (c) => c.draftKey || c.key;
// The same draft can be open in another tab, or on the React page. What was sent or written there is followed here,
// so it can't go twice. Words that are only here are never replaced.
function follow(c, key, was) {
  const now = saved.get(key);
  if (c.drafts.get(key) === was) c.drafts.set(key, now);
  if (c.draftKey !== key) return;
  if (c.draft === was) c.draft = now;
  repaint(c);
}
addEventListener("storage", (event) => {
  const change = saved.changed(event);
  if (!change) return;
  for (const c of chats.values())
    if (!change.queued) follow(c, change.key, change.was);
});
// Going back can bring this page out of storage as she left it, having heard nothing since.
addEventListener("pagehide", () => {
  for (const c of chats.values()) c.asLeft = saved.get(c.draftKey);
});
addEventListener("pageshow", ({ persisted }) => {
  if (!persisted) return;
  for (const c of chats.values()) {
    if (!c.draftKey) continue;
    follow(c, c.draftKey, c.asLeft);
  }
});
function clearSent(c, text) {
  if (c.draft === text) {
    c.draft = "";
    saved.set(c.draftKey, "");
  }
  c.photos.clear();
  c.follow = true;
}
const inBox = ({ draft, photos }) => ({ text: draft, images: photos.images, loading: photos.loading });
const unanswered = (c) => ({ own: c.own?.key === c.draftKey ? c.own : null, shared: saved.unsure(c.draftKey) });
// Its reply was lost, but the Mac says it has the message.
function settleUnsure(c) {
  const done = !c.pending && settle(unanswered(c), c.queue.received, inBox(c));
  if (!done) return;
  if (done.own) c.own = null;
  if (done.shared) saved.setUnsure(c.draftKey, null);
  if (!done.text && c.draft) {
    c.draft = "";
    saved.set(c.draftKey, "");
  }
  if (!done.left) clearSent(c, "");
  c.notice = done.left ? "The earlier message was queued. This draft is kept." : "Queued.";
}
// A start for one singer's message box, until the Mac says who is there.
let prepared = null;
/** Opens this singer's conversation, with `text` in the box if nothing is there yet. It never sends. */
function openWith(agent, text) {
  go(agentLink(agent));
  prepared = { c: current, name: agent.name, text };
}
/** Only a session the Mac has just named gets the start, and nothing she wrote is replaced. */
function placeStart(c, session) {
  if (prepared?.c !== c || !session || c.pending || c.terminalOnly || c.readOnly || !c.transcript) return;
  const { name, text } = prepared;
  prepared = null;
  // What was said of an earlier draft still matters.
  const earlier = c.notice.endsWith("not carried over.") ? c.notice + " " : "";
  if (c.name !== name) c.notice = earlier + "This is " + who(c) + " now, not " + name + ", so nothing was put in the box.";
  else if (c.draft !== text && (c.draft || c.own || saved.unsure(session) || c.photos.images.length || c.photos.loading))
    c.notice = earlier + "You’d already started a message here, so it was left alone. You can copy the project’s words from its page.";
  else {
    c.draft = text;
    saved.set(session, text);
    c.notice = earlier + "The project is in the box. Change it as you like. Nothing goes until you send it.";
  }
}
/**
 * Tells the Mac this conversation is in front of her, so it needn't say its singer
 * has finished. If the last look found no conversation, or it wasn't drawn, it may
 * not be, so nothing is said.
 */
const showing = (c) =>
  thisPhone && c.drawn && current === c && !document.hidden && !$("dialog[open]") && new URLSearchParams(location.search).get("view") === "live"
    ? { "X-Chorale-Showing": thisPhone }
    : {};
async function poll(c) {
  if (c.local) return c.look();
  clearTimeout(c.timer);
  if (c.polling) return;
  c.polling = true;
  const { acts } = c, headers = showing(c);
  let read = false, arrived = false;
  c.drawn = false;
  try {
    const res = await fetch(endpoint(c), {
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw res.status;
    const next = await res.json();
    // Asked for before Cami sent, answered or changed the list, so it would undo that here.
    if (acts !== c.acts) return;
    const name = c.address ? next.name : (next.name ?? "June");
    if (
      typeof next.key !== "string" ||
      typeof next.status !== "string" ||
      typeof name !== "string" ||
      !name ||
      name === "Cami" ||
      (next.stop !== undefined &&
        next.stop?.until !== null &&
        !Number.isFinite(next.stop?.until)) ||
      !Array.isArray(next.turns) ||
      !next.turns.every(
        (t) =>
          typeof t?.text === "string" &&
          (t.images === undefined ||
            (Array.isArray(t.images) && t.images.every((id) => /^[a-f0-9]{32}$/.test(id)))) &&
          (t.id === undefined || typeof t.id === "string") &&
          (t.note === true
            ? typeof t.by === "string" && t.by && t.by !== "Cami"
            : t.stop === true
              ? t.by === name
              : ["Cami", name].includes(t.by)),
      )
    )
      throw 0;
    c.name = name;
    c.face = faceURL(next.face);
    c.app = typeof next.app === "string" ? next.app : "";
    c.profile = profileFrom(next.profile);
    const draftKey =
      typeof next.draftKey === "string" && next.draftKey ? next.draftKey : null;
    // A null key means the session is unknown for now, so the last real key stays.
    const changed = draftKey
      ? c.draftKey && c.draftKey !== draftKey
      : !c.draftKey && c.key !== null && c.key !== next.key;
    if (changed) {
      if (current === c) aloud.stop();
      c.drafts.set(slot(c), c.draft);
      c.notice =
        c.draft || c.photos.images.length
          ? who(c) + "’s session changed. Your earlier draft was not carried over."
          : "";
      c.draft = c.drafts.get(draftKey || next.key) || saved.get(draftKey);
      const notice = c.notice;
      c.photos.clear();
      c.notice = notice;
      c.follow = true;
      c.shown = [];
      c.held.items.clear();
    } else if (draftKey && !c.draftKey && !c.draft)
      c.draft = saved.get(draftKey);
    if (draftKey) {
      c.draftKey = draftKey;
      saved.remember(draftKey, c.address);
      saved.prune(draftKey);
    }
    c.photos.enabled = next.photos === true;
    c.terminalOnly = !!c.address && next.terminalOnly === true;
    c.readOnly = next.readOnly === true;
    c.transcript = !c.address || next.transcript === true;
    c.away = next.running === false;
    c.unsure = next.running === null;
    c.key = next.key;
    c.left = next.left;
    c.turns = next.turns;
    c.status = next.status;
    c.settling = false;
    c.stopped = !!next.stop;
    c.canSendAnyway =
      next.canSendAnyway === true && c.stopped && c.transcript && !c.terminalOnly && !c.readOnly;
    c.canSend =
      next.canSend === true &&
      next.status !== "blocked" &&
      c.transcript &&
      !c.terminalOnly &&
      !c.readOnly;
    c.canQueue =
      next.canQueue === true && c.transcript && !c.terminalOnly && !c.readOnly;
    c.queue = queueFrom(next.queue);
    const delivery = handedOver(c.held, c.queue, c.turns);
    arrived = delivery.arrived;
    if (arrived && !c.queue.waiting.length && c.notice === "Queued.")
      c.notice = sentNotice(delivery.landed, who(c));
    settleUnsure(c);
    placeStart(c, draftKey);
    c.request = next.status === "blocked" ? requestFrom(next.request) : null;
    c.offline = "";
    read = c.transcript && c.turns.length > 0;
  } catch (error) {
    if (acts !== c.acts) return;
    c.request = null;
    c.canSend = false;
    c.canQueue = false;
    // A missed refresh says nothing about the note. Being refused, or gone, does.
    if (error === 403 || error === 404) c.left = null;
    c.status = "Not connected";
    c.stopped = false;
    c.canSendAnyway = false;
    c.offline =
      (error === 403
        ? "Access to " + who(c) + " was refused (403)."
        : error === 404 && c.address
          ? "This agent is no longer running, or Herdr doesn’t list it."
          : "Can’t reach " + who(c) + ".") +
      (c.turns.length || c.queue.waiting.length || c.queue.aside.length ? " Messages shown may be out of date." : "");
  } finally {
    c.polling = false;
    // Set first, so a mistake in drawing the page can't stop its updates.
    if (current === c) c.timer = setTimeout(() => poll(c), acts === c.acts ? 4000 : 0);
    // She may be writing by now, or listening to a reply.
    arrived &&= current === c && c.follow && !c.pending && !c.draft && !c.photos.images.length && !aloud.reading;
    if (arrived) void acknowledge(c);
    repaint(c);
    c.drawn = read;
  }
}
async function sendLive(c, anyway = false) {
  if (c.local) return c.say();
  const { key, draft: text, draftKey, photos } = c;
  const sentFrom = slot(c);
  const images = photos.images;
  const later = !anyway && c.canQueue;
  if (
    c.pending ||
    c.acting ||
    !(anyway ? c.canSendAnyway : later || c.canSend) ||
    photos.loading ||
    (!text.trim() && !images.length) ||
    (images.length && !photos.enabled)
  )
    return;
  aloud.stop();
  c.pending = true;
  c.notice = later ? "Queueing…" : "Sending…";
  repaint(c);
  let seen = false;
  // The same message tried again keeps its name, so the Mac takes it once.
  const id = (later && nameToRepeat(unanswered(c), inBox(c))) || crypto.randomUUID();
  if (later) {
    saved.setUnsure(draftKey, { id, text, ...(images.length && { photos: images.length }) });
    // Only this page has its photos. Without storage, only this page has its name.
    c.own = images.length || saved.unsure(draftKey)?.id !== id ? { key: draftKey, id, text, images } : null;
  }
  try {
    const res = await fetch(endpoint(c), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify({
        key,
        text,
        images,
        id,
        ...(later ? { queue: true } : {}),
        ...(draftKey ? { draftKey } : {}),
        ...(anyway ? { anyway } : {}),
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw res.status;
    const reply = await res.json().catch(() => ({}));
    c.acts++;
    if (later) saved.setUnsure(draftKey, null);
    if (slot(c) !== sentFrom) {
      c.drafts.delete(sentFrom);
      if (saved.get(draftKey) === text) saved.set(draftKey, "");
      c.notice = later
        ? "Queued for the earlier session."
        : sentNotice(reply?.landed, who(c), true);
    } else {
      if (later) c.own = null;
      // Sending goes to the end, so ask first whether she was reading further up.
      seen = !later && c.follow;
      clearSent(c, text);
      c.notice = later ? "Queued." : sentNotice(reply?.landed, who(c));
    }
    if (later && current === c) poll(c);
  } catch (error) {
    c.notice =
      (slot(c) === sentFrom ? "" : "Earlier session: ") +
      (error === 409
        ? "This chat changed. Your draft is kept. Reload if this keeps happening."
        : error === 429
        ? "Twenty messages are already held here. Your draft is kept."
        : error >= 400 && error < 500
        ? "Not sent (" + error + "). Your draft is kept."
        : later
        ? "Not confirmed. Your draft is kept. Trying again won’t add it twice."
        : "Send not confirmed. Your draft is kept. Check the conversation before sending again.");
  } finally {
    c.pending = false;
    // Before anything is drawn, so the strip above the box is kept for the singer.
    if (seen && current === c) void acknowledge(c);
    repaint(c);
  }
}
const aloud = readAloud(() => {
  if (current?.paint) current.paint();
});
// Edit and Remove. The Mac keeps an edited message until its words are here.
async function changeQueue(c, kind, item) {
  if (c.pending || c.acting) return;
  const { photos } = c;
  if (kind === "edit" && (c.draft.trim() || photos.images.length || photos.loading)) {
    c.notice = "Send or clear this draft first.";
    return repaint(c);
  }
  aloud.stop();
  const from = slot(c);
  c.acting = true;
  c.notice = "";
  repaint(c);
  try {
    if (kind === "edit") {
      const { text, images } = await askQueue({ edit: item.id });
      if (slot(c) !== from) return;
      c.draft = text;
      saved.set(c.draftKey, text);
      photos.restore(images);
    }
    await askQueue({ remove: item.id });
    c.queue = without(c.queue, item.id);
    c.held.items.delete(item.id);
    tell(kind === "edit" ? "It’s in the message box." : "Removed.");
  } catch (error) {
    c.notice = queueTrouble(error);
  } finally {
    c.acts++;
    c.acting = false;
    repaint(c);
    if (current === c) {
      // She may have opened the profile, which has no list.
      rest($("#queue:not([hidden]) summary") ?? $("h1"));
      poll(c);
    }
  }
}
const agentList = { queue: { counts: {}, unsent: [], problem: "" }, agents: [], order: [], offline: "", loaded: false, y: 0, asked: 0, heard: 0 };
const herdrStates = {
  idle: "Idle",
  working: "Working",
  done: "Done",
  error: "Stopped",
};
const agentWord = (agent) =>
  agent.stopped
    ? "Out of usage"
    : isAsking(agent)
      ? "Asking"
      : isBlocked(agent)
        ? "Waiting"
        : herdrStates[agent.status] || "Unknown";
/** The same words as the list, inside one agent's own pages. */
const chatWord = (c) =>
  c.stopped
    ? "Out of usage"
    : c.status !== "blocked"
      ? herdrStates[c.status] || c.status
      : c.request?.choices.length && !c.request.answered
        ? "Asking"
        : "Waiting";
const lyra = lyraChat(chat("#lyra"));
const rehearsal = lyraChat(chat("#rehearsal"), true);
/** Each agent keeps the place it was first seen in, so a row is where she left it. */
function inPlace(agents) {
  const here = new Map(agents.map((agent) => [agent.address, agent]));
  agentList.order = [...new Set([...agentList.order, ...here.keys()])];
  return agentList.order.filter((address) => here.has(address)).map((address) => here.get(address));
}
async function readAgents() {
  const turn = ++agentList.asked;
  // An older look can land after a newer one, and is no longer news.
  const late = () => turn < agentList.heard || !(agentList.heard = turn);
  try {
    const res = await fetch("api/agents", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw res.status;
    const { agents, queue } = await res.json();
    if (
      !Array.isArray(agents) ||
      !agents.every(
        (a) =>
          typeof a?.address === "string" &&
          typeof a.name === "string" &&
          typeof a.status === "string",
      )
    )
      throw 0;
    if (late()) return;
    agentList.agents = agents.map((a) => ({
      app: typeof a.app === "string" ? a.app : "",
      address: a.address,
      name: a.name,
      face: faceURL(a.face),
      status: a.status,
      where: typeof a.where === "string" ? a.where : "",
      remote: a.remote === true,
      pinned: a.pinned === true,
      stopped: a.stopped === true,
    }));
    agentList.queue = {
      counts: queue?.counts ?? {},
      unsent: (Array.isArray(queue?.unsent) ? queue.unsent : []).map((u) => ({
        name: String(u.name),
        items: itemsFrom(u.items),
      })),
      problem: typeof queue?.problem === "string" ? queue.problem : "",
    };
    agentList.offline = "";
    agentList.loaded = true;
  } catch (error) {
    if (late()) return;
    agentList.offline =
      error === 403
        ? "Access to the agent list was refused (403)."
        : "Can’t reach the Mac.";
  }
}
async function copyWords(words, button) {
  try {
    await navigator.clipboard.writeText(words);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Couldn’t copy";
  }
  tell(button.textContent + ".");
  return button.textContent;
}
function agentsView() {
  app.innerHTML =
    '<header><div class="title"><h1>The choir</h1></div>' +
    aa +
    camiLink +
    '</header><button id="asking" aria-haspopup="dialog"><b></b> <span></span></button><main class="list agents"></main><footer class="places">' +
    nav("agents") +
    "</footer>";
  const main = $("main"), asking = $("#asking");
  const shelf = document.createElement("a");
  shelf.className = "toProjects";
  shelf.href = projectLink();
  shelf.textContent = "Projects";
  const toLyra = lyraRow();
  let painted;
  asks.at = 0;
  asks.seen = new Map();
  asking.onclick = () => showAsks(asking);
  homeward.trouble = "";
  const home = homewardSection(() => load());
  const plans = usageSection();
  const alarm = document.createElement("div");
  alarm.setAttribute("role", "status");
  alarm.words = "";
  main.append(alarm);
  // The same rows stay, so a finger, a screen reader and the faces keep their place.
  const kept = new Map();
  const keep = (key, make) => {
    if (!kept.has(key)) kept.set(key, make());
    return kept.get(key);
  };
  const note = (text, kind) => {
    const p = document.createElement("p");
    p.className = kind;
    p.textContent = text;
    return p;
  };
  // No conversation is left to edit these in, so the words can be copied.
  function unsentTo({ name, items }) {
    const section = document.createElement("section");
    section.className = "unsent";
    const heading = document.createElement("h2");
    heading.textContent = "Not sent to " + name;
    const list = document.createElement("ul");
    const copy = async (item, button) => {
      const label = await copyWords(item.text, button);
      button.setAttribute("aria-label", button.getAttribute("aria-label").replace(/^[^:]*/, label));
    };
    const remove = async (item, button) => {
      list.inert = true;
      agentList.trouble = "";
      try {
        await askQueue({ remove: item.id });
        tell("Removed.");
      } catch (error) {
        agentList.trouble = queueTrouble(error);
      }
      list.inert = false;
      await load();
      rest($("h1"));
    };
    list.append(
      ...items.map((item) =>
        queueItem(item, item.why || "Waiting", [
          ...(item.text ? [["Copy", copy]] : []),
          ["Remove", remove],
        ]),
      ),
    );
    section.append(heading, list);
    return section;
  }
  // Rebuilding unchanged rows would fetch every face again.
  function paint() {
    const { agents, queue, offline, loaded, trouble } = agentList;
    if (home.paint()) painted = null;
    plans.paint();
    paintAsks(asking);
    const next = JSON.stringify([agents, agents.map(agentWord), queue, offline, loaded, trouble]);
    if (next === painted) return;
    painted = next;
    const rows = inPlace(agents)
      .filter((agent) => !isAway(agent, queue.counts))
      .map((agent) => {
        const tag = agent.remote ? "div" : "a";
        const row = keep(tag + agent.address, () => document.createElement(tag));
        row.className =
          "agent" +
          (agent.remote ? " remote" : "") +
          (isAsking(agent) ? " waiting" : "");
        if (!agent.remote)
          row.href = agentLink(agent);
        const held = queue.counts[agent.address];
        const word = agentWord(agent);
        const drawn = JSON.stringify([{ ...agent, status: "" }, held]);
        // Only the word changes, so a tap that has begun still lands.
        if (row.drawn === drawn) {
          const said = row.querySelector(".status");
          if (said.textContent !== word) said.outerHTML = status(word);
          return row;
        }
        row.drawn = drawn;
        const info = document.createElement("div");
        info.className = "info";
        const title = document.createElement("div");
        title.className = "who";
        const name = document.createElement("b");
        name.textContent = agent.app === "lyra" && !agent.remote ? "Lyra · Mac" : agent.name;
        title.append(name);
        title.insertAdjacentHTML("beforeend", status(word));
        const where = document.createElement("small");
        where.textContent = [
          agent.remote ? "Terminal only" : agent.app === "lyra" ? "Shared with Herdr" : "",
          agent.where,
          agent.address,
        ]
          .filter(Boolean)
          .join(" · ");
        info.append(title, where);
        const count = held && countWords(held.waiting, held.aside);
        if (count) {
          const line = document.createElement("small");
          line.textContent = count;
          if (held.aside) line.className = "why";
          info.append(line);
        }
        row.replaceChildren(avatar(agent.face, agent.name), info);
        return row;
      });
    const wrong = [
      offline && offline + (rows.length ? " This list may be out of date." : ""),
      queue.problem,
      trouble,
    ].filter(Boolean);
    if (String(wrong) !== alarm.words) {
      alarm.words = String(wrong);
      alarm.replaceChildren(...wrong.map((text) => note(text, "offline")));
    }
    arrange(main, [
      alarm,
      ...queue.unsent.map((one) => keep(JSON.stringify(one), () => unsentTo(one))),
      shelf,
      toLyra,
      ...rows,
      ...(loaded && !offline && !rows.length
        ? [note(agents.length ? "Everyone has gone home." : "No agents are running.", "note")]
        : []),
      home.section,
      plans.part,
    ]);
  }
  async function load() {
    clearTimeout(agentList.timer);
    plans.look();
    // The list never waits long for who is going home.
    const home = Promise.race([readHomeward(), new Promise((done) => setTimeout(done, 1500))]);
    await Promise.all([readAgents(), home]);
    if (current === agentList && main.isConnected) {
      clearTimeout(agentList.timer);
      agentList.timer = setTimeout(load, 5000);
      paint();
      await readAsks();
      if (main.isConnected) paint();
    }
  }
  // After a sleep, what is on the page is old until the Mac answers.
  agentList.wake = () => {
    if (!asksKnown()) $("#openRequests").close();
    paint();
    load();
  };
  paint();
  main.scrollTop = agentList.y;
  load();
}
function liveConversation(c) {
  app.innerHTML =
    '<header class="chat"><a class="back" aria-label="Back to live agents" href="?view=agents">' +
    icon("back") +
    '<small>Agents</small></a><a class="me"><div class="title"><h1></h1><small></small></div></a>' +
    '<button hidden class="circle" id="bookmark" aria-label="Where we left off" aria-haspopup="dialog">' +
    iconFrom("M6 3h12v18l-6-4-6 4Z") +
    '</button><dialog id="handoff" aria-labelledby="noteTitle"><h2 id="noteTitle" tabindex="-1"></h2><div></div><button>Read on</button></dialog>' +
    standButton +
    standSheets +
    '<button hidden id="wordsOnly" class="circle" aria-label="Show portraits again" title="Show portraits again">' +
    iconFrom("M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9v1m6-1v1m-7 4q4 5 8 0") +
    '</button>' +
    aa +
    '</header><main class="thread" tabindex="0" aria-label="Conversation"></main><footer>' + ribbonButton + '<button id="latest" hidden>↓ Latest</button><button id="read" hidden></button><div id="request"></div><div id="attention"></div><details id="queue" hidden></details><p id="notice" role="status"></p><button id="anyway" hidden>Send anyway</button><div id="tray"></div><div class="compose"><button hidden id="photo" class="circle" aria-label="Choose photos">' +
    icon("photo") +
    '</button><input hidden id="files"><textarea rows="1" placeholder="Message"></textarea><button id="send" class="circle" hidden>' +
    icon("send") +
    "</button></div></footer>";
  const main = $("main"),
    box = $("textarea"),
    send = $("#send"),
    latest = $("#latest"),
    read = $("#read"),
    list = $("#queue"),
    heading = $(".title h1"),
    profileLink = $("a.me"),
    state = $(".title small"),
    notice = $("#notice"),
    bookmark = conversationBookmark($("#bookmark"), $("#handoff")),
    attention = attentionPanel($("#attention")),
    waiting = queuePanel($("#queue"), (kind, item) => changeQueue(c, kind, item)),
    request = requestCard($("#request"), (choice) => answerLive(c, choice)),
    photos = c.photos;
  let shown = [],
    later = false,
    headed;
  const place = keepPlace(c, main, {
    rows: () => main.querySelectorAll("article > p, article summary, article > details[open] > p"),
    latest,
  });
  const stand = musicStand(c, { main, footer: $("footer"), goTo, openNote: () => $("#bookmark").click() });
  const nook = (c.nook = singerNook($("footer"), main, () => repaint(c)));
  const wordsMode = wordsSwitch(c, $("header.chat"), place, paint);
  c.leave = () => {
    if (!main.isConnected || !shown.length) return;
    const mark = place.mark();
    const i = mark ? [...main.children].indexOf(mark.row.closest("article")) : -1;
    c.spot = i < 0 ? null : { i, id: shown[i].id, inside: mark.row.localName === "p", at: mark.at, lines: mark.lines, last: shown.at(-1).id };
    const { i: _, ...kept } = c.spot ?? {};
    c.bookmark.set(kept.id ? kept : null);
  };
  function reopen({ inside, at, lines }, i) {
    const note = main.children[i].querySelector("details");
    if (note && inside) note.open = true;
    place.stay({ row: main.children[i].querySelector(note && !inside ? "summary" : "p"), at, lines });
  }
  /** What brings a bookmarked passage to the middle of the page, or null if its message isn't there. */
  function goTo(one) {
    const el = main.children[shown.findIndex((turn) => turn.id === one.source)];
    return el ? () => {
      const row = el.querySelector("p"), note = el.querySelector("details");
      if (note) note.open = true;
      const range = rangeOf(row, one);
      showPassage(row, range);
      const line = parseFloat(getComputedStyle(row).lineHeight);
      place.stay({ row, at: range ? one.start : null, lines: main.clientHeight / 3 / line });
      if (row.tabIndex < 0) row.tabIndex = -1;
      row.focus({ preventScroll: true });
    } : null;
  }
  main.addEventListener("drawn", ({ detail }) => place.hold(detail));
  // By role, so a renamed agent's messages are still the same messages.
  const mine = (turn) => turn.by === "Cami";
  const role = (turn) =>
    turn.gap ? "gap" : turn.stop ? "stop" : turn.note ? "note" : mine(turn) ? "you" : "agent";
  const pictured = (a, b) => String(a.images ?? "") === String(b.images ?? "");
  // An older server sends no IDs, so then the words have to do.
  const same = (a, b) =>
    a && b && (a.id && b.id ? a.id === b.id : role(a) === role(b) && a.text === b.text && pictured(a, b));
  // Two other agents in a row are two speakers.
  const joins = (a, b) => role(a) === role(b) && (!a.note || a.by === b.by);
  const grew = (a, b) =>
    a && b && !(a.id && b.id) && role(a) === role(b) && a.by === b.by && pictured(a, b) && b.text.startsWith(a.text);
  // How much of what is shown has left the window, and how much is still in it.
  // Short messages repeat, so a sure match runs to the end of the page, give or
  // take a last reply that grew or a notice that went.
  function align(next) {
    const known = next.length > 0 && next.every((turn) => turn.id) && shown.some((turn) => turn.id);
    let best = { drop: shown.length, keep: 0, sure: !shown.length };
    for (let drop = 0; drop < shown.length; drop++) {
      let keep = 0;
      // Messages kept from an older server have no ID, and words alone could join them across a gap.
      while ((!known || shown[drop + keep]?.id) && same(shown[drop + keep], next[keep])) keep++;
      const left = shown.length - drop - keep;
      const end = shown.at(-1);
      const whole = !left || (left === 1 && (end.stop || grew(end, next[keep])));
      if (whole && (known ? keep : !drop || keep > 1)) return { drop, keep, sure: true };
      if (keep > best.keep) best = { drop, keep, sure: known };
    }
    return { ...best, gap: known && !best.keep };
  }
  // A speaker's face and name sit on the first message of each run.
  function bylines(next) {
    next.forEach((turn, i) => {
      // A usage stop is a notice, with nobody's face or name.
      if (turn.stop || turn.gap) return;
      const el = main.children[i];
      if (turn.note) return write(el.querySelector("summary strong"), turn.by);
      const leads = !i || !joins(next[i - 1], turn);
      el.classList.toggle("more", !leads);
      named(el, !leads && turn.by);
      let by = el.querySelector(".by");
      if (!leads) return by?.remove();
      const src = mine(turn) ? camiFace : c.face;
      const key = JSON.stringify([turn.by, src]);
      if (by?.dataset.key === key) return;
      if (!by) {
        by = document.createElement("div");
        el.prepend(by);
      }
      by.className = mine(turn) ? "by Cami" : "by";
      by.dataset.key = key;
      by.replaceChildren(avatar(src, turn.by), c.local ? text("strong", turn.by) : stand.speaker(turn.by));
    });
  }
  const wordsOf = (text) => {
    try {
      return spokenParts(markdown.lexer(plainer(text, true)));
    } catch {
      return [text];
    }
  };
  // The reading is named by its article, so a longer or newer reply leaves it be.
  function readTurn(el) {
    if (aloud.reading === el) return aloud.stop();
    const turn = shown[[...main.children].indexOf(el)];
    if (!turn) return;
    // The keyboard's microphone would hear the reply.
    if (document.activeElement === box) box.blur();
    const waiting = c.status === "blocked" ? [who(c) + (chatWord(c) === "Asking" ? " has a request open." : " is waiting.")] : [];
    aloud.start(el, [...waiting, ...wordsOf(turn.text)]);
  }
  const lastReply = () => shown.findLastIndex((turn) => role(turn) === "agent" && turn.text.trim());
  function readButtons() {
    const { reading } = aloud;
    const mine = reading instanceof Element && reading.isConnected;
    if (reading instanceof Element && !mine) return aloud.stop();
    const last = lastReply();
    // The keyboard and the waiting list need the room. Stop always stays.
    const crowded = document.activeElement === box || list.open;
    // Once away, it waits for the singer behind the message box to go.
    const kept = read.hidden && (c.pending || reserved(c));
    read.hidden = !mine && (!aloud.on || last < 0 || crowded || kept);
    write(read, mine ? "Stop reading" : "Read latest reply");
    [...main.children].forEach((el, i) => {
      let button = el.querySelector(":scope > .read");
      const wants = aloud.on && role(shown[i]) === "agent" && shown[i].text.trim();
      if (!wants) return button?.remove();
      if (!button) {
        button = document.createElement("button");
        button.className = "read";
        button.onclick = () => readTurn(el);
        el.append(button);
      }
      write(button, reading === el ? "Stop" : "Read");
    });
  }
  function article(turn) {
    const el = document.createElement("article");
    const p = document.createElement("p");
    p.append(role(turn) === "agent" ? replyOr(turn.text) : linked(turn.text));
    if (!c.local) openable(p, { agent: c.address });
    if (turn.images?.length) p.append(picturesOf(turn, endpoint(c)));
    if (turn.note) {
      const exchange = document.createElement("details");
      const summary = document.createElement("summary");
      const name = document.createElement("strong");
      name.textContent = turn.by;
      summary.className = "by note";
      summary.append("From ", name);
      exchange.append(summary, p);
      exchange.ontoggle = () => {
        if (!exchange.isConnected) return;
        const bottom = main.scrollHeight - main.clientHeight - main.scrollTop;
        if (exchange.open && c.follow && bottom > 1) place.stay();
        if (!exchange.open && bottom <= 1) place.jump();
      };
      el.append(exchange);
    } else el.append(p);
    if (turn.gap) el.className = "gap";
    if (turn.stop) {
      el.className = "stop";
      el.setAttribute("role", "status");
    }
    return el;
  }
  // Untouched messages stay in place so reading and speech are not interrupted.
  function turns() {
    let next = c.turns;
    let { drop, keep, sure, gap } = align(next);
    if (gap && next.length > 1) {
      // The oldest message can have lost its start, and its ID with it.
      const rest = align(next.slice(1));
      if (rest.keep) [next, { drop, keep, sure, gap }] = [next.slice(1), rest];
    }
    const reading = !c.follow && shown.length > 0;
    // Another conversation's messages were never missing from this one.
    const ongoing = c.shown.length > 0;
    gap &&= ongoing;
    if (reading && !((sure || gap) && next.length)) {
      // Nothing here leads on from what is being read, so Latest fetches it.
      if (next.length) latest.textContent = "↓ New reply";
      return place.hold(() => bylines(shown));
    }
    // What has left the window stays until the reader catches up, and a gap
    // stays above what came after it.
    const left = shown.slice(0, drop);
    const held = reading ? left : gap || !ongoing ? [] : left.filter((turn) => turn.gap).slice(-1);
    const missed = gap ? [{ gap: true, text: "This page may have missed messages here." + (c.local ? "" : " Look in Terminal for them.") }] : [];
    next = [...held, ...missed, ...next];
    place.hold(() => {
      [...main.children].slice(0, drop).forEach((el, i) => held.includes(left[i]) || el.remove());
      let done = held.length;
      for (const was of shown.slice(drop, drop + keep + 1)) {
        const now = next[done];
        if (!same(was, now) && !grew(was, now)) break;
        if (was.text !== now.text || !pictured(was, now))
          redraw(main.children[done].querySelector("p"), article(now).querySelector("p"));
        done++;
      }
      while (main.children.length > done) main.lastChild.remove();
      main.append(...next.slice(done).map(article));
      bylines(next);
    });
    if (reading && next.length > shown.length) latest.textContent = "↓ New reply";
    // The page has loaded again since she was here.
    if (!shown.length && next.length && c.spot) {
      const { spot } = c;
      c.spot = null;
      const i = next.findIndex((turn) => turn.id === spot.id);
      if (i >= 0) {
        reopen(spot, i);
        if (next.at(-1).id !== spot.last) latest.textContent = "↓ New reply";
      }
    }
    c.shown = shown = next;
  }
  function fitBox() {
    const y = main.scrollTop;
    box.style.height = "auto";
    box.style.height = box.scrollHeight + box.offsetHeight - box.clientHeight + "px";
    if (main.scrollTop !== y) main.scrollTop = y;
  }
  function paint() {
    const closed = c.terminalOnly || !c.transcript || c.readOnly;
    if (box.value !== c.draft) box.value = c.draft;
    wordsMode();
    write(heading, c.title ?? who(c));
    document.title = who(c) + " · Chorale";
    const face = JSON.stringify([c.face, who(c)]);
    if (face !== headed) {
      headed = face;
      $("a.me > .avatar")?.remove();
      profileLink.prepend(avatar(c.face, who(c)));
    }
    bookmark(c.transcript && !c.terminalOnly && c.left, who(c), slot(c), c.wordsOnly ? null : c.face);
    write(state, chatWord(c));
    const asked = c.stopped ? null : c.request;
    attention(c.stopped || c.settling ? "" : c.status, who(c), asked);
    const answering = $("#request").contains(document.activeElement);
    request(asked, who(c), c.answering || c.pending, !!c.offline);
    // A transcript that can't be understood looks the same as an empty one.
    const empty =
      c.key !== null && !c.turns.length
        ? c.rehearsal ? "Also visible in Herdr. Send /keep to save a pair or /pages to read your notebook." : c.local ? "Nothing said yet. Lyra is here if you’d like to talk." : "No messages to show from " + who(c) + " here. Use Terminal to check. "
        : "";
    box.setAttribute("aria-label", (c.local ? "Message " : "Message live ") + who(c));
    send.setAttribute(
      "aria-label",
      c.canQueue ? "Queue for " + who(c) + "’s next turn" : (c.local ? "Send to " : "Send to live ") + who(c),
    );
    if (send.classList.toggle("later", c.canQueue) !== later) {
      later = c.canQueue;
      if (later) send.textContent = "Queue";
      else send.innerHTML = icon("send");
    }
    waiting(c.queue, who(c));
    $("#queue").inert = c.acting || c.pending;
    write(
      notice,
      c.offline ||
        (c.terminalOnly
          ? "Terminal only. " +
            who(c) +
            " runs on another Mac, so use Herdr’s Terminal there."
          : !c.transcript
            ? "Can’t find " + who(c) + "’s conversation. Use Terminal instead."
            : c.readOnly
              ? empty + "You can read " + who(c) + " here, but not send. Use Terminal to reply."
              : "") ||
        (c.away ? who(c) + " isn’t running right now." : c.unsure ? "The Mac can’t tell right now whether " + who(c) + " is running." : "") ||
        (photos.loading ? "Preparing photo…" : photos.error && (c.notice || photos.error)) ||
        aloud.trouble ||
        (c.tooLong?.(c.draft) ? "That’s too long for one message to " + who(c) + ". Shorten it, or send it in two." : "") ||
        c.notice ||
        c.queue.problem ||
        (c.rehearsal && !c.offline ? "Also shows on the Mac." : "") ||
        empty.trim(),
    );
    notice.classList.toggle("failed", !!c.failed && notice.textContent === c.notice);
    if (answering) rest(notice.textContent ? notice : heading);
    $("#photo").hidden = closed || !photos.enabled;
    $("#photo").disabled = c.pending;
    $("#tray").inert = c.pending;
    box.hidden = closed;
    box.readOnly = c.pending || c.acting;
    send.hidden = closed;
    const unready =
      c.pending ||
      c.acting ||
      photos.loading ||
      c.tooLong?.(c.draft) ||
      (!c.draft.trim() && !photos.images.length);
    send.disabled = !(c.canSend || c.canQueue) || unready;
    $("#anyway").hidden = closed || !c.canSendAnyway;
    $("#anyway").disabled = unready;
    fitBox();
    const showStart = c.rehearsal && !c.turns.length && !!c.offline;
    if (showStart) {
      if (!main.querySelector("#rehearsal-start")) {
        const start = document.createElement("div");
        start.className = "profile";
        start.id = "rehearsal-start";
        start.append(
          text("p", "Start Lyra’s rehearsal in Herdr on the Mac:"),
          text("p", "cd ~/chorale-agents && node scripts/phone/lyra/terminal/terminal.js", "command"),
        );
        main.replaceChildren(start);
        main.scrollTop = 0;
      }
      c.shown = shown = [];
    } else {
      main.querySelector("#rehearsal-start")?.remove();
      turns();
      place.hold(() => {
        readButtons();
        // Feet over the edge need a taller box.
        if (nook.sit(closed || c.wordsOnly ? null : resting(c.face))) fitBox();
      });
    }
    stand.paint();
  }
  profileLink.href = c.local
    ? c.rehearsal ? "./#rehearsal-profile" : lyraProfileLink
    : "?view=profile" + (c.address ? "&agent=" + encodeURIComponent(c.address) : "");
  latest.onclick = () => {
    place.jump();
    paint();
    rest(main);
  };
  read.onclick = () => {
    if (aloud.reading) aloud.stop();
    else readTurn(main.children[lastReply()]);
  };
  // Typing and dictating both start in the box, and an answer needs attention.
  box.onfocus = () => {
    aloud.stop();
    list.open = false;
    paint();
  };
  // The box also loses focus as the page is replaced.
  const settle = () => main.isConnected && paint();
  list.ontoggle = settle;
  // A tap can take the focus, and nothing should move before it lands.
  box.onblur = () => setTimeout(settle, 300);
  for (const part of [$("#request"), $("#attention")]) part.addEventListener("click", () => aloud.stop(), true);
  box.oninput = () => {
    aloud.stop();
    c.draft = box.value;
    saved.set(c.draftKey, c.draft);
    if (!c.pending) c.notice = "";
    paint();
  };
  box.onkeydown = (e) => {
    if (e.metaKey && e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      sendLive(c);
    }
  };
  send.onclick = () => sendLive(c);
  $("#anyway").onclick = () => sendLive(c, true);
  photos.mount($("#photo"), $("#files"), $("#tray"), () => {
    c.notice = "";
    repaint(c);
  });
  c.paint = onLayout = paint;
  if (!c.follow && c.shown.length) {
    shown = c.shown;
    main.append(...shown.map(article));
    bylines(shown);
    place.stay();
    // The message box takes its height first, as a long draft moves the end.
    paint();
    if (c.spot) reopen(c.spot, c.spot.i);
  } else paint();
  poll(c);
}
const programs = {
  codex: "Codex",
  "claude-code": "Claude Code",
  antigravity: "Antigravity",
  opencode: "OpenCode",
};
function profileView(c) {
  app.innerHTML =
    '<header class="chat"><a class="back" aria-label="Back to the conversation">' +
    icon("back") +
    '<small>Chat</small></a><div class="title"><h1></h1></div>' +
    aa +
    '</header><main class="profile" tabindex="0" aria-label="Profile"></main>';
  const main = $("main"),
    heading = $("h1");
  $(".back").href = c.local
    ? c.rehearsal ? "./#rehearsal" : lyraLink
    : "?view=live" + (c.address ? "&agent=" + encodeURIComponent(c.address) : "");
  let where = "",
    painted,
    copied;
  const element = (tag, text, kind) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (kind) el.className = kind;
    return el;
  };
  function resume(profile) {
    // June may be open where the Mac can't see, and the command could open the same conversation twice.
    if (!c.address && (c.unsure || c.offline))
      return [element("p", "The Mac can’t tell right now whether " + who(c) + " is already open. The command will be here once it can.")];
    const command = profile?.command;
    if (!command) return [element("p", "No resume ID yet")];
    const button = element(
      "button",
      copied === command ? "Copied" : "Copy",
      "copy",
    );
    button.onclick = async () => {
      if ((await copyWords(command, button)) === "Copied") copied = command;
    };
    return [element("p", command, "command"), button];
  }
  // Rebuilding on every poll would undo a selection and reset Copy.
  function paint() {
    const state = chatWord(c);
    const next = JSON.stringify([
      who(c),
      c.face,
      c.app,
      state,
      where,
      c.address,
      c.profile,
      c.offline,
      c.unsure,
    ]);
    if (next === painted) return;
    painted = next;
    heading.textContent = c.title ?? who(c);
    document.title = who(c) + " · Chorale";
    if (c.local) return lyraProfile(c, main);
    const terms = c.profile?.terms;
    const earlier = c.profile?.earlier ?? [];
    const list = document.createElement("ul");
    list.append(...earlier.map((id) => element("li", id)));
    main.replaceChildren(
      ...(c.offline ? [element("p", c.offline, "offline")] : []),
      avatar(c.face, who(c)),
      ...nameParts(who(c), terms?.pronouns),
      ...storyParts(c.profile?.story),
      element("h2", "Details"),
      factList([
        ["Grammatical gender", terms?.gender],
        ["Program", programs[c.app] || c.app],
        ["Status", state],
        ["Runs in", [where, c.address].filter(Boolean).join(" · ")],
      ]),
      element("h2", "Resume"),
      ...resume(c.profile),
      ...(earlier.length
        ? [element("h2", "Earlier conversations"), list]
        : []),
    );
  }
  c.paint = onLayout = paint;
  paint();
  poll(c);
  if (c.local) return;
  // Only the list knows where an agent runs.
  fetch("api/agents", { cache: "no-store", signal: AbortSignal.timeout(10000) })
    .then((res) => res.json())
    .then(({ agents }) => {
      const found = agents.find((a) =>
        c.address ? a.address === c.address : a.pinned === true,
      );
      if (typeof found?.where !== "string" || !main.isConnected) return;
      where = found.where;
      paint();
    })
    .catch(() => {});
}
function render(returning = false) {
  aloud.stop();
  prepared = null;
  $("#openRequests").close();
  files.close();
  // A profile's scroll position is not the conversation's.
  if (current && $("main:not(.profile)"))
    current.y = $("main").scrollTop;
  current?.leave?.();
  const params = new URLSearchParams(location.search);
  const toLyra = { "#lyra": "live", "#lyra-profile": "profile", "#rehearsal": "live", "#rehearsal-profile": "profile" }[location.hash];
  const view = toLyra ?? params.get("view");
  if (view === "cami" && current && current !== cami)
    cami.from = current === room ? "room" : "agents";
  const live = view === "live" || view === "profile";
  for (const c of chats.values()) clearTimeout(c.timer);
  clearTimeout(agentList.timer);
  clearTimeout(room.timer);
  current = toLyra
    ? location.hash.startsWith("#rehearsal") ? rehearsal : lyra
    : live
    ? chat(params.get("agent") || "")
    : view === "room"
      ? room
      : view === "cami"
        ? cami
        : view === "projects"
          ? projects
          : agentList;
  document.title =
    (current === room ? "Green Room" : "The choir") + " · Chorale";
  onLayout = () => {};
  if (view === "profile") profileView(current);
  else if (live) liveConversation(current);
  else if (current === room) roomView();
  else if (current === cami) camiView();
  else if (current === projects) projectsView(params.get("project"), returning);
  else agentsView();
  checkGlance();
  if (cami.version === null) checkPicture();
  $(".aa").onclick = () => {
    aloud.stop();
    $("#plainSetting").hidden = !$("#wordsOnly");
    $("#options").showModal();
  };
  placeUpdate();
}
function resize() {
  const v = window.visualViewport;
  if (v && v.scale !== 1) return;
  app.classList.toggle("keyboard", !!v && innerHeight - v.height > 100);
  document.documentElement.style.setProperty(
    "--height",
    (v?.height || innerHeight) + "px",
  );
  document.documentElement.style.setProperty(
    "--top",
    (v?.offsetTop || 0) + "px",
  );
  onLayout();
}
function setSize(next) {
  size = Math.min(sizes.length - 1, Math.max(0, next));
  document.documentElement.style.fontSize = sizes[size] + "px";
  $("#less").disabled = !size;
  $("#more").disabled = size === sizes.length - 1;
  $("#sample").textContent = sizes[size] + " px";
  try {
    localStorage.setItem("choraleSize", sizes[size]);
  } catch {}
  onLayout();
}
const showLooks = $("#showLooks");
try {
  showLooks.checked = localStorage.getItem("choraleLooks") !== "hide";
} catch {}
function displayLooks() {
  document.body.classList.toggle("portraitsOnly", !showLooks.checked);
  onLayout();
}
showLooks.onchange = () => {
  displayLooks();
  try {
    localStorage.setItem("choraleLooks", showLooks.checked ? "show" : "hide");
  } catch {}
};
displayLooks();
$("#less").onclick = () => setSize(size - 1);
$("#more").onclick = () => setSize(size + 1);
$("#finished").onclick = () => $("#options").close();
const leaving = askToLeave($("#leaving"));
notifySetup($("#notify"), $("#notifyNote"));
app.onclick = (e) => {
  const a = e.target.closest("a[href]");
  if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey) return;
  // The Playroom is a page of its own, so this one closes.
  if (a.pathname !== location.pathname) return leaving(a, e);
  e.preventDefault();
  if (a.href !== location.href) go(a.href);
};
function go(url) {
  history.pushState(null, "", url);
  render();
  rest($("h1"));
}
// An alert was tapped with the page open. Loading the page again would lose
// photos, so it moves as its own links do. The worker does load it if this
// doesn't answer.
const heard = new Set();
navigator.serviceWorker?.addEventListener("message", ({ data, ports }) => {
  if (typeof data?.open !== "string") return;
  const url = new URL(data.open, location.href);
  if (url.origin !== location.origin || url.pathname !== location.pathname) return;
  ports[0]?.postMessage(true);
  // A page that was busy can hear an earlier tap again after a later one.
  if (heard.has(data.tap)) return;
  if (data.tap) heard.add(data.tap);
  for (const box of document.querySelectorAll("dialog[open]")) box.close();
  if (url.href !== location.href) go(url.href);
  else if ([...chats.values()].includes(current)) poll(current);
});
// An iPhone can drop a page out of sight without another word.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) current.leave?.();
});
window.onpopstate = () => {
  render(true);
  rest($("h1"));
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && current === agentList) agentList.wake();
});
window.onresize = resize;
window.visualViewport?.addEventListener("resize", resize);
window.visualViewport?.addEventListener("scroll", resize);
setSize(size);
resize();
render();
document.fonts.ready.then(() => onLayout());
