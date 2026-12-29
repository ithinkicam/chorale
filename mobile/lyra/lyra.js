// Separate chats share a renderer. Only rehearsal reaches Herdr.
const lyraLink = "./#lyra";
const lyraProfileLink = "./#lyra-profile";
const lyraLimit = 1200;
const lyraBytes = (text) => new TextEncoder().encode(text).length;
const lyraTooLong = (text) => lyraBytes(text) > lyraLimit;
const lyraHeart =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 12 12" shape-rendering="crispEdges"><path fill="#ff8fb3" d="M2 3h3v1h2v-1h3v1h1v3h-1v1h-1v1h-1v1h-1v1h-2v-1h-1v-1h-1v-1h-1v-1h-1v-3h1z"/><path fill="#ffd3e0" d="M3 4h1v1h-1z"/></svg>',
  );
function lyraFace() {
  const face = typeof lyraPortrait === "function" ? lyraPortrait() : "";
  return typeof face === "string" && face.startsWith("data:image/svg+xml") ? face : lyraHeart;
}
function lyraRow() {
  const row = document.createElement("a"), info = document.createElement("div");
  row.className = "toLyra";
  row.href = lyraLink;
  info.className = "info";
  const name = document.createElement("b"), where = document.createElement("small");
  name.textContent = "Lyra ❤️";
  where.textContent = "On this Mac";
  info.append(name, where);
  row.append(avatar(lyraFace(), "Lyra"), info);
  return row;
}
/** What is true of how she runs. */
const lyraFacts = (c) => [
  avatar(c.face, "Lyra"),
  ...nameParts(c.title, "she/her"),
  ...storyParts({ about: "Lyra is a singer who lives on this Mac. She wears a lavender hood, with a crescent at her collar and a keyhole on her back." }),
  c.list,
  text("h2", "Details"),
  factList([
    ["Status", lyraStatus(c)],
    ["Runs on", "Neutrino-2, a model on this Mac mini."],
    ["Replies", "She answers when you write to her. She doesn’t run in between, or write first."],
    ["Sees", "Everything on that list, and at most your last seven exchanges, fewer when they’re long. Older messages may still be on the page, but she can’t see them."],
    ["Private", "Your messages, her answers and the list are kept on this Mac, and go to no other service. The other singers aren’t sent them."],
    ["Can do", "Talk with you. No tools: she can’t open files, run commands or look things up, or change the list."],
  ]),
];
const lyraStatus = (c) => (c.failed ? "Here" : c.status);
/** Only her status changes, so what is being written or read here is left alone. */
function lyraProfile(c, main) {
  if (c.rehearsal) {
    if (!main.firstChild) main.append(avatar(c.face, "Lyra"),
      ...nameParts(c.title, "she/her"),
      text("p", "This conversation also appears in Herdr on the Mac. Your private Lyra chat and its memory list stay separate."),
      text("p", "Send /keep to save the last exchange or /pages to read the notebook. Lyra sees excerpts from the last three saved exchanges. Closing the terminal clears this view. Herdr can keep scrollback."));
    return;
  }
  if (main.contains(c.list)) return void (main.querySelector("dl dd").textContent = lyraStatus(c));
  c.list = lyraList();
  main.replaceChildren(...lyraFacts(c));
}
async function askLyra(c, message) {
  const res = await fetch(c.rehearsal ? "api/lyra/rehearsal" : "api/lyra", {
    cache: "no-store",
    signal: AbortSignal.timeout(message ? 180000 : 10000),
    ...(message && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Chorale": "1" },
      body: JSON.stringify(message),
    }),
  });
  if (!res.ok) throw res.status;
  const { messages, busy } = await res.json();
  if (
    typeof busy !== "boolean" ||
    !Array.isArray(messages) ||
    !messages.every((m) => ["user", "assistant"].includes(m?.role) && typeof m.text === "string" && typeof m.id === "string" && m.id)
  )
    throw 0;
  return { messages, busy };
}
const lyraTrouble = (error) =>
  (error === 409
    ? "Not sent. Something else was said first."
    : error === 503
      ? "Lyra couldn’t answer."
      : error >= 400 && error < 500
        ? "Lyra couldn’t take that message."
        : "That didn’t get through to Lyra.") + " Your words are still here.";

