const $ = (id) => document.getElementById(id);
const make = (tag, text, name) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
};
const press = (words, act) => {
  const button = make("button", words);
  button.type = "button";
  button.onclick = act;
  return button;
};
const days = {
  "Some choices": () => withdraw(asks.reduce((all, ask) => add(all, ask).list, []), ...back).list,
  "Nothing waiting": () => [],
};
let day = "Some choices", list = days[day]();
// Words she typed stay until she leaves them for someone.
const writing = new Map(), opened = new Set();
let trouble = "";

function face(name) {
  const canvas = make("canvas");
  canvas.width = canvas.height = 48;
  canvas.setAttribute("aria-hidden", "true");
  const pen = canvas.getContext("2d");
  portrait(singers[name]).forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    pen.fillStyle = color;
    pen.fillRect(x, y, 1, 1);
  }));
  return canvas;
}
function card(one, says, level = "h2") {
  const el = make("article"), top = make("header"), title = make(level, one.question);
  el.dataset.id = one.id;
  title.id = "ask-" + one.id;
  title.tabIndex = -1;
  el.setAttribute("aria-labelledby", title.id);
  top.append(face(one.askers[0]), make("p", says));
  el.append(top, title);
  return el;
}
// Focus goes to the card that changed, so nothing is lost to a screen reader.
function change(result, id) {
  list = result.list;
  trouble = result.problem ?? "";
  show();
  const title = document.getElementById("ask-" + id);
  title?.focus({ preventScroll: true });
  title?.closest("article").scrollIntoView({ block: "nearest" });
}
const reply = (one, said) => change(answer(list, one.id, said, one.version), one.id);

function asking(one) {
  const [by] = one.askers;
  const el = card(one, by + " asks");
  const facts = make("dl");
  for (const [name, words] of [
    [by + " suggests", one.suggests + ". " + one.why],
    ["Carries on without you", one.carriesOn],
    ["Waits for you", one.waits],
    ...one.also.map((other) => ["Also waits, for " + other.by, other.waits]),
  ]) facts.append(make("dt", name), make("dd", words));
  el.append(facts);
  const effects = [one, ...one.also].map((ask) => ask.lasts).filter(Boolean);
  if (effects.length) {
    const lasts = make("p", "", "lasts");
    lasts.append(make("strong", "Small question, long effect"), effects.join(" "));
    el.append(lasts);
  }
  const options = make("div", "", "options");
  options.append(...one.options.map((choice) => press(choice, () => reply(one, { choice }))));
  const other = make("div", "", "row"), own = make("div", "", "own");
  const not = press("Not like that…", () => {
    if (!opened.delete(one.id)) opened.add(one.id);
    change({ list }, one.id);
    document.querySelector(`[data-id="${one.id}"] textarea`)?.focus();
  });
  not.setAttribute("aria-expanded", String(opened.has(one.id)));
  other.append(press("Not now", () => reply(one, { later: true })), not);
  el.append(options, other);
  if (opened.has(one.id)) {
    const label = make("label", "What would you rather?"), box = make("textarea");
    const send = press("Leave this for " + by, () => {
      const words = box.value;
      const result = answer(list, one.id, { words }, one.version);
      if (!result.problem) writing.delete(one.id), opened.delete(one.id);
      change(result, one.id);
    });
    box.id = "own-" + one.id;
    label.htmlFor = box.id;
    box.value = writing.get(one.id) ?? "";
    send.disabled = !box.value.trim();
    box.oninput = () => {
      writing.set(one.id, box.value);
      send.disabled = !box.value.trim();
    };
    own.append(label, box, send);
    el.append(own);
  }
  return el;
}
function answered(one) {
  const [by] = one.askers, { words, choice } = one.answer;
  const el = card(one, "You answered");
  el.append(make("p", words ? "“" + words + "”" : choice),
    make("p", `${by} will find this when they next look. It doesn’t wake anyone.`, "quiet"),
    press("Change my answer", () => {
      if (words) writing.set(one.id, words), opened.add(one.id);
      change(putBack(list, one.id), one.id);
    }));
  return el;
}
function away(one) {
  const el = card(one, "Not now");
  el.append(make("p", "Nobody takes this as a yes." + (one.changed ? " It has changed since you put it away." : "")),
    press("Look at it again", () => change(putBack(list, one.id), one.id)));
  return el;
}
function gone(one) {
  const el = card(one, one.back.said ? "You had already told " + one.backBy : one.backBy + " took this back");
  el.append(make("p", one.back.said ?? one.back.gone), make("p", "You’ll see this once. If it’s wrong, tell " + one.backBy + ".", "quiet"));
  return el;
}

function show() {
  const now = look(list), left = now.open.length;
  for (const button of $("days").children) button.setAttribute("aria-pressed", String(button.textContent === day));
  $("title").textContent = left ? "Yours to choose" : now.away.length ? "That’s all for now" : "Nothing needs you";
  $("lead").textContent = left
    ? "Take these in any order, or leave them. Nothing is decided by waiting."
    : now.away.length ? "What you put away is below, whenever you want it."
      : "Everyone has what they need from you, and the work is carrying on. The time is yours.";
  // Each card stays where it was, so an answer doesn't move the next question.
  $("open").replaceChildren(...list.filter((one) => !one.back)
    .map((one) => (!one.answer ? asking : one.answer.later ? away : answered)(one)));
  $("rest").replaceChildren(...now.gone.map(gone));
  $("trouble").textContent = trouble;
  $("leave").hidden = !list.length;
}
$("days").append(...Object.keys(days).map((name) => press(name, () => {
  day = name;
  writing.clear();
  opened.clear();
  trouble = "";
  list = days[name]();
  show();
})));
// While she is away, each singer looks once and takes what is theirs.
$("leave").onclick = () => {
  trouble = "";
  for (const name of Object.keys(singers)) list = collect(list, name).list;
  list = seen(list).filter((one) => !one.given.length);
  show();
  scrollTo(0, 0);
  $("title").focus({ preventScroll: true });
};
show();
