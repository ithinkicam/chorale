// Reads one file from the Mac over whatever is open, which stays as it was. The
// Mac is asked only after a tap. What it says is held here until Close, and is
// never put in the browser's storage or the address.
const files = (() => {
  const $ = (selector) => document.querySelector(selector);
  const box = $("#reader"), title = $("#readerTitle"), about = $("#readerAbout"), said = $("#readerSaid"),
    view = $("#readerView"), back = $("#readerBack"), again = $("#readerAgain"), close = $("#readerClose");
  const notHere = "This isn’t a file the phone can open.";
  let trail = [], opener, asking, y = 0;

  async function ask(query) {
    const res = await fetch("api/reader?" + new URLSearchParams(query), {
      cache: "no-store",
      signal: asking.signal,
    });
    if (!res.ok) throw res.status;
    return res.json();
  }
  async function listOf(project) {
    const { documents, unread } = await ask({ id: project });
    if (!Array.isArray(documents)) throw 0;
    return { documents, unread };
  }
  async function find({ path, from, document }) {
    if (document) return { id: from.project, key: document };
    if (from.agent !== undefined) {
      // June's conversation is opened without an address.
      if (!from.agent && !agentList.agents.some((agent) => agent.pinned)) await readAgents();
      const agent = from.agent || agentList.agents.find((agent) => agent.pinned)?.address;
      if (!agent) throw agentList.offline ? 0 : 404;
      return ask({ agent, path });
    }
    const found = documentNamed((await listOf(from.project)).documents, path, from.base);
    if (!found) throw 404;
    return { id: from.project, key: found.key };
  }
  const why = (error) =>
    error === 403 ? "The Mac refused access to this file (403)."
    : error === 404 || error === 400 ? notHere
    : "This file can’t be read right now.";

  function wait(words) {
    asking?.abort();
    const mine = (asking = new AbortController());
    setTimeout(() => mine.abort(), 20000);
    title.hidden = about.hidden = again.hidden = true;
    title.textContent = about.textContent = "";
    view.replaceChildren();
    said.textContent = words;
    back.hidden = trail.length < 2;
    box.scrollTop = 0;
  }
  function settle(name, words, ...inside) {
    title.textContent = name;
    title.hidden = false;
    about.textContent = words;
    about.hidden = !words;
    said.textContent = "";
    view.replaceChildren(...inside);
    // Only from where opening left it, so a move she has made since stays.
    if ([box, close, back, document.body].includes(document.activeElement)) title.focus({ preventScroll: true });
  }
  function drawText({ text, kind }) {
    const all = document.createElement("article"), words = document.createElement(kind === "markdown" ? "p" : "pre");
    words.append(kind === "markdown" ? documentOf(text) : text);
    all.append(words);
    return all;
  }
  function goTo(heading) {
    const plain = (words) => words.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");
    let wanted = heading;
    try {
      wanted = decodeURIComponent(heading);
    } catch {}
    const found = [...view.querySelectorAll("[role=heading]")].find((el) => plain(el.textContent) === wanted.toLowerCase());
    if (!found) return;
    found.tabIndex = -1;
    found.focus({ preventScroll: true });
    found.scrollIntoView();
  }
  /** The last on the trail, read again. `returning` goes to where it was left. */
  async function show(returning) {
    const at = trail.at(-1);
    wait("Opening…");
    const mine = asking;
    try {
      if (at.list) {
        const { documents, unread } = await listOf(at.from.project);
        if (asking !== mine) return;
        settle(at.name, "", ...listed(at, documents, unread));
      } else {
        const { path, heading } = at.path ? fileParts(at.path) : { heading: "" };
        const found = await find({ ...at, path });
        const got = await ask({ id: found.id, document: found.key });
        if (asking !== mine) return;
        if (typeof got.text !== "string") throw 0;
        const other = found.same === false ? "This is the shelf’s copy. The one named in the conversation is in another folder, and may differ. " : "";
        const day = dayOf(got.updated);
        const words = drawText(got);
        // The title above already says it.
        const [first] = words.querySelectorAll("[role=heading]");
        if (first && first === words.firstChild.firstChild && first.textContent.trim() === got.name) first.remove();
        openable(words, { project: found.id, base: got.place });
        settle(got.name || got.place, other + got.place + (day ? " · " + day : ""), words);
        if (heading && !returning) goTo(heading);
      }
      if (returning) box.scrollTop = at.y ?? 0;
    } catch (error) {
      if (asking !== mine) return;
      said.textContent = why(error);
      again.hidden = [400, 403, 404].includes(error);
    }
  }
  function listed({ from }, documents, unread) {
    const list = document.createElement("ul");
    for (const { key, name, place } of documents) {
      const row = document.createElement("li"), open = document.createElement("button"), where = document.createElement("small");
      open.type = "button";
      where.textContent = place;
      open.append(name, where);
      open.onclick = () => next({ from, document: key });
      row.append(open);
      list.append(row);
    }
    const note = document.createElement("p");
    note.textContent = !documents.length && !unread ? "There’s nothing to read here yet."
      : unread ? (unread === 1 ? "One file can’t be read on the phone." : "Some files can’t be read on the phone.") : "";
    return [...(documents.length ? [list] : []), ...(note.textContent ? [note] : [])];
  }
  function next(one) {
    if (box.open) trail.at(-1).y = box.scrollTop;
    else {
      opener = document.activeElement;
      trail = [];
    }
    trail.push(one);
    if (!box.open) box.showModal();
    // What was tapped goes, so focus waits on Close until the words are here.
    close.focus({ preventScroll: true });
    show();
  }
  const from = (e) => {
    const { file } = e.target.closest?.(".open-file") ?? {};
    if (file) e.preventDefault();
    return file;
  };
  document.addEventListener("click", (e) => {
    const file = from(e);
    if (!file || !getSelection().isCollapsed) return;
    e.target.closest(".open-file").focus({ preventScroll: true });
    next(file);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
    const file = from(e);
    if (file) next(file);
  });
  back.onclick = () => {
    trail.pop();
    close.focus({ preventScroll: true });
    show(true);
  };
  again.onclick = () => {
    close.focus({ preventScroll: true });
    show(true);
  };
  close.onclick = () => box.close();
  box.addEventListener("close", () => {
    asking?.abort();
    asking = null;
    trail = [];
    for (const el of [title, about, said, view]) el.replaceChildren();
    // A reply that grew has been drawn again, so what was tapped may be gone.
    if (opener && !opener.isConnected) $("main")?.focus({ preventScroll: true });
    opener = null;
  });
  return {
    /** Everything there is to read about a project. */
    list: (project, name) => next({ from: { project }, list: true, name }),
    close: () => box.close(),
  };
})();
