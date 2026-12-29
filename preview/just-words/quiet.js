// How much of the choir is on screen, laid over the real phone page. It changes what
// is drawn and nothing else: the page keeps its own draft, photos, sending and requests.
const quietScreen = (() => {
  const saved = "choraleScreen";
  // The words under the choice, and the few there is room for beside the keyboard.
  const choices = {
    Everyone: ["", ""],
    "One to one": ["Only this singer is on screen. Others are hidden, not shut out.", "Others are hidden."],
    "Just words": ["A quieter screen. This conversation is still saved.", "Still saved."],
  };
  const app = document.querySelector("#app");
  const settle = 1000;
  let mode = "Everyone",
    on = false,
    besideEach = false,
    timer,
    unlock,
    card = null,
    bar;
  try {
    const was = localStorage.getItem(saved);
    if (Object.hasOwn(choices, was)) mode = was;
  } catch {}
  on = mode !== "Everyone";
  document.body.classList.toggle("quiet", on);

  const el = (tag, text = "", kind = "") => {
    const made = document.createElement(tag);
    made.textContent = text;
    if (kind) made.className = kind;
    return made;
  };
  const put = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const chatting = () => typeof current?.address === "string";

  function build() {
    const made = el("section", "", "words");
    made.setAttribute("aria-label", "Screen");
    const group = el("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Who is on screen");
    for (const name of Object.keys(choices)) {
      const button = el("button", name);
      button.type = "button";
      // Pressing it must not take the keyboard away from a half-written sentence.
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => turn(name);
      group.append(button);
    }
    made.append(group, el("p", "", "saved"), el("p", "", "others"), el("p", "", "short"));
    made.lastChild.setAttribute("aria-hidden", "true");
    return made;
  }

  function others() {
    if (agentList.offline) return "Can’t check whether other singers need you.";
    const here = (a) => (current.address ? a.address === current.address : a.pinned);
    const n = agentList.agents.filter((a) => isBlocked(a) && !here(a)).length;
    return !n ? "" : n === 1 ? "1 other singer needs you." : n + " other singers need you.";
  }

  function label() {
    for (const button of bar.querySelectorAll("button"))
      button.setAttribute("aria-pressed", String(button.textContent === mode));
    // Only a conversation keeps its singer on screen.
    const kept = mode !== "One to one" || app.querySelector(".staying");
    [".saved", ".short"].forEach((kind, i) => {
      const words = bar.querySelector(kind);
      put(words, kept ? choices[mode][i] : "Faces are hidden.");
      words.hidden = !on;
    });
    const count = bar.querySelector(".others");
    put(count, on && chatting() ? others() : "");
    count.hidden = !count.textContent;
  }

  async function watch() {
    clearTimeout(timer);
    if (!on) return;
    if (chatting()) {
      const was = bar.offsetHeight;
      await readAgents();
      label();
      if (bar.offsetHeight !== was) onLayout();
    }
    clearTimeout(timer);
    if (on) timer = setTimeout(watch, 5000);
  }

  // Without a hood to show it, the program is named.
  function program() {
    const title = document.querySelector("a.me .title");
    if (!title) return;
    let line = title.querySelector(".program");
    const name = mode === "Just words" ? programs[current.app] || current.app : "";
    if (!name) return line?.remove();
    if (!line) title.append((line = el("small", "", "program")));
    put(line, name);
  }

  // A request says who is waiting, and what for only once it is opened.
  // The page itself tells a screen reader when one arrives.
  function asks() {
    const box = document.querySelector("#request");
    if (!box) return;
    let gate = document.querySelector("#asks");
    if (!gate) {
      gate = el("div");
      gate.id = "asks";
      box.before(gate);
    }
    if (box.firstChild !== card) {
      card = box.firstChild;
      box.classList.remove("opened");
      box.inert = false;
    }
    if (!on || !card) return gate.replaceChildren();
    let button = gate.firstChild;
    if (!button) {
      button = el("button");
      button.type = "button";
      button.onclick = () => {
        const open = box.classList.toggle("opened");
        // The choices appear near the finger, so a second tap must not land on one.
        box.inert = open;
        clearTimeout(unlock);
        const mine = card;
        if (open)
          unlock = setTimeout(() => {
            if (card === mine) box.inert = false;
          }, settle);
        asks();
        onLayout();
      };
      gate.append(button);
    }
    const open = box.classList.contains("opened");
    button.setAttribute("aria-expanded", String(open));
    put(button, open ? "Hide the request" : who(current) + " needs you. Open the request");
  }

  // Notes from other singers share the thread, so they are found by their turn.
  function notes() {
    if (!chatting()) return;
    document
      .querySelectorAll("main.thread > article")
      .forEach((row, i) => row.classList.toggle("aside", current.shown[i]?.note === true));
  }

  /** One to one: the singer whose conversation is open stays, with a resting face. */
  function faces() {
    for (const img of app.querySelectorAll(".avatar")) {
      const place = img.closest("a.me, main.thread .by:not(.Cami, .note)");
      const stays = mode === "One to one" && chatting() && !!place && (besideEach || place.matches("a.me"));
      if (img.classList.contains("staying") === stays) continue;
      img.classList.toggle("staying", stays);
      if (img.tagName === "IMG" && current.face)
        img.src = stays ? current.face.replace(/\.svg$/, "Resting.svg") : current.face;
    }
  }

  function dress() {
    const header = app.querySelector("header");
    if (!header) return;
    const fresh = !bar?.isConnected;
    if (fresh) header.after((bar = build()));
    notes();
    faces();
    program();
    asks();
    label();
    if (!fresh) return;
    onLayout();
    watch();
  }

  /** Draws the change around the first message on screen. */
  function around(change) {
    const main = app.querySelector("main");
    const top = () => main.getBoundingClientRect().top;
    const row = [...main.querySelectorAll("article")].find(
      (a) => a.getBoundingClientRect().bottom > top(),
    );
    const was = row && row.getBoundingClientRect().top - top();
    change();
    if (row && !current.follow) main.scrollTop += row.getBoundingClientRect().top - top() - was;
    onLayout();
  }

  function turn(next) {
    if (next === mode) return;
    mode = next;
    on = mode !== "Everyone";
    around(() => {
      document.body.classList.toggle("quiet", on);
      document.querySelector("#request")?.classList.remove("opened");
      dress();
    });
    try {
      localStorage.setItem(saved, mode);
    } catch {}
    watch();
  }

  function beside(each = !besideEach) {
    besideEach = each;
    around(dress);
  }

  new MutationObserver(dress).observe(app, { childList: true, subtree: true });
  return { turn, beside, look: watch };
})();
