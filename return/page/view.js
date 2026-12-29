import { questInfo, projectGroups, suggestions } from "./quests.js";
import { picture } from "./pictures.js";
import { dayOf, states } from "./shelf.js";
import { pocket } from "./pocket.js";

const make = (tag, text, kind, ...inside) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (kind) el.className = kind;
  el.append(...inside);
  return el;
};
function art({ id, title }) {
  const frame = make("div", "", "picture"), rows = picture(id);
  frame.setAttribute("aria-hidden", "true");
  if (!rows) {
    frame.append(make("span", [...title.trim()][0].toUpperCase(), "letter"));
    return frame;
  }
  const canvas = make("canvas"), pen = canvas.getContext("2d");
  canvas.width = Math.max(...rows.map((row) => row.length));
  canvas.height = rows.length;
  rows.forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    pen.fillStyle = color;
    pen.fillRect(x, y, 1, 1);
  }));
  frame.append(canvas);
  return frame;
}
function statusLabel(info, state) {
  const label = make("span","",info.blocker ? "blocked" : state==="done" ? "landed" : "byline");
  const mark = /^[◉◐◷×✓] /.exec(info.label);
  if (mark) {
    const icon = make("span",mark[0]);
    icon.setAttribute("aria-hidden","true");
    label.append(icon);
  }
  label.append(info.label.slice(mark ? mark[0].length : 0));
  return label;
}
function touched({ updated }) {
  const day = dayOf(updated);
  return make("span", day ? "Last touched " + day.replace(/ (?=\d)/g, "\u00a0") : "No date was written down", "quiet");
}
function heading(text) {
  const h1 = make("h1", text);
  h1.tabIndex = -1;
  return h1;
}

const groupOf = (summary) => summary.dataset.group || summary.textContent.split(",")[0];

const part = (title, text, missing) =>
  make("section", "", "", make("h2", title), text.trim() ? make("p", text) : make("p", missing, "quiet"));

const written = ({ text, items }) => (text ? make("p", text) : make("ul", "", "", ...items.map((item) => make("li", item))));

const place = (path) => {
  const span = make("span", path);
  span.dataset.path = path;
  return span;
};
function excerpt({ note, heading, path, blocks }) {
  const title = make("h3", heading || note);
  title.tabIndex = -1;
  return make("section", "", "passage", title, ...blocks.map(written),
    make("p", (heading && note !== path ? `From “${note}”, ` : "From "), "quiet", place(path), ". Any code or tables are left out."));
}
function wayBack({ returnLabel, passages }) {
  if (!returnLabel.trim() || !passages.length) return [make("p", "No way back was written down.", "quiet")];
  const button = make("button", "", "main"), way = make("div", "", "", ...passages.map(excerpt));
  const turn = (open) => {
    way.hidden = !open;
    button.textContent = open ? "Close the note" : returnLabel;
    button.setAttribute("aria-expanded", String(open));
  };
  way.id = "way";
  button.setAttribute("aria-controls", way.id);
  button.onclick = () => {
    turn(way.hidden);
    if (!way.hidden) way.querySelector("h3").focus();
  };
  turn(false);
  return [button, way];
}


const frame = `<div id="view"></div>
<section id="pocket" aria-labelledby="pocket-title">
<h2 id="pocket-title"></h2>
<p id="pocket-about"></p>
<label for="thought">Your thought</label>
<textarea id="thought" rows="3" aria-describedby="pocket-about"></textarea>
<div class="row"><button id="keep" class="main">Keep this thought</button><button id="undo" hidden>Put it back</button></div>
<p id="pocket-said" role="status"></p>
<ul id="thoughts" aria-label="Thoughts you kept"></ul>
<button id="clear" hidden>Clear every thought</button>
</section>`;
const unsaved = "This browser won’t save it, so it goes when you reload or close the page.";
const pockets = new Map();
const folds = new Map();

/** Whether a project says something else than when this browser last opened it. A private one is known by its mark, so its words are never stored. */
const lastTold = (id) => "chorale-return-told:" + id;
function isNew({ id, changed, mark = changed }) {
  try {
    const told = localStorage.getItem(lastTold(id));
    return told !== null && told !== mark;
  } catch {
    return false;
  }
}
function told({ id, changed, mark = changed }) {
  try {
    localStorage.setItem(lastTold(id), mark);
  } catch {}
}

/**
 * The shelf, drawn in `root`. `linkTo` gives a project's address. `name` heads
 * the shelf and `home` leads back to it, where the page around it does neither.
 */
