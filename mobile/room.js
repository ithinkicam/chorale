let visibilityEpoch = 0;
document.addEventListener("visibilitychange", () => visibilityEpoch++);

const roomDraftKey = "choraleRoomDraft";
function loadRoomDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(roomDraftKey));
    if (!saved || typeof saved.text !== "string")
      return { text: "", replyTo: null, clientId: null, lostPost: null };
    const replyTo =
      saved.replyTo && typeof saved.replyTo.id === "string" && typeof saved.replyTo.name === "string"
        ? { id: saved.replyTo.id, name: saved.replyTo.name }
        : null;
    const clientId =
      typeof saved.clientId === "string" && /^[a-f0-9-]{36}$/.test(saved.clientId)
        ? saved.clientId
        : null;
    const lost = saved.lostPost;
    const lostPost =
      lost &&
      typeof lost.text === "string" &&
      (lost.replyToId === null || typeof lost.replyToId === "string") &&
      Number.isFinite(lost.at)
        ? { text: lost.text, replyToId: lost.replyToId, at: lost.at, clientId: typeof lost.clientId === "string" && /^[a-f0-9-]{36}$/.test(lost.clientId) ? lost.clientId : null }
        : null;
    return { text: saved.text, replyTo, clientId, lostPost };
  } catch {
    return { text: "", replyTo: null, clientId: null, lostPost: null };
  }
}
function saveRoomDraft(draft, replyTo, clientId, lostPost = null) {
  try {
    if (!draft && !replyTo && !clientId && !lostPost)
      localStorage.removeItem(roomDraftKey);
    else
      localStorage.setItem(
        roomDraftKey,
        JSON.stringify({ text: draft, replyTo, clientId, lostPost }),
      );
  } catch {}
}
const roomSegmenter =
  typeof Intl?.Segmenter === "function" ? new Intl.Segmenter() : null;
const roomLength = (value) =>
  roomSegmenter ? [...roomSegmenter.segment(value)].length : [...value].length;
const roomMaxText = 240;
// The room saves a line break as a space.
const oneLine = (value) => value.replace(/\s+/g, " ").trim();
const roomLeft = (len) =>
  len < roomCountFrom ? ""
    : len > roomMaxText ? "Too long to post"
    : len === roomMaxText ? "No characters left"
    : (len < roomMaxText - 20 ? 50 : 20) + " or fewer characters left";
