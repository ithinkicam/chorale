const byId = (id) => document.getElementById(id);
const make = (tag, text, kind) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (kind) el.className = kind;
  return el;
};
const people = cast();
let green = opening();

function face(name) {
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
function answer({ by, text }) {
  const li = make("li"), words = make("div");
  words.append(make("p", by, "who"), make("p", text));
  li.append(face(by), words);
  return li;
}
const count = (n) => (n === 0 ? "No answers" : n === 1 ? "1 answer" : n + " answers");

function draw(happened = "") {
  const { wall, past } = green;
  byId("question").textContent = wall?.text ?? "Nothing on the wall.";
  byId("from").textContent = wall ? "From " + (wall.by === "Cami" ? "you" : wall.by) + ". " + count(wall.answers.length) + "." : "";
  byId("answers").replaceChildren(...(wall?.answers ?? []).map(answer));
  byId("later").hidden = byId("down").hidden = !wall;
  byId("later").hidden ||= wall.answers.length > 0;
  byId("happened").textContent = happened;
  byId("wrong").textContent = "";
  byId("reading").replaceChildren(...reading(green).map((line) => make("li", line, line.startsWith("| ") ? "" : "speaker")));
  questions.forEach(({ text, dull }, i) =>
    byId("ready").children[i].replaceChildren(text,
      ...(dull ? [make("small", "Dull on purpose, to hear a flat wall")] : []),
      ...(text === wall?.text ? [make("small", "On the wall now")] : [])));
  byId("earlier").hidden = !past.length;
  byId("past").replaceChildren(...past.toReversed().map(({ by, text, answers }) => {
    const li = make("li");
    li.append(make("p", text), make("p", "From " + (by === "Cami" ? "you" : by) + ". " + count(answers.length) + ".", "muted"));
    if (answers.length) {
      const list = make("ul", "", "answers");
      list.append(...answers.map(answer));
      li.append(list);
    }
    return li;
  }));
}
/** Her place moves to the question, as the button she pressed may be far below it or gone. */
const look = () => {
  byId("question").focus({ preventScroll: true });
  byId("up").scrollIntoView({ block: "start" });
};
function put(text) {
  const next = hang(green, { by: "Cami", text });
  if (!next) return false;
  const already = next === green;
  green = next;
  draw(already ? "That one is already up." : "It’s up. Nobody was told. It waits until a singer looks in.");
  look();
  return true;
}

for (const { text } of questions) {
  const button = make("button");
  button.onclick = () => put(text);
  byId("ready").append(button);
}
byId("hang").onclick = () => {
  const own = byId("own"), text = own.value.trim();
  if (put(text)) return void (own.value = "");
  byId("wrong").textContent = text ? `That’s ${text.length} characters. A question can have ${longest}.` : "Write a question first.";
  own.focus();
};
byId("later").onclick = () => {
  green = evening(green);
  draw(green.wall.answers.length ? "" : "Nobody has answered, and that’s allowed. Made-up singers can’t answer a question of yours.");
  look();
};
byId("down").onclick = () => {
  green = takeDown(green);
  draw("The wall is empty. The question is kept with its answers.");
  look();
};
draw();
