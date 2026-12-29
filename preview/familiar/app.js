const $ = (id) => document.getElementById(id);
const make = (tag, text, name) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
};
const paint = (canvas, rows) => {
  const pen = canvas.getContext("2d");
  pen.clearRect(0, 0, canvas.width, canvas.height);
  rows.forEach((row, y) => row.forEach((color, x) => {
    if (!color) return;
    pen.fillStyle = color;
    pen.fillRect(x, y, 1, 1);
  }));
};
const said = situations.map((s) => s.replies.map(() => null));
let at = 0, faces = false, keepsake = "A scarf";

function choices(names, chosen, pick) {
  return names.map((name) => {
    const button = make("button", name);
    button.type = "button";
    button.setAttribute("aria-pressed", String(name === chosen));
    button.onclick = () => {
      pick(name);
      for (const other of button.parentNode.children)
        other.setAttribute("aria-pressed", String(other === button));
    };
    return button;
  });
}

function reveal(key) {
  const box = make("div", "", "shown"), face = make("canvas"), words = make("div");
  face.width = face.height = 48;
  face.setAttribute("aria-hidden", "true");
  paint(face, wearing(people[key], key === "moved" ? keepsake : "Nothing"));
  words.append(make("strong", who[key].name), make("div", who[key].runs));
  box.append(face, words, make("p", who[key].how));
  return box;
}

function show() {
  const { asked, before, replies } = situations[at];
  $("place").textContent = `Question ${at + 1} of ${situations.length}`;
  $("asked").textContent = `You: ${asked}`;
  $("before").textContent = before;
  $("replies").replaceChildren(...replies.map(([key, text], i) => {
    const reply = make("article", "", "reply"), group = make("div", "", "row");
    const title = `Reply ${i + 1}`;
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `Who does reply ${i + 1} sound like?`);
    group.append(...choices(answers, said[at][i], (name) => (said[at][i] = name)));
    reply.append(make("h3", title), make("p", text), group);
    if (faces) reply.append(reveal(key));
    return reply;
  }));
  $("faces").textContent = faces ? "Hide who they are" : "Show who they are";
  $("next").textContent = at + 1 < situations.length ? "Next question" : "Back to the first";
  $("after").hidden = !faces;
}

function dress() {
  paint($("new"), wearing(people.moved, keepsake));
  paint($("small"), wearing(people.moved, keepsake));
  $("new").setAttribute("aria-label", "Marlow in a blue cloud hood" +
    (keepsake === "Nothing" ? "" : `, with ${keepsake.toLowerCase()} in the old orange`));
}

$("faces").onclick = () => {
  faces = !faces;
  show();
};
$("next").onclick = () => {
  at = (at + 1) % situations.length;
  faces = false;
  show();
  $("asked").focus();
  $("asked").scrollIntoView({ block: "start" });
};
$("keepsakes").append(...choices(keepsakes, keepsake, (name) => {
  keepsake = name;
  dress();
  show();
}));
$("carried").append(...carried.flatMap(([title, text]) => [make("dt", title), make("dd", text)]));
paint($("old"), wearing(people.before, "Nothing"));
dress();
show();
