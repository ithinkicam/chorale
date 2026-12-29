const byId = (id) => document.getElementById(id);
const make = (tag, text, kind) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (kind) el.className = kind;
  return el;
};
const people = cast();
let count = opens, view = "work", singer = null;
const events = () => story.slice(0, count);

function face(name) {
  if (!name) return make("div", "", "empty");
  const art = make("canvas"), ctx = art.getContext("2d");
  art.width = art.height = 48;
  art.setAttribute("aria-hidden", "true");
  portrait(people.find((p) => p.name === name)).slice(0, 48).forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, 1, 1);
  }));
  return art;
}
function line(who, first, then) {
  const row = make("div", "", "line"), words = make("div");
  words.append(make("p", first), ...(then ? [make("p", then, "muted")] : []));
  row.append(face(who), words);
  return row;
}
const forWhom = ({ asker, holder }) => (asker && asker !== holder ? "For " + asker + "." : "");
/** Where each fact came from, for when the short version isn't enough. */
function trail(all, about) {
  const box = make("details"), list = make("ol"), title = make("summary", "How we know");
  box.dataset.about = about;
  title.setAttribute("aria-label", "How we know, " + about);
  list.setAttribute("role", "list");
  list.append(...all.map((event) => {
    const li = make("li", said(event, events()));
    li.append(make("small", event.at + " · " + event.source, "muted"));
    return li;
  }));
  box.append(title, list);
  return box;
}
const endedLine = ({ holder, asker, words, end }) => line(holder, `${holder} ${end.did} it. ${end.words}.`, `The job: ${words}. ${forWhom({ asker, holder })}`.trim());

function work() {
  return pieces(events()).filter((p) => p.now.length || p.asked.length).map((p) => {
    const card = make("article", "", "card");
    card.append(make("h2", p.name),
      ...p.now.map((s) => line(s.holder, `${s.holder} has this. ${s.words}.`, forWhom(s))),
      ...p.asked.map((s) => line(null, `Not picked up. ${s.words}.`, `${s.asker} asked ${s.asked}.`)),
      ...p.ended.map(endedLine),
      trail(p.events, p.name));
    return card;
  });
}
function done() {
  return pieces(events()).filter((p) => p.ended.length).map((p) => {
    const card = make("article", "", "card"), open = p.now.length + p.asked.length;
    card.append(make("h2", p.name),
      make("p", listed(oneOf(p.ended.map((s) => s.holder))) + (open ? ". Some of it is still going." : ". Nothing here is still open."), "muted"),
      ...p.ended.map(endedLine));
    return card;
  });
}
const quiet = (spoke) => (spoke ? "Nothing open" : "Hasn’t said");
function row(name) {
  const { status, holds, waiting, spoke } = side(events(), name), button = make("button", "", "open"), inside = make("span", "", "line"), words = make("span");
  const lines = [
    ...holds.map((s) => s.piece + (s.others.length ? ", with " + listed(s.others) : "")),
    ...waiting.map((s) => `${s.asker} asked. Not picked up`),
    ...(holds.length || waiting.length ? [] : [quiet(spoke)]),
  ];
  words.append(make("b", name), ...lines.map((text) => make("span", text)), make("span", status + " now", "muted"));
  // Heard as separate sentences, not one run of words.
  button.setAttribute("aria-label", [name, ...lines, status + " now"].join(". ") + ".");
  inside.append(face(name), words);
  button.append(inside);
  button.dataset.name = name;
  button.onclick = () => go("singers", name);
  return button;
}
function one(name) {
  const { status, holds, waiting, ended, spoke, since } = side(events(), name), card = make("article", "", "card"), back = make("button", "‹ All singers");
  const title = make("h2", name);
  title.id = "who";
  title.tabIndex = -1;
  back.onclick = () => go("singers");
  card.append(title, make("p", status + " now", "muted"));
  for (const s of holds)
    card.append(make("h3", s.asker ? `${name} picked this up` : `${name} left off here`),
      line(s.asker ?? name, s.asker ? `${s.asker} asked: ${s.words}.` : s.words + ".", `${s.piece}, ${s.at}.`));
  if (since.length) {
    card.append(make("h3", "Since then"), ...since.map((e) => line(e.who, said(e, events()), e.at)));
  }
  for (const s of waiting) card.append(make("h3", "Asked, not picked up"), line(null, s.words + ".", `${s.asker} asked, ${s.at}.`));
  const thoughts = events().filter((e) => e.who === name && e.did === "wondered");
  if (thoughts.length) card.append(make("h3", "In the margin"), ...thoughts.map((e) => make("p", e.words)));
  if (!holds.length && !waiting.length) card.append(make("p", quiet(spoke) + "."));
  if (ended.length) card.append(make("h3", "Finished"), ...ended.map(endedLine));
  const own = events().filter((e) => e.who === name || e.to === name);
  if (own.length) card.append(trail(own, name));
  const wrap = make("div");
  back.className = "open";
  wrap.append(back, card);
  return [wrap];
}
const views = { work, done, singers: () => (singer ? one(singer) : Object.keys(seats).map(row)) };

function draw() {
  // By name, because the pieces change places.
  const opened = new Set([...document.querySelectorAll("details[open]")].map((d) => d.dataset.about));
  byId("shown").replaceChildren(...views[view]());
  document.querySelectorAll("details").forEach((d) => (d.open = opened.has(d.dataset.about)));
  for (const button of byId("views").children) button.setAttribute("aria-pressed", button.dataset.view === view);
  const left = story.length - count;
  byId("next").textContent = left ? "See what happens next" : "Start the afternoon again";
}
function go(to, name = null) {
  const from = singer;
  document.querySelectorAll("details").forEach((d) => (d.open = false));
  [view, singer] = [to, name];
  draw();
  if (name) {
    byId("who").focus({ preventScroll: true });
    scrollTo(0, 0);
  } else if (from && to === "singers") document.querySelector(`[data-name="${from}"]`).focus();
}
for (const button of byId("views").children) button.onclick = () => go(button.dataset.view);
byId("next").onclick = () => {
  const over = count === story.length;
  count = over ? opens : count + 1;
  draw();
  byId("happened").textContent = over ? "Back to just after two." : `${story[count - 1].piece}. ${said(story[count - 1], story)}`;
};
draw();