/** Makes her conversation from an ordinary one. */
function lyraChat(c, rehearsal = false) {
  const draftKey = rehearsal ? "lyra-rehearsal" : "lyra";
  let last = null, wrong;
  Object.assign(c, {
    local: true, rehearsal,
    address: "",
    name: "Lyra",
    title: rehearsal ? "Lyra · Mac" : "Lyra ❤️",
    face: lyraFace(),
    draftKey,
    draft: saved.get(draftKey),
    // The last message whose answer hasn't been seen. It outlives a reload.
    unsure: saved.unsure(draftKey),
    tooLong: lyraTooLong,
  });
  c.waiting = !!c.unsure;
  function heard({ messages, busy }) {
    last = messages.at(-1)?.id ?? null;
    c.key = draftKey;
    c.offline = "";
    c.turns = messages.map(({ role, text, id }) => ({ id: role + " " + id, by: role === "user" ? "Cami" : "Lyra", text }));
    if (c.unsure && messages.some((m) => m.role === "user" && m.id === c.unsure.id)) {
      landed();
      // The Mac can still say busy for a moment after it has saved her answer.
      busy = false;
    }
    else if (c.waiting && !busy && !c.posting) {
      c.waiting = false;
      if (c.draft === c.unsure?.text) {
        c.failed = true;
        c.notice = lyraTrouble(wrong);
      } else {
        // She has deleted or changed those words since, so there is nothing to say.
        c.unsure = null;
        saved.setUnsure(draftKey, null);
      }
    }
    c.pending = c.posting || (c.waiting && busy);
    c.canSend = !busy && !c.posting;
    if (busy || !c.notice) c.failed = false;
    c.status = busy || c.posting ? "Thinking" : c.failed ? "Not sent" : "Here";
    if (c.pending) c.notice = "Lyra is thinking. Your words stay here until she answers.";
    else if (busy) c.notice = "Lyra is answering another message.";
    else if (/^Lyra is /.test(c.notice)) c.notice = "";
  }
  function landed() {
    // Words changed since then are a new draft.
    if (c.draft === c.unsure.text) {
      c.draft = "";
      saved.set(draftKey, "");
    }
    c.unsure = null;
    saved.setUnsure(draftKey, null);
    c.waiting = c.posting = false;
    c.notice = "";
  }
  c.look = async () => {
    clearTimeout(c.next);
    if (c.polling) return;
    c.polling = true;
    const { acts } = c;
    try {
      const next = await askLyra(c);
      if (acts === c.acts) heard(next);
    } catch (error) {
      if (acts === c.acts && !c.posting) {
        c.pending = c.canSend = false;
        c.status = "Not connected";
        c.offline =
          (error === 403
            ? "Access to Lyra was refused (403)."
            : error === 503 || error === 404
              ? c.rehearsal
                ? "Not running on the Mac."
                : "Lyra isn’t available right now."
              : "Can’t reach Lyra.") +
          (c.waiting
            ? " Your message may have reached her." + (c.draft === c.unsure?.text ? " Your words are still here." : "")
            : c.turns.length
              ? " Messages shown may be out of date."
              : "");
      }
    } finally {
      c.polling = false;
      // A message on its way is followed to its end, wherever she goes on the page.
      if (current === c || c.pending) c.next = setTimeout(c.look, acts === c.acts ? 4000 : 0);
      repaint(c);
    }
  };
  c.say = async () => {
    const { draft: text } = c;
    if (c.pending || !c.canSend || !text.trim() || lyraTooLong(text)) return;
    aloud.stop();
    const { id } = c.unsure?.text === text ? c.unsure : { id: crypto.randomUUID() };
    c.unsure = { id, text };
    saved.setUnsure(draftKey, c.unsure);
    c.acts++;
    c.posting = c.pending = c.waiting = true;
    c.canSend = false;
    c.follow = true;
    wrong = undefined;
    c.failed = false;
    c.status = "Thinking";
    c.notice = "Lyra is thinking. Your words stay here until she answers.";
    repaint(c);
    try {
      const next = await askLyra(c, { text, id, after: last });
      // Looking may have found it first, and she may have written again since.
      if (c.unsure?.id !== id) return;
      c.acts++;
      landed();
      heard(next);
      repaint(c);
    } catch (error) {
      if (c.unsure?.id !== id) return;
      wrong = error;
      c.acts++;
      c.posting = false;
      // The answer can be lost while the message isn't, so the Mac has the last word.
      await c.look();
    }
  };
  return c;
}
