const byId = (id) => document.getElementById(id);
const make = (tag, text, kind) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (kind) el.className = kind;
  return el;
};
let look = "drawn", at, messages, open;

const steps = [
  ["Nell hasn’t started yet.", "Nell starts work", () => (messages[0].reaction = "picked")],
  ["The mark appeared under your message. No sound, no alert, and nothing to clear.", "Nell finishes", () => {
    messages[0].reaction = "finished";
    messages.push({ by: "Nell", text: "The pantry list is sorted by shelf. We have four jars of cinnamon." });
  }],
  ["The same mark changed. React to Nell’s reply if you like, or leave it.", "Nell asks permission", () =>
    messages.push({ by: "Nell", text: "Can I delete the old pantry list?", request: true })],
  ["A request can’t take a reaction. It needs a real answer."],
];

function mark(id, words) {
  const row = make("span", "", "mark");
  if (look === "drawn") {
    const art = document.createElement("canvas"), ctx = art.getContext("2d");
    art.width = art.height = 12;
    art.setAttribute("aria-hidden", "true");
    reactions[id].rows.forEach((line, y) => [...line].forEach((ink, x) => {
      if (ink === ".") return;
      ctx.fillStyle = inks[ink];
      ctx.fillRect(x, y, 1, 1);
    }));
    row.append(art);
  }
  row.append(make("span", words));
  return row;
}

function choose(message, id) {
  message.reaction = message.reaction === id ? null : id;
  open = null;
  draw();
  byId("react-" + messages.indexOf(message)).focus();
}

function item(message, i) {
  const li = make("li");
  li.append(make("p", message.by, "who"), make("p", message.text));
  if (message.request) {
    const card = make("div", "", "request");
    card.append(make("p", "Nell is waiting for your answer. The Yes and No buttons go here, as they do now."));
    li.append(card);
    return li;
  }
  const who = message.by === "Cami" ? "Nell" : "You";
  if (message.reaction) li.append(mark(message.reaction, who + " " + reactions[message.reaction].says));
  if (message.by === "Cami") return li;
  const react = make("button", message.reaction ? "Change reaction" : "React", "react");
  react.id = "react-" + i;
  react.setAttribute("aria-expanded", open === i);
  react.onclick = () => {
    open = open === i ? null : i;
    draw();
    byId("react-" + i).focus();
  };
  li.append(react);
  if (open !== i) return li;
  const pick = make("div", "", "pick");
  pick.setAttribute("role", "group");
  pick.setAttribute("aria-label", "Reactions");
  for (const [id, { from, label }] of Object.entries(reactions)) {
    if (from !== "cami") continue;
    const button = make("button");
    const chosen = message.reaction === id;
    button.append(...mark(id, chosen ? "Take back “" + label + "”" : label).childNodes);
    button.onclick = () => choose(message, id);
    pick.append(button);
  }
  li.append(pick);
  return li;
}

function draw() {
  for (const button of document.querySelectorAll("[data-look]"))
    button.setAttribute("aria-pressed", button.dataset.look === look);
  byId("messages").replaceChildren(...messages.map(item));
  const [now, next] = steps[at];
  byId("step").textContent = now;
  byId("next").textContent = next ?? "";
  byId("next").hidden = !next;
  const lines = nextTurn(messages);
  byId("turn").replaceChildren(...(lines.length ? lines : ["Nothing extra. You haven’t reacted to anything."]).map((line) => make("p", line)));
  byId("set").replaceChildren(...Object.entries(reactions).map(([id, r]) => {
    const li = make("li");
    li.append(mark(id, (r.from === "cami" ? "From you: " : "From a singer: ") + r.label));
    return li;
  }));
}
function start() {
  at = 0;
  open = null;
  messages = [{ by: "Cami", text: "Nell, could you sort the pantry list by shelf?" }];
  draw();
}
byId("next").onclick = () => {
  steps[at++][2]();
  draw();
  if (byId("next").hidden) byId("again").focus();
};
byId("again").onclick = start;
for (const button of document.querySelectorAll("[data-look]"))
  button.onclick = () => ((look = button.dataset.look), draw());
start();