export function shelfView(root, { linkTo, name, home, extras, finish }) {
  root.classList.add("projects");
  root.innerHTML = frame;
  const $ = (id) => root.querySelector("#" + id);
  const view = $("view");
  let kept, gone = [];

  function catcher() {
    const button = make("button", "Catch a thought");
    button.onclick = () => $("thought").focus();
    return button;
  }
  function drawShelf({ projects, unread, trouble }) {
    const card = p => {
      const info = questInfo(p);
      const words = make("span", "", "words", make("strong", p.title));
      if (info.label) words.append(statusLabel(info,p.state));
      if (info.line) words.append(make("span",info.line,"quiet"));
      if (isNew(p)) words.append(make("span","Something new here","new"));
      const link = make("a", "", "", art(p), words);
      link.href = linkTo(p.id);
      return make("li", "", "", link);
    };
    const list = make("div");
    list.id = "shelf";
    const next = suggestions(projects);
    if (next.length) {
      const links = next.map(({id,text,lead})=>{
        const link = make("a",text,"",make("span",lead,"byline"));
        link.href = linkTo(id);
        return make("li","","",link);
      });
      const fold = make("details","","next",make("summary","Up next"),make("ol","","",...links));
      let saved;
      try { saved = localStorage.getItem("chorale-up-next"); } catch {}
      fold.open = folds.get("next") ?? (saved !== "closed");
      fold.ontoggle = () => {
        if (!fold.isConnected) return;
        folds.set("next",fold.open);
        try {localStorage.setItem("chorale-up-next",fold.open?"open":"closed");} catch {}
      };
      view.replaceChildren(fold);
    } else view.replaceChildren();
    for (const [label,items] of projectGroups(projects)) {
      const summary = make("summary",label);
      summary.dataset.group = label;
      if (items.some(isNew)) summary.append(make("span"," · New","new"));
      const fold = make("details","","group",summary,make("ul","","",...items.map(card)));
      fold.open = folds.get(label) ?? label==="Chorale";
      fold.ontoggle = () => folds.set(label,fold.open);
      list.append(fold);
    }
    // Records from other homes can arrive before their owner chooses a group.
    for (const state of [undefined,...states]) {
      const items = projects.filter(p=>!questInfo(p).group && p.state===state);
      if (!items.length) continue;
      const rows = make("ul","","",...items.map(card));
      const title = state && state[0].toUpperCase()+state.slice(1);
      if (!state) list.append(rows);
      else if (["done","let go"].includes(state)) {
        const text = title + (items.some(isNew) ? ", with something new" : "");
        list.append(make("details","","",make("summary",text),rows));
      } else list.append(make("section","","",make("h2",title),rows));
    }
    const quiet = [
      unread && (unread === 1 ? "One project’s note couldn’t be read, so it isn’t shown." : "Some projects’ notes couldn’t be read, so they aren’t shown."),
      trouble,
    ].filter(Boolean);
    list.append(...quiet.map((words) => make("p", words, "quiet")));
    view.prepend(...(name ? [heading(name)] : []),catcher());
    if (!projects.length) view.append(make("p","Nothing is on the shelf yet."));
    view.append(list);
  }
  function drawProject(p) {
    const back = home ? [make("a", "Back to the shelf", "back")] : [];
    for (const link of back) link.href = home;
    const article = make("article", "", "",
      make("div", "", "row top", art(p), make("div", "", "words", heading(p.title), touched(p))),
      part("Where we stopped", p.stopped, "Nobody wrote down where this stopped."),
      part("What changed last", p.changed, "Nobody wrote down any changes."),
      make("section", "", "", ...wayBack(p)));
    const info = questInfo(p);
    const top = article.querySelector(".words");
    if (info.label) top.append(statusLabel(info,p.state));
    if (info.blocker) {
      const action = make("section","","unblock",make("h2","What’s blocked"),make("p",info.blocker),
        make("h2","What works now"),make("p",info.workaround));
      article.querySelector("section").replaceWith(action);
    }
    if (extras) article.append(...extras({...p,...info}));
    if (p.ideas.length)
      article.append(make("details", "", "", make("summary", "Loose thoughts, if you’re curious"),
        make("ul", "", "", ...p.ideas.map((idea) => make("li", idea)))));
    article.append(make("details", "", "", make("summary", "Where this was written down"),
      p.source.trim() ? make("p", p.source) : make("p", "Nobody wrote down where this came from.", "quiet")));
    finish?.(article, p);
    view.replaceChildren(make("div", "", "row", ...back, catcher()), article);
  }

  /** Each project has thoughts and a half-written one of its own, and so does the shelf. */
  function openPocket(p) {
    if (!pockets.has(p?.id)) pockets.set(p?.id, pocket(() => localStorage, () => sessionStorage, p?.id));
    kept = pockets.get(p?.id);
    $("pocket-title").textContent = p ? "A passing thought about this" : "A passing thought";
    $("pocket-about").textContent = "Put it down here so you can stop holding it. It stays " + (p ? "with this project, " : "") +
      "in this browser. It won’t become a task, and no singer sees it.";
    $("thought").value = kept.half();
    drawPocket("");
  }
  function drawPocket(said, dropped = []) {
    const { thoughts } = kept.look();
    gone = dropped;
    $("thoughts").replaceChildren(...thoughts.map((thought) => {
      const remove = make("button", "Remove");
      remove.setAttribute("aria-label", "Remove: " + thought);
      remove.onclick = () => forget(() => kept.remove(thought), "Removed.");
      return make("li", "", "", make("p", thought), remove);
    }));
    $("clear").hidden = !thoughts.length;
    $("undo").hidden = !gone.length;
    $("undo").textContent = gone.length > 1 ? "Put them back" : "Put it back";
    $("pocket-said").textContent = said;
  }
  function forget(change, said) {
    drawPocket(said, change());
    $(gone.length ? "undo" : "thought").focus();
  }
  function keep() {
    const thought = $("thought").value.trim();
    $("thought").focus();
    if (!thought) return;
    kept.keep(thought);
    $("thought").value = "";
    drawPocket(kept.lasts() ? "Kept in this browser. Nothing else happened." : "Kept for now. " + unsaved);
  }
  $("keep").onclick = keep;
  $("thought").onkeydown = (e) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
    e.preventDefault();
    keep();
  };
  $("thought").oninput = () => {
    kept.write($("thought").value);
    if (!kept.lasts() && !$("pocket-said").textContent.endsWith(unsaved)) $("pocket-said").textContent = unsaved;
  };
  $("clear").onclick = () => forget(() => kept.clear(), "Every thought is cleared.");
  $("undo").onclick = () => {
    kept.restore(gone);
    drawPocket("Back on the list.");
    $("thought").focus();
  };
  openPocket();

  return {
    /** Shows a project, or the shelf when there is none, and says which. */
    draw(shelf, id) {
      const p = shelf.projects.find((one) => one.id === id);
      if (p) {
        drawProject(p);
        told(p);
      } else drawShelf(shelf);
      openPocket(p);
      return p;
    },
    /** Says that a project is still being fetched. */
    wait() {
      view.replaceChildren(make("p", "Opening this one…", "quiet"));
      $("pocket").hidden = true;
    },
    /** Draws the shelf again around what is open, focused and being read. */
    refresh(shelf) {
      const opened = new Map([...root.querySelectorAll("#view details summary")].map(s=>[groupOf(s),s.parentElement.open]));
      const at = document.activeElement, inside = view.contains(at);
      const link = at.getAttribute("href"), group = at.matches("summary") && groupOf(at);
      const top = root.getBoundingClientRect().top;
      const first = root.scrollTop > 0 && [...root.querySelectorAll("#shelf a")].find((one) => one.getBoundingClientRect().bottom > top);
      const was = first && first.getBoundingClientRect().top;
      drawShelf(shelf);
      for (const summary of root.querySelectorAll("#view summary")) {
        if (opened.has(groupOf(summary))) summary.parentElement.open = opened.get(groupOf(summary));
        if (group === groupOf(summary)) summary.focus({ preventScroll: true });
      }
      const card = (href) => [...root.querySelectorAll("#shelf a")].find((one) => one.getAttribute("href") === href);
      const same = first && card(first.getAttribute("href"));
      if (same) root.scrollTop += same.getBoundingClientRect().top - was;
      const focused = at.closest(".next") ? [...root.querySelectorAll(".next a")].find(a=>a.getAttribute("href")===link) : card(link);
      if (inside && !group) (focused ?? view.querySelector("button")).focus({ preventScroll: true });
    },
    /** A project's card, with its group unfolded around it. */
    cardOf(id) {
      const card = [...root.querySelectorAll("#shelf a")].find((one) => one.getAttribute("href") === linkTo(id));
      const fold = card?.closest("details");
      if (fold) fold.open = true;
      return card;
    },
    /** Says the shelf didn't open. A thought can still be put down. */
    fail(again) {
      const retry = make("button", "Try again", "main");
      retry.onclick = again;
      view.replaceChildren(heading("The shelf didn’t open"),
        make("p", "Its list of projects couldn’t be read. Your projects haven’t been touched, and you can still put down a thought below."), retry);
    },
  };
}
