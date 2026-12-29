// The stand slides over a conversation. docs/architecture/music-stand.md has the design.
const ribbonPath = "M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z";
const standButton =
  '<button hidden class="circle" id="toStand" aria-haspopup="dialog">' + iconFrom("M5 4l7 2 7-2v9l-7 2-7-2ZM12 6v14M8 21h8") + "<span></span></button>";
const standSheets =
  '<dialog id="stand" aria-labelledby="standTitle"><div id="standBar"><h2 id="standTitle" tabindex="-1"></h2><button type="button" id="standClose" aria-label="Close stand">Close</button></div><p id="standSaid" role="status"></p><div id="standWords"></div></dialog>' +
  '<dialog id="keeping" aria-labelledby="keepingTitle"><h2 id="keepingTitle" tabindex="-1"></h2><blockquote></blockquote><p id="keepingSaid" role="status"></p><div></div><button type="button">Cancel</button></dialog>';
const ribbonButton =
  '<button hidden type="button" id="ribbon" aria-label="Bookmark" title="Bookmark">' + iconFrom(ribbonPath) + "</button>";

function action(words, act) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = words;
  button.onclick = act;
  return button;
}

/**
 * A button that can appear under the finger that asked for it. A press counts only if it began a little after the
 * button came up and after the last press, so tapping on and on never sets it off.
 */
function unhurried({ timeStamp: last }, words, act) {
  let shown, began;
  // Counts from when the page has been drawn. One that is stuck hasn't shown anybody anything.
  const wait = () => {
    shown = Infinity;
    requestAnimationFrame(() => requestAnimationFrame(() => (shown = performance.now())));
  };
  wait();
  const button = action(words, ({ timeStamp }) => {
    // Two clocks, each compared only with itself: when presses were made, and when this page got to them.
    const early = (began ?? timeStamp) - last < 600 || performance.now() - shown < 600;
    last = timeStamp;
    wait();
    began = undefined;
    if (!early) act();
  });
  button.onpointerdown = ({ timeStamp }) => (began = timeStamp);
  return button;
}

/** Asks who a passage is for, and shows exactly what would travel before it does. */
function keepingSheet(sheet, change, done) {
  const [heading, words, said, choices, cancel] = sheet.children;
  let busy = false;
  cancel.onclick = () => sheet.close();
  // Closing part way wouldn't stop it, so the answer is waited for.
  sheet.oncancel = (event) => busy && event.preventDefault();
  sheet.onclose = done;
  async function send(key, wanted, after) {
    if (busy) return;
    busy = choices.inert = cancel.disabled = true;
    said.textContent = "Saving…";
    try {
      await change(key, wanted);
      sheet.close();
      tell(after);
    } catch (error) {
      said.textContent = troubleWith(error);
    }
    busy = choices.inert = cancel.disabled = false;
  }
  return ({ key, source, passage, before, name }) => {
    const add = (choir) => ({ add: { source, ...passage, choir } });
    const small = document.createElement("p");
    small.textContent = "Every singer can read these words. Nothing else goes with them: not who said it, or where. Taking them down later can’t undo what somebody has read.";
    const ask = (asked) => {
      const was = asked.currentTarget.getBoundingClientRect();
      const share = unhurried(asked, "Share with the choir", () => send(key, add(true), "Shared with the choir."));
      heading.textContent = "Share these words with everyone?";
      choices.replaceChildren(small, share);
      sheet.scrollTop = 0;
      keepApart(share, was);
      heading.focus();
    };
    heading.textContent = "Bookmark";
    words.textContent = passage.text;
    said.textContent = "";
    choices.replaceChildren(
      ...(before ? [] : [action(`Just ${name} and me`, () => send(key, add(false), "Bookmarked."))]),
      ...(before?.choir ? [] : [action("Whole choir…", ask)]),
      ...(before ? [action("Remove bookmark", () => send(key, { remove: before.id }, "Bookmark removed."))] : []),
    );
    sheet.showModal();
    sheet.scrollTop = 0;
    heading.focus();
  };
}

/**
 * The stand and its bookmarks in one conversation. `goTo` gives a function that
 * shows a passage on the page, or null if its message isn't there.
 */