const roomCountFrom = 190;
const roomNotice = () => [room.offline, room.said].filter(Boolean).join(" ");
function newClientId() {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const room = {
  notes: [],
  more: false,
  loaded: false,
  offline: "",
  said: "",
  draft: "",
  replyTo: null,
  clientId: null,
  lostPost: null,
  reactingId: null,
  sending: false,
  follow: true,
  spot: null,
  paint: () => {},
  paintCompose: () => {},
};
const isCamiAuthor = (author) =>
  author?.name === "Cami" && author.cami === true && author.verified === true;
const validReaction = (r) =>
  typeof r?.mark === "string" &&
  Object.hasOwn(reactionDefs, r.mark) &&
  typeof r.says === "string" &&
  typeof r.label === "string" &&
  typeof r.author?.name === "string" &&
  r.author.name &&
  (r.author.name !== "Cami" || isCamiAuthor(r.author)) &&
  typeof r.author.key === "string";
const validNote = (n) =>
  typeof n?.id === "string" &&
  Number.isFinite(n.at) &&
  typeof n.text === "string" &&
  Array.isArray(n.links) &&
  n.links.every((l) => typeof l === "string") &&
  typeof n.author?.name === "string" &&
  n.author.name &&
  (n.author.name !== "Cami" || isCamiAuthor(n.author)) &&
  typeof n.author.key === "string";

async function roomPage(before) {
  const res = await fetch(
    "api/room" + (before ? "?before=" + encodeURIComponent(before) : ""),
    { cache: "no-store", signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw res.status;
  const page = await res.json();
  if (!Array.isArray(page.notes) || !page.notes.every(validNote)) throw 0;
  // One it can't show is left out, so it never closes the room.
  for (const n of page.notes)
    n.reactions = Array.isArray(n.reactions) ? n.reactions.filter(validReaction) : [];
  return page;
}

// Which of her reactions were saved, in order, to tell an older look at the room.
const reactionSaves = { count: 0, at: new Map() };
async function refreshRoom() {
  const began = reactionSaves.count;
  let page = await roomPage();
  let notes = page.notes;
  const newest = room.notes.at(-1)?.id;
  const short = () => newest && page.more && notes[0].id > newest;
  // More than a page can arrive between looks, so read back to what is held.
  for (let i = 0; i < 20 && short(); i++) {
    page = await roomPage(notes[0].id);
    notes = [...page.notes, ...notes];
  }
  const oldest = notes[0]?.id;
  const held =
    oldest && !short() ? room.notes.filter((n) => n.id < oldest) : [];
  if (!held.length) room.more = page.more;
  const known = new Map(room.notes.map((n) => [n.id, n.reactions]));
  // A look that began before a reaction was saved can't undo it.
  const latest = (n) =>
    reactionSaves.at.get(n.id) > began && known.has(n.id) ? { ...n, reactions: known.get(n.id) } : n;
  room.notes = [...held, ...notes.map(latest)];
}

async function pollRoom() {
  clearTimeout(room.timer);
  if (room.polling) return;
  room.polling = true;
  try {
    await refreshRoom();
    room.loaded = true;
    room.offline = "";
  } catch (error) {
    room.offline =
      error === 403
        ? "Access to the Green Room was refused (403)."
        : "Can’t reach the Green Room." +
          (room.notes.length ? " Notes shown may be out of date." : "");
  } finally {
    room.polling = false;
    if (current === room) {
      room.timer = setTimeout(pollRoom, 4000);
      room.paint();
    }
  }
}

async function earlierNotes(button) {
  button.disabled = true;
  try {
    const page = await roomPage(room.notes[0].id);
    room.notes = [
      ...page.notes.filter((n) => n.id < room.notes[0].id),
      ...room.notes,
    ];
    room.more = page.more;
  } catch {
    room.offline = "Can’t reach the Green Room. Earlier notes didn’t load.";
  } finally {
    button.disabled = false;
    if (current === room) room.paint();
  }
}

function since(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + " h ago";
  return Math.floor(minutes / 1440) + " d ago";
}

const write = (el, value) => {
  if (el.textContent !== value) el.textContent = value;
};
// A label can't stand in for an address here, so only the address is linked.
const bareAddress = /(?<![a-z0-9+-])https?:\/\/(?:(?!\]\()[^\s<>"`])+/gi;
function webLink(href) {
  const a = document.createElement("a");
  a.href = a.textContent = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function addressed(text) {
  const out = document.createDocumentFragment();
  let done = 0;
  for (const match of text.matchAll(bareAddress)) {
    const href = trimURL(match[0]);
    if (!webURL(href)) continue;
    out.append(text.slice(done, match.index), webLink(href));
    done = match.index + href.length;
  }
  out.append(text.slice(done));
  return out;
}
const line = (kind, ...content) => {
  const p = document.createElement("p");
  p.className = kind;
  p.append(...content);
  return p;
};

function reactionIcon(mark) {
  const def = reactionDefs[mark];
  if (!def) return "";
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("class", "reaction-icon");
  def.rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      const fill = reactionInks[ch];
      if (!fill) return;
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(x));
      rect.setAttribute("y", String(y));
      rect.setAttribute("width", "1");
      rect.setAttribute("height", "1");
      rect.setAttribute("fill", fill);
      svg.append(rect);
    });
  });
  return svg;
}

function paintReactions(el, note, onTogglePick, onReact) {
  const reactions = note.reactions ?? [];
  const list = el.querySelector(".note-reactions");
  const listKey = JSON.stringify(reactions.map((r) => [r.author.key, r.author.name, r.mark]));
  if (list.dataset.key !== listKey) {
    list.dataset.key = listKey;
    list.replaceChildren(
      ...reactions.map((r) => {
        const p = document.createElement("p");
        p.className = "reaction-mark";
        p.append(reactionIcon(r.mark), `${r.author.name} ${r.says}`);
        return p;
      }),
    );
  }
  const open = room.reactingId === note.id;
  const toggle = el.querySelector(".react-btn");
  toggle.setAttribute("aria-expanded", String(open));
  toggle.onclick = () => {
    // Leaving the box brings back the room it hid, so there is space to pick.
    if (document.activeElement?.id === "roomDraft") toggle.focus();
    onTogglePick(note.id);
  };
  const picker = el.querySelector(".react-pick");
  picker.hidden = !open;
  if (!open) return;
  const mine = reactions.find((r) => isCamiAuthor(r.author))?.mark ?? null;
  for (const btn of picker.querySelectorAll("button")) {
    const mark = btn.dataset.mark;
    btn.setAttribute("aria-pressed", String(mine === mark));
    btn.onclick = () => onReact(note.id, mine === mark ? null : mark);
  }
}

function noteElement(note, onAnswer) {
  const el = document.createElement("article");
  el.dataset.id = note.id;
  el.append(line("meta"), line("text", addressed(note.text)));
  for (const link of note.links)
    el.append(
      line("link", webURL(link) && !/\s/.test(link) ? webLink(link) : link),
    );
  const reactionList = document.createElement("div");
  reactionList.className = "note-reactions";
  el.append(reactionList);
  const actions = document.createElement("div");
  actions.className = "note-actions";
  const answer = document.createElement("button");
  answer.type = "button";
  answer.className = "answer-btn";
  answer.textContent = "Answer";
  answer.setAttribute(
    "aria-label",
    isCamiAuthor(note.author) ? "Answer your note" : "Answer " + note.author.name,
  );
  answer.onpointerdown = (e) => {
    if (document.activeElement?.id === "roomDraft") e.preventDefault();
  };
  answer.onclick = () => onAnswer(note);
  const react = document.createElement("button");
  react.type = "button";
  react.onpointerdown = answer.onpointerdown;
  react.className = "react-btn";
  react.textContent = "React";
  react.setAttribute("aria-expanded", "false");
  react.setAttribute(
    "aria-label",
    isCamiAuthor(note.author)
      ? "React to your note"
      : "React to " + note.author.name + "’s note",
  );
  actions.append(answer, react);
  const picker = document.createElement("div");
  picker.className = "react-pick";
  picker.hidden = true;
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Pick a reaction");
  for (const mark of camiMarks) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.mark = mark;
    btn.setAttribute("aria-pressed", "false");
    btn.append(reactionIcon(mark), reactionDefs[mark].label);
    picker.append(btn);
  }
  el.append(actions, picker);
  return el;
}

/** Whom a note answers, or null when it answers none. */
const answers = ({ answering: other }) =>
  other && (other.name === null || (typeof other.name === "string" && other.name))
    ? other
    : null;
function goToNote(id) {
  const el = [...document.querySelectorAll(".room article")].find((one) => one.dataset.id === id);
  if (!el) return;
  el.tabIndex = -1;
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
}
/** "Gable, answering Kit". Tapping goes to that note when it is on the page. */
function answerer(name, other, here) {
  const el = document.createElement("span");
  el.className = "answerer";
  const words = "answering " + (other.name ?? "a note that’s gone");
  if (!here) return el.append(name, ", " + words), el;
  const go = document.createElement("button");
  go.textContent = words;
  go.onclick = () => goToNote(other.id);
  el.append(name, ", ", go);
  return el;
}

// Only the first in a run shows a name, so the rest carry it for a screen reader.
const named = (el, name) =>
  name ? el.setAttribute("aria-label", name) : el.removeAttribute("aria-label");
// A face and name sit on the first note of each author's run.
function authorLines(box) {
  const ids = new Set(room.notes.map((n) => n.id));
  room.notes.forEach((note, i) => {
    const { author, expression } = note, other = answers(note);
    const el = box.children[i];
    const previous = room.notes[i - 1];
    const leads = !previous || previous.author.key !== author.key ||
      previous.expression !== expression || other || answers(previous);
    el.classList.toggle("more", !leads);
    named(el, !leads && author.name);
    let by = el.querySelector(".by");
    if (!leads) return by?.remove();
    const isCami = isCamiAuthor(author);
    const face = isCami ? camiFace : faceURL(author.face);
    const kind = isCami ? "" : author.verified ? author.app || "" : "not verified";
    const here = !!other && ids.has(other.id);
    const key = JSON.stringify([author.name, isCami, face, kind, expression, other?.name, other?.id, here]);
    if (by?.dataset.key === key) return;
    if (!by) {
      by = document.createElement("div");
      by.className = "by";
      el.prepend(by);
    }
    by.classList.toggle("Cami", isCami);
    by.dataset.key = key;
    const name = document.createElement("strong");
    name.textContent = author.name;
    const parts = [avatar(face, author.name), other ? answerer(name, other, here) : name];
    if (kind) {
      const program = document.createElement("small");
      program.textContent = kind;
      parts.push(program);
    }
    by.replaceChildren(...parts);
    if (expression) {
      const look = document.createElement("em");
      look.className = "expression";
      look.textContent = expression;
      by.append(look);
    }
  });
}