function musicStand(c, { main, footer, goTo, openNote }) {
  const button = $("#toStand"), sheet = $("#stand"), heading = $("#standTitle"), body = $("#standWords"), ribbon = $("#ribbon");
  const kept = bookmarksOf(c, () => main.isConnected && paint());
  const said = $("#standSaid");
  let chosen = null, pressing = false, drawn, alone = null;
  const usable = () => !c.local && !c.terminalOnly && !!c.draftKey;
  // A real button's words are left out when she copies several messages.
  function offer(speaker) {
    const on = !!canKeep() && !!turnOf(speaker);
    if (speaker.tabIndex === (on ? 0 : -1)) return;
    if (!on) for (const name of ["role", "tabindex", "aria-label"]) speaker.removeAttribute(name);
    else {
      speaker.tabIndex = 0;
      speaker.setAttribute("role", "button");
      speaker.setAttribute("aria-label", speaker.textContent + ". Bookmark this message");
    }
  }
  const keeping = keepingSheet($("#keeping"), kept.change, () => {
    getSelection().removeAllRanges();
    pressing = false;
    notice();
  });

  /** The turn a message on the page came from, if it can be found again later. */
  function turnOf(row) {
    const turn = c.shown[[...main.children].indexOf(row.closest("article"))];
    return turn?.id && !turn.stop && !turn.gap ? turn : null;
  }
  const canKeep = () => usable() && c.transcript && c.kept.key === c.draftKey && c.kept.ready && !c.kept.private;
  function choose(row, passage) {
    const turn = turnOf(row), key = c.draftKey;
    if (!turn || !passage || !canKeep()) return;
    const before = c.kept.list.find((one) => one.source === turn.id && one.start === passage.start && one.end === passage.end);
    keeping({ key, source: turn.id, passage, before, name: who(c) });
  }
  function notice() {
    if (pressing) return;
    const found = canKeep() && !$("dialog[open]") ? selectedIn(main) : null;
    chosen = found && turnOf(found.row) ? found : null;
    ribbon.hidden = !chosen;
    footer.classList.toggle("choosing", !!chosen);
  }
  const gone = new AbortController();
  document.addEventListener("selectionchange", () => (main.isConnected ? notice() : gone.abort()), { signal: gone.signal });
  // An iPhone can drop the selection as a finger lands, before the tap counts.
  ribbon.onpointerdown = (event) => {
    event.preventDefault();
    pressing = true;
  };
  ribbon.onpointercancel = () => {
    pressing = false;
    notice();
  };
  // A finger that slides off never makes a tap.
  ribbon.onpointerup = () => setTimeout(() => {
    if (!pressing || $("#keeping").open) return;
    pressing = false;
    notice();
  }, 400);
  ribbon.onclick = () => chosen && choose(chosen.row, chosen.passage);

  async function find(one) {
    const { key } = c.kept;
    const show = goTo(one);
    if (show) {
      // Closing puts her back on the button, so the passage comes after.
      sheet.close();
      return show();
    }
    said.textContent = "";
    try {
      const message = await kept.message(key, one.id);
      if (sheet.open && key === c.draftKey) earlier(one, message);
    } catch (error) {
      said.textContent = troubleWith(error);
    }
  }
  /** A message from further back than the page goes, by itself. */
  function earlier(one, { by, text: words, note }) {
    alone = c.draftKey;
    const back = action("‹ Stand", () => {
      alone = drawn = null;
      paint();
      heading.focus();
    });
    const article = document.createElement("article"), row = document.createElement("p");
    row.append(by === "Cami" || note ? linked(words) : replyOr(words));
    article.append(row);
    heading.textContent = "From " + by + ", earlier";
    body.replaceChildren(back, article);
    const range = rangeOf(row, one);
    showPassage(row, range);
    (range?.startContainer.parentElement ?? row).scrollIntoView({ block: "center" });
    heading.focus({ preventScroll: true });
  }

  const line = (tag, words, kind) => {
    const el = document.createElement(tag);
    el.textContent = words;
    if (kind) el.className = kind;
    return el;
  };
  async function drop(change, after) {
    body.inert = true;
    said.textContent = "";
    try {
      await kept.change(c.kept.key, change);
      said.textContent = after;
    } catch (error) {
      said.textContent = troubleWith(error);
    }
    body.inert = false;
    paint();
    heading.focus();
  }
  function pin(one) {
    const el = line("li", "", one.choir ? "pin shared" : "pin");
    const words = action(one.text, () => find(one));
    words.className = "words";
    const remove = action("Remove", () => drop({ remove: one.id }, "Bookmark removed."));
    remove.setAttribute("aria-label", "Remove: " + one.text.slice(0, 60));
    el.append(line("small", one.choir ? "Whole choir" : `Just ${who(c)} and me`), words, remove);
    return el;
  }
  function away(one) {
    const el = line("li", "", "pin shared");
    const remove = action("Take down", () => drop({ takeDown: one.id }, "Taken down."));
    remove.setAttribute("aria-label", "Take down: " + one.text.slice(0, 60));
    el.append(line("p", one.text, "words"), remove);
    return el;
  }
  const listOf = (rows) => {
    const list = document.createElement("ul");
    list.append(...rows);
    return list;
  };
  function contents() {
    const { list, elsewhere, unread, ready } = c.kept, parts = [];
    if (typeof c.left?.line === "string" && c.left.line.trim())
      parts.push(line("h3", "Where we left off"), line("p", c.left.line), action("Read the note", () => {
        sheet.close();
        openNote();
      }));
    parts.push(line("h3", "Bookmarks"));
    const wrong = c.kept.trouble || (unread ? "Some bookmarks can’t be read just now." : "");
    if (wrong) parts.push(line("p", wrong, "offline"));
    if (c.kept.private) parts.push(line("p", "This conversation is private, so nothing new from it is kept.", "quiet"));
    else if (!ready && !wrong) parts.push(line("p", "Looking…", "quiet"));
    else if (ready && !list.length) parts.push(line("p", "Select a passage or tap a name in the conversation.", "quiet"));
    if (list.length) parts.push(listOf(list.map(pin)));
    if (elsewhere.length) {
      const fold = document.createElement("details");
      fold.open = !!body.querySelector("details")?.open;
      fold.append(line("summary", `Shared from other conversations (${elsewhere.length})`), listOf(elsewhere.map(away)));
      parts.push(fold);
    }
    return parts;
  }

  function paint() {
    if (usable()) kept.follow();
    button.hidden = !usable();
    const { list } = c.kept, count = list.length;
    write(button.querySelector("span"), count ? String(count) : "");
    button.setAttribute("aria-label", `${who(c)}’s stand` + (count ? `, ${count} bookmark${count > 1 ? "s" : ""}` : ""));
    if (!usable()) sheet.close();
    for (const speaker of main.querySelectorAll(".speaker")) offer(speaker);
    notice();
    // One message on its own stays put until she goes back to the stand.
    if (!sheet.open || (alone && alone === c.draftKey)) return;
    alone = null;
    const next = JSON.stringify([who(c), c.left?.line, c.kept]);
    if (next === drawn) return;
    drawn = next;
    heading.textContent = who(c) + "’s stand";
    body.replaceChildren(...contents());
  }
  button.onclick = () => {
    clearPassage();
    alone = drawn = null;
    said.textContent = "";
    sheet.showModal();
    paint();
    void kept.read();
    sheet.scrollTop = 0;
    heading.focus();
  };
  $("#standClose").onclick = () => sheet.close();
  sheet.onclose = () => alone && clearPassage();
  body.addEventListener("drawn", ({ detail }) => detail());

  return {
    paint,
    /** A speaker's name, which keeps the whole of the message under it. */
    speaker(name) {
      const el = line("strong", name, "speaker");
      const press = () => {
        // Dragging across a name to copy it isn't a tap on it.
        if (!el.hasAttribute("role") || !getSelection().isCollapsed) return;
        const row = el.closest("article").querySelector("p");
        choose(row, wholeOf(row));
      };
      el.onclick = press;
      el.onkeydown = (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        press();
      };
      return el;
    },
  };
}