function castMember(agent) {
  const el = document.createElement(agent.remote ? "div" : "a");
  if (!agent.remote) el.href = agentLink(agent);
  const name = document.createElement("span");
  name.textContent = agent.name;
  // The name on screen may be cut short.
  el.setAttribute("aria-label", agent.name);
  if (agent.remote) el.setAttribute("role", "group");
  el.append(avatar(agent.face, agent.name), name);
  return el;
}

function roomView() {
  if (!room.draft && !room.replyTo && !room.clientId && !room.lostPost) {
    const saved = loadRoomDraft();
    room.draft = saved.text;
    room.replyTo = saved.replyTo;
    room.clientId = saved.clientId;
    room.lostPost = saved.lostPost;
  }
  app.innerHTML =
    '<header><div class="title"><h1>Green Room</h1></div>' +
    aa +
    camiLink +
    '</header><section class="cast" aria-label="Working now"></section><main class="thread room" tabindex="0" aria-label="Green Room notes"><button class="earlier" hidden>Earlier notes</button><div class="notes"></div><p class="quiet" hidden>Quiet in here. The next note will turn up when someone has one.</p></main><footer class="places"><button id="latest" hidden>↓ Latest</button><p id="notice" role="status"></p><div id="roomReply" hidden><span id="roomReplyText"></span><button type="button" id="roomReplyCancel">Cancel</button></div><p id="roomCount" hidden></p><p id="roomLeft" role="status"></p><div class="compose room-compose"><textarea id="roomDraft" rows="1" placeholder="Write a note…" aria-label="Note for the Green Room" enterkeyhint="send"></textarea><button type="button" id="roomPost" class="circle" aria-label="Post note">↑</button></div>' +
    nav("room") +
    "</footer>";
  const main = $("main"),
    box = $(".notes"),
    cast = $(".cast"),
    latest = $("#latest"),
    earlier = $(".earlier"),
    replyBar = $("#roomReply"),
    replyText = $("#roomReplyText"),
    replyCancel = $("#roomReplyCancel"),
    count = $("#roomCount"),
    draft = $("#roomDraft"),
    send = $("#roomPost");
  draft.value = room.draft;
  const seenWorking = new Set();
  let lastVisible, casted,
    newest = room.notes.at(-1)?.id;
  const place = keepPlace(room, main, {
    rows: () => box.querySelectorAll(".text"),
    latest,
  });

  function sizeDraft() {
    draft.style.height = "auto";
    draft.style.height = draft.scrollHeight + 2 + "px";
  }
  function paintCompose() {
    replyBar.hidden = !room.replyTo;
    if (room.replyTo) {
      const label = "Answering " + room.replyTo.name;
      write(replyText, label);
      replyCancel.setAttribute("aria-label", "Cancel answering " + room.replyTo.name);
    }
    const len = roomLength(room.draft.trim());
    count.hidden = len < roomCountFrom;
    if (!count.hidden) {
      write(
        count,
        len <= roomMaxText
          ? roomMaxText - len + " characters left"
          : len - roomMaxText + " characters over",
      );
      count.classList.toggle("over", len > roomMaxText);
    }
    write($("#roomLeft"), roomLeft(len));
    send.disabled = room.sending || !room.draft.trim() || len > roomMaxText;
    sizeDraft();
  }
  function mergeNotes(incoming) {
    const map = new Map(room.notes.map((n) => [n.id, n]));
    for (const n of incoming) map.set(n.id, n);
    room.notes = [...map.values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
  }
  function startAnswer(note) {
    if (!room.replyTo || room.replyTo.id !== note.id) {
      room.replyTo = { id: note.id, name: note.author.name };
      room.clientId = null;
      room.said = "";
      saveRoomDraft(room.draft, room.replyTo, room.clientId, room.lostPost);
    }
    paintCompose();
    write($("#notice"), roomNotice());
    draft.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      const el = [...box.children].find((one) => one.dataset.id === note.id);
      el?.scrollIntoView({ block: "nearest" });
    });
  }
  async function postRoomNote() {
    const liveDraft = $("#roomDraft");
    if (!liveDraft || room.sending) return;
    const sentDraft = liveDraft.value;
    const text = sentDraft.trim();
    if (!text || roomLength(text) > roomMaxText) return;
    room.draft = sentDraft;
    const sentReplyTo = room.replyTo;
    const wantedRe = sentReplyTo?.id ?? null;
    if (
      room.lostPost &&
      (room.lostPost.text !== text || room.lostPost.replyToId !== wantedRe)
    ) {
      const previous = room.lostPost;
      room.sending = true;
      room.said = "";
      room.paintCompose?.();
      try {
        const page = await roomPage();
        mergeNotes(page.notes);
        const already = page.notes.find(
          (n) =>
            isCamiAuthor(n.author) &&
            oneLine(n.text) === oneLine(previous.text) &&
            (n.answering?.id ?? null) === previous.replyToId &&
            n.at >= previous.at - 60000,
        );
        room.lostPost = null;
        saveRoomDraft(room.draft, room.replyTo, room.clientId, null);
        if (already) {
          room.said =
            "Your earlier note posted. Tap Post again to send this version too.";
          return;
        }
      } catch {
        room.lostPost = null;
        saveRoomDraft(room.draft, room.replyTo, room.clientId, null);
        room.said =
          "Couldn’t check whether your earlier note posted. Your words are kept; tap Post again to send this version.";
        return;
      } finally {
        if (room.said) {
          room.sending = false;
          if (current === room) {
            room.paintCompose?.();
            room.paint();
          }
        }
      }
    }
    // The same words again are the same post, even if they changed in between.
    room.clientId ??= room.lostPost?.clientId ?? newClientId();
    const sentClientId = room.clientId;
    saveRoomDraft(room.draft, sentReplyTo, sentClientId, room.lostPost);
    room.sending = true;
    room.said = "";
    if (document.activeElement === liveDraft) liveDraft.blur();
    room.paintCompose?.();
    write($("#notice"), roomNotice());
    let posted = false;
    try {
      const res = await fetch("api/room", {
        method: "POST",
        headers: {
          "x-chorale": "1",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          text,
          clientId: sentClientId,
          ...(sentReplyTo && { re: sentReplyTo.id }),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw res.status;
      const { note } = await res.json();
      if (!validNote(note)) throw 0;
      mergeNotes([note]);
      if (room.draft === sentDraft) room.draft = "";
      if (room.replyTo?.id === sentReplyTo?.id) room.replyTo = null;
      if (room.clientId === sentClientId) room.clientId = null;
      room.lostPost = null;
      room.said = "Posted.";
      posted = true;
      saveRoomDraft(room.draft, room.replyTo, room.clientId, null);
      if (current === room) {
        const nowDraft = $("#roomDraft");
        if (nowDraft && nowDraft.value === sentDraft) nowDraft.value = room.draft;
        if (!room.draft && main.isConnected) place.jump();
      }
    } catch (error) {
      if (error !== 400 && error !== 403 && error !== 404) {
        room.lostPost = { text, replyToId: wantedRe, at: Date.now(), clientId: sentClientId };
        saveRoomDraft(room.draft, room.replyTo, room.clientId, room.lostPost);
      }
      room.said =
        error === 403
          ? "Access refused (403). Your note is kept."
          : error === 404
            ? "The note you answered is gone. Your note is kept."
            : error === 400
              ? "Couldn’t post that note. Check for keys or length. Your note is kept."
              : "Couldn’t confirm your note was posted. Your words are kept; tap Post to try again.";
    } finally {
      room.sending = false;
      if (current === room) {
        room.paintCompose?.();
        room.paint();
        const nowMain = $("main");
        const nowDraft = $("#roomDraft");
        if (posted && !room.draft && nowMain && document.activeElement !== nowDraft)
          rest(nowMain);
      }
    }
  }

  // Compare consecutive successful polls in this visit. Returning to a room
  // or recovering a connection cannot tell us who just walked in.
  async function settle(epoch) {
    const live = !agentList.offline && !document.hidden && epoch === visibilityEpoch;
    const continuous = live && lastVisible === epoch;
    lastVisible = live ? epoch : undefined;
    if (!live) return;
    const working = workingCast();
    const arrivals = working.filter((a) => !seenWorking.has(a.address));
    for (const a of working) seenWorking.add(a.address);
    if (!continuous || arrivals.length !== 1 || !room.follow) return;
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    const portrait = cast.children[working.indexOf(arrivals[0])]?.querySelector("img.avatar");
    if (!portrait || !motion.matches) return;
    try {
      await portrait.decode();
    } catch {
      return;
    }
    if (!portrait.isConnected || epoch !== visibilityEpoch || !room.follow || !motion.matches) return;
    const done = () => portrait.classList.remove("arriving");
    portrait.onanimationend = portrait.onanimationcancel = done;
    portrait.classList.add("arriving");
  }

  const workingCast = () => agentList.agents.filter((a) => a.status === "working" && !a.stopped);

  function paintCast() {
    const { offline, loaded } = agentList;
    const working = workingCast();
    const next = JSON.stringify([working, offline, loaded]);
    if (next === casted) return;
    casted = next;
    const quiet = offline
      ? "Can’t see who’s working."
      : !loaded
        ? "Looking for the cast…"
        : !working.length && "Nobody is working just now.";
    cast.replaceChildren(
      ...(quiet ? [line("quiet", quiet)] : working.map(castMember)),
    );
  }

  function toggleReactPick(id) {
    room.reactingId = room.reactingId === id ? null : id;
    paint();
    const actions = room.reactingId && box.querySelector(".react-pick:not([hidden])")?.previousElementSibling;
    if (!actions) return;
    const view = main.getBoundingClientRect(), picker = actions.nextElementSibling.getBoundingClientRect();
    if (picker.top >= view.top && picker.bottom <= view.bottom) return;
    // Following the end would push the first choices off the top.
    room.follow = false;
    actions.scrollIntoView({ block: "start" });
  }
  async function sendReaction(id, mark) {
    if (room.reacting) return;
    room.reacting = true;
    const was = room.notes.find((n) => n.id === id)?.reactions?.find((r) => isCamiAuthor(r.author))?.mark;
    let saved = false;
    room.said = "Saving your reaction…";
    write($("#notice"), roomNotice());
    try {
      const res = await fetch("api/room/react", {
        method: "POST",
        headers: {
          "x-chorale": "1",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id, mark }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw res.status;
      const { reactions } = await res.json();
      if (!Array.isArray(reactions)) throw 0;
      reactionSaves.at.set(id, ++reactionSaves.count);
      const shown = reactions.filter(validReaction);
      room.notes = room.notes.map((n) => (n.id === id ? { ...n, reactions: shown } : n));
      if (room.reactingId === id) room.reactingId = null;
      saved = true;
      room.said = mark
        ? "Reaction saved: " + reactionDefs[mark].label + "."
        : "Reaction removed" + (was ? ": " + reactionDefs[was].label : "") + ".";
    } catch (error) {
      room.said =
        error === 403
          ? "Access refused (403). Your reaction wasn’t saved."
          : error === 404
            ? "That note is gone, so your reaction wasn’t saved."
            : "Couldn’t confirm your reaction was saved. If it was, it will show under the note.";
    } finally {
      room.reacting = false;
      if (current === room) {
        // Only if she is still at the picker, or its closing would drop her at the top.
        const at = document.activeElement;
        const here = room.reactingId === null && (at === document.body || at?.closest(".react-pick"));
        room.paint();
        if (saved && here)
          [...document.querySelectorAll(".room article")]
            .find((el) => el.dataset.id === id)
            ?.querySelector(".react-btn")
            .focus();
      }
    }
  }

  function paintNotes() {
    const have = new Map([...box.children].map((el) => [el.dataset.id, el]));
    const ids = new Set(room.notes.map((n) => n.id));
    for (const [id, el] of have) if (!ids.has(id)) el.remove();
    let next = box.firstChild;
    // Notes keep their order, so one already on screen is never moved.
    for (const note of room.notes) {
      const el = have.get(note.id);
      if (el === next && el) next = el.nextSibling;
      else box.insertBefore(el ?? noteElement(note, startAnswer), next);
    }
    authorLines(box);
    room.notes.forEach((note, i) => {
      const el = box.children[i];
      write(
        el.querySelector(".meta"),
        [
          since(note.at),
          note.project && "project: " + note.project,
          note.to && "to " + note.to,
          note.id.slice(14, 20),
        ]
          .filter(Boolean)
          .join(" · "),
      );
      paintReactions(el, note, toggleReactPick, sendReaction);
    });
    earlier.hidden = !room.more;
    $(".thread > .quiet").hidden = !(
      room.loaded &&
      !room.offline &&
      !room.notes.length
    );
  }

  function paint() {
    place.hold(() => {
      paintCast();
      paintNotes();
      write($("#notice"), roomNotice());
    });
    const last = room.notes.at(-1)?.id;
    if (!room.follow && newest && last > newest)
      latest.textContent = "↓ New note";
    newest = last;
  }

  async function loadCast() {
    clearTimeout(agentList.timer);
    const epoch = visibilityEpoch;
    await readAgents();
    if (current !== room || !main.isConnected) return;
    clearTimeout(agentList.timer);
    agentList.timer = setTimeout(loadCast, 5000);
    paint();
    void settle(epoch);
  }

  latest.onclick = () => {
    place.jump();
    rest(main);
  };
  earlier.onclick = () => earlierNotes(earlier);
  draft.oninput = () => {
    if (draft.value !== room.draft) {
      room.draft = draft.value;
      room.clientId = null;
      room.said = "";
      saveRoomDraft(room.draft, room.replyTo, room.clientId, room.lostPost);
    }
    paintCompose();
    write($("#notice"), roomNotice());
  };
  draft.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void postRoomNote();
    }
  };
  replyCancel.onpointerdown = (e) => {
    if (document.activeElement === draft) e.preventDefault();
  };
  replyCancel.onclick = () => {
    room.replyTo = null;
    room.clientId = null;
    room.said = "";
    saveRoomDraft(room.draft, room.replyTo, room.clientId, room.lostPost);
    paintCompose();
    write($("#notice"), roomNotice());
    draft.focus({ preventScroll: true });
  };
  // Keep focus on the draft during tap so header/faces don't jump before click fires.
  send.onpointerdown = (e) => {
    if (document.activeElement === draft) e.preventDefault();
  };
  send.onclick = () => void postRoomNote();
  room.paint = onLayout = paint;
  room.paintCompose = paintCompose;
  const { follow, spot } = room;
  paintCompose();
  paint();
  const row = !follow && [...box.children].find((el) => el.dataset.id === spot?.id)?.querySelector(".text");
  if (row) place.stay({ ...spot, row });
  room.leave = () => {
    if (!main.isConnected) return;
    const mark = place.mark();
    room.spot = mark && { id: mark.row.closest("[data-id]").dataset.id, at: mark.at, lines: mark.lines };
  };
  loadCast();
  pollRoom();
}
